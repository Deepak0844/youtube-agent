import { canonicalJson, gateHash, sha256Hex } from "@/server/core/content-hash";
import type { GateId } from "@/server/core/gates";
import { metadataProblem } from "@/server/core/publish-rules";

// Hash-bound gate rules (Doc 02 4.4). Pure: no IO. The live hash of a gate is computed from the latest stored content;
// db/approvals.ts reads the rows and calls this. An approval counts only while its stored hash equals the live hash.

/** The only actor a gate accepts. The type allows nothing else; actorProblem enforces it at runtime for untyped callers. */
export type GateActor = { kind: "session"; sessionId: string };
export const ACTOR_REASON = "only the signed-in owner can do this";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The actor must be exactly { kind: "session", sessionId: <uuid from requireOwner> }. */
export function actorProblem(actor: unknown): string | null {
  if (typeof actor !== "object" || actor === null) return ACTOR_REASON;
  const a = actor as { kind?: unknown; sessionId?: unknown };
  const keys = Object.keys(actor);
  if (a.kind === "session" && typeof a.sessionId === "string" && UUID_RE.test(a.sessionId) && keys.length === 2) return null;
  return ACTOR_REASON;
}

const NOTE_REASON = "write a short note (3 to 1000 characters) for the rewrite";
// Control characters (NUL included) except tab, line feed and carriage return.
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Counts characters (code points), as Postgres does. NUL, other control characters and lone surrogates are refused, never thrown on. */
export function noteProblem(note: unknown): string | null {
  if (typeof note !== "string" || !note.isWellFormed() || CONTROL_RE.test(note)) return NOTE_REASON;
  const n = [...note.trim()].length;
  return n < 3 || [...note].length > 1000 ? NOTE_REASON : null;
}

/** Captions the owner must listen to before the video can be approved: not exact, and not yet ticked. */
export const captionsNeedTick = (captions: unknown): boolean => isObj(captions) && captions.approximate === true && captions.checked_by_owner !== true;

/** Gates whose action exists in Phase 2. The others are refused until their phase ships. */
export const IMPLEMENTED_GATES = ["outline", "script", "look", "cost", "video", "thumbnail", "evidence", "publish"] as const;
export type ImplementedGate = (typeof IMPLEMENTED_GATES)[number];
/** A finished Mango film's video can only be approved or cancelled: its plan is locked and no step reads a note written there. */
/** A finished film takes a note only when the app can change it: `changeable` is a Cartoon world film with its own drawing. */
export const takesSendBack = (gate: string, videoKind: string, changeable = false): boolean => !(gate === "video" && videoKind === "mango" && !changeable);

export const isImplementedGate = (g: unknown): g is ImplementedGate => typeof g === "string" && (IMPLEMENTED_GATES as readonly string[]).includes(g);

export interface StoredContent {
  sha256: string;
  body: unknown;
  filePath?: string | null;
}
export interface LiveInputs {
  /** Newest version of each content kind, absent when none exists. */
  content: Partial<Record<"outline" | "script" | "look_frames" | "cost_plan" | "video" | "thumbnail" | "evidence" | "metadata" | "captions", StoredContent>>;
  channelId: string | null;
}
export type LiveHash = { ok: true; hash: string } | { ok: false; reason: string };

const NOTHING = (what: string): LiveHash => ({ ok: false, reason: `nothing to approve yet: no ${what}` });
const field = (body: unknown, key: string): unknown => (typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>)[key] : undefined);
const partHash = (v: unknown): string => sha256Hex(canonicalJson(v));
/** The producer-supplied sha256 is not trusted alone: the stored body and file path are part of what is approved. */
const contentDigest = (c: StoredContent): string => partHash({ sha256: c.sha256, body: c.body ?? null, file_path: c.filePath ?? null });
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const COST_PATHS = ["tsx", "collage", "ai"];
const isMicroUsd = (v: unknown): boolean => typeof v === "string" && /^[0-9]{1,18}$/.test(v); // fits a signed 64-bit amount
const costPlanProblem = (b: unknown): string | null => {
  const pm = field(b, "providers_models");
  const lib = field(b, "library_scene_versions");
  const ok =
    isObj(pm) && Object.keys(pm).length > 0 && Object.values(pm).every((x) => typeof x === "string" && x.trim() !== "") &&
    typeof field(b, "path") === "string" && COST_PATHS.includes(field(b, "path") as string) &&
    isObj(lib) && Object.values(lib).every((x) => Number.isSafeInteger(x) && (x as number) >= 1) &&
    isObj(field(b, "quote")) && isMicroUsd((field(b, "quote") as Record<string, unknown>).micro_usd);
  return ok ? null : "the cost plan is incomplete: it needs models, a path, library scene versions and a quote in micro-USD";
};

