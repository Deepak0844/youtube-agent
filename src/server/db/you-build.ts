// The owner's two approvals of a "You build" film, and the two things they open: voice (after the script) and bringing the film in (after both).
// An approval is bound to the bytes the owner saw: when the file changes or goes away, the approval is removed.
import type pg from "pg";
import { sha256Hex } from "@/server/core/content-hash";
import { parseYouBuildScript, unapprovedLine, YOU_BUILD_FILES, youBuildScriptSchema, type YouBuildScript } from "@/server/core/you-build";
import { readFilmFile } from "@/server/storage/lemo-folder";

const SCRIPT_MAX = 100 * 1024;
const STILL_MAX = 10 * 1024 * 1024;
type Db = Pick<pg.Pool, "query">;

export interface YouBuildView {
  script: { sha256: string; value: YouBuildScript } | null;
  /** there is a script file, but it is not in the asked shape (yet) */
  scriptUnreadable: boolean;
  scriptApproved: boolean;
  still: { sha256: string } | null;
  stillApproved: boolean;
  /** every line the voice was asked to say differently from its approved words */
  says: Array<{ id: string; text: string; say: string }>;
}

interface Row {
  video_type: string;
  script_sha256: string | null;
  script_approved: unknown;
  still_sha256: string | null;
}
const rowOf = async (db: Db, videoId: string): Promise<Row | null> =>
  (await db.query<Row>("select video_type, script_sha256, script_approved, still_sha256 from lemo_films where video_id = $1", [videoId])).rows[0] ?? null;

/** What is in the folder now, with approvals that no longer match it removed. Null for a film that is not a You build film. */
async function current(db: Db, videoId: string) {
  const row = await rowOf(db, videoId);
  if (row?.video_type !== "you_build") return null;
  const [scriptBytes, stillBytes] = await Promise.all([readFilmFile(videoId, YOU_BUILD_FILES.script, SCRIPT_MAX), readFilmFile(videoId, YOU_BUILD_FILES.still, STILL_MAX)]);
  const scriptSha = scriptBytes ? sha256Hex(scriptBytes) : null;
  const stillSha = stillBytes ? sha256Hex(stillBytes) : null;
  let scriptApproved = row.script_sha256 !== null && row.script_sha256 === scriptSha;
  let stillApproved = scriptApproved && row.still_sha256 !== null && row.still_sha256 === stillSha;
  if (row.script_sha256 !== null && !scriptApproved) {
    // Clears only the approval that was checked: a newer approval made meanwhile is left alone.
    await db.query("update lemo_films set script_sha256 = null, script_approved = null, script_approved_at = null, still_sha256 = null, still_approved_at = null where video_id = $1 and script_sha256 = $2", [videoId, row.script_sha256]);
    scriptApproved = stillApproved = false;
  } else if (row.still_sha256 !== null && !stillApproved) {
    await db.query("update lemo_films set still_sha256 = null, still_approved_at = null where video_id = $1 and still_sha256 = $2", [videoId, row.still_sha256]);
  }
  const value = scriptBytes ? parseYouBuildScript(scriptBytes.toString("utf8")) : null;
  const approved = scriptApproved ? youBuildScriptSchema.safeParse(row.script_approved) : null;
  return { scriptSha, stillSha, value, scriptBytes, scriptApproved, stillApproved, approved: approved?.success ? approved.data : null };
}

export async function youBuildView(db: Db, videoId: string): Promise<YouBuildView> {
  const c = await current(db, videoId);
  const says = (await db.query<{ id: string; text: string; say: string }>(
    `select distinct l->>'id' as id, l->>'text' as text, l->>'say' as say
       from stage_runs s, jsonb_array_elements(coalesce(s.result->'request'->'lines', s.result->'lines')) l
      where s.video_id = $1 and s.name = 'lemo_voice' and l->>'say' is not null and l->>'say' <> l->>'text' order by 1, 3`,
    [videoId],
  )).rows;
  return {
    script: c?.value && c.scriptSha ? { sha256: c.scriptSha, value: c.value } : null,
    scriptUnreadable: !!c?.scriptBytes && !c.value,
    scriptApproved: c?.scriptApproved ?? false,
    still: c?.stillSha ? { sha256: c.stillSha } : null,
    stillApproved: c?.stillApproved ?? false,
    says,
  };
}

/** The owner's press. `seen` is the fingerprint of the file the page showed: if the file is different now, nothing is approved. */
export async function approveYouBuild(db: Db, videoId: string, what: "script" | "still", seen: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const c = await current(db, videoId);
  const no = (message: string) => ({ ok: false as const, message });
  if (!c) return no("This is not a You build film.");
  if (what === "script") {
    if (!c.scriptSha) return no("There is no script yet.");
    if (c.scriptSha !== seen) return no("The script changed. Read it again.");
    if (!c.value) return no("The script is not readable yet.");
    // A different script takes the picture approval with it: the picture was approved for the old words.
    await db.query(
      `update lemo_films set still_sha256 = case when script_sha256 = $2 then still_sha256 end, still_approved_at = case when script_sha256 = $2 then still_approved_at end,
              script_sha256 = $2, script_approved = $3, script_approved_at = now() where video_id = $1`,
      [videoId, seen, JSON.stringify(c.value)],
    );
  } else {
    if (!c.scriptApproved) return no("Approve the script first.");
    if (!c.stillSha) return no("There is no picture yet.");
    if (c.stillSha !== seen) return no("The picture changed. Look at it again.");
    await db.query("update lemo_films set still_sha256 = $2, still_approved_at = now() where video_id = $1", [videoId, seen]);
  }
  return { ok: true };
}

/** Why these lines may not be voiced, or null. */
export async function youBuildVoiceRefusal(db: Db, videoId: string, lines: Array<{ id: string; text: string }>): Promise<string | null> {
  const c = await current(db, videoId);
  if (!c) return null;
  if (!c.approved) return "Approve the script in the app first.";
  const bad = unapprovedLine(c.approved, lines);
  return bad === null ? null : `Line ${bad} is not in the approved script.`;
}

/** Why the finished film may not be brought in, or null. */
export async function youBuildImportRefusal(db: Db, videoId: string): Promise<string | null> {
  const c = await current(db, videoId);
  return !c || (c.scriptApproved && c.stillApproved) ? null : "Approve the script and the picture in the app first.";
}