/**
 * The hash of exactly what the owner approves. `cost` and `publish` also bind fields of the stored body, so a field edited
 * without a new sha (or a new version) still changes the hash. Missing pieces refuse (fail closed), never hash as empty.
 */
export function liveHash(gate: GateId, i: LiveInputs): LiveHash {
  try {
    return liveHashUnsafe(gate, i);
  } catch {
    return { ok: false, reason: "the stored content cannot be read; ask for it to be rebuilt" };
  }
}

function liveHashUnsafe(gate: GateId, i: LiveInputs): LiveHash {
  const c = i.content;
  switch (gate) {
    case "outline":
      return c.outline ? { ok: true, hash: gateHash("outline", { outline: contentDigest(c.outline) }) } : NOTHING("outline");
    case "script":
      return c.script ? { ok: true, hash: gateHash("script", { script: contentDigest(c.script) }) } : NOTHING("script");
    case "look":
      // The test pictures of a 3D film: the body names them and carries the fingerprint of the pictures and their code.
      return c.look_frames ? { ok: true, hash: gateHash("look", { look_frames: contentDigest(c.look_frames) }) } : NOTHING("test pictures");
    case "video":
      // Captions (when the voice stage made them) are part of what is approved, including the owner's "I checked the captions" tick.
      return c.video ? { ok: true, hash: gateHash("video", { video_file: c.captions ? partHash({ video: contentDigest(c.video), captions: contentDigest(c.captions) }) : contentDigest(c.video) }) } : NOTHING("video");
    case "thumbnail":
      // The picture itself (its file and hash): a new card, or the owner's own picture on it, is a new version and voids the approval.
      return c.thumbnail ? { ok: true, hash: gateHash("thumbnail", { thumbnail_image: contentDigest(c.thumbnail) }) } : NOTHING("thumbnail");
    case "evidence":
      return c.evidence ? { ok: true, hash: gateHash("evidence", { evidence_file: contentDigest(c.evidence) }) } : NOTHING("evidence file");
    case "cost": {
      if (!c.cost_plan) return NOTHING("cost plan");
      const b = c.cost_plan.body;
      // The plan itself records the models, path, scene versions and quote the owner approves; routing settings are NOT re-read
      // here on purpose: a later settings change must not silently re-price an approved plan, and the stages must run the plan's models.
      const problem = costPlanProblem(b);
      if (problem) return { ok: false, reason: problem };
      return {
        ok: true,
        hash: gateHash("cost", {
          cost_plan: contentDigest(c.cost_plan),
          providers_models: partHash(field(b, "providers_models")),
          path: partHash(field(b, "path")),
          library_scene_versions: partHash(field(b, "library_scene_versions")),
          quote: partHash(field(b, "quote")),
        }),
      };
    }
    case "publish": {
      if (!c.video) return NOTHING("video");
      if (!c.metadata) return NOTHING("title and description");
      if (!c.evidence) return NOTHING("evidence file");
      if (!i.channelId) return { ok: false, reason: "choose a channel before publishing" };
      const problem = metadataProblem(c.metadata.body);
      if (problem) return { ok: false, reason: problem };
      const visibility = field(c.metadata.body, "visibility") as string;
      return {
        ok: true,
        hash: gateHash("publish", {
          video: contentDigest(c.video),
          metadata: contentDigest(c.metadata),
          evidence: contentDigest(c.evidence),
          channel: partHash(i.channelId),
          visibility: partHash(visibility),
          publish_at: partHash(field(c.metadata.body, "publish_at") ?? null),
        }),
      };
    }
    default:
      return { ok: false, reason: "this approval is not available yet" };
  }
}

export type GateContentKind = "outline" | "script" | "look_frames" | "cost_plan" | "video" | "thumbnail" | "evidence" | "metadata" | "captions";
/** The content kinds each implemented gate's hash is computed from (and records in the approval row). */
export const GATE_KINDS: Readonly<Record<ImplementedGate, readonly GateContentKind[]>> = Object.freeze({
  outline: ["outline"],
  script: ["script"],
  look: ["look_frames"],
  cost: ["cost_plan"],
  video: ["video", "captions"],
  thumbnail: ["thumbnail"],
  evidence: ["evidence"],
  publish: ["video", "metadata", "evidence"],
});
