import { lstat, mkdir, open, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { KnownFailure } from "@/server/core/paid-call";
import { ToolMessage, type McpContent, type McpTool } from "@/server/engine/mcp/protocol";
import { noLinks, safeWorkPath } from "@/server/engine/mcp/work-paths";
import { ASSET_TYPES, MAX_ASSET_BYTES, MAX_ASSETS_BYTES } from "@/server/mango/sync";
import { copyRegular } from "@/server/storage/regular-file";
import { boxDir } from "./box";
import { BOX_LIMITS, type Box } from "./plan";

// The film AI's terminal. SECURITY CONTROL: files cross between the box and the AI's folder only here, one at a time, with the
// box frozen, so a program still running in it cannot swap a folder for a link while the app reads or writes.

const MODEL_TYPES = [".glb", ".gltf", ".bin"];

/** True for a binary glTF ("glTF" first) or any JSON, whatever the file is named: no allowed asset type starts with "{", and glTF JSON can put its "asset" key far in. */
async function looksLikeModel(file: string): Promise<boolean> {
  const h = await open(file, "r");
  try {
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await h.read(buf, 0, buf.length, 0);
    const head = buf.subarray(0, bytesRead);
    if (head.subarray(0, 4).toString("latin1") === "glTF") return true;
    return head.toString("utf8").trimStart().startsWith("{");
  } finally {
    await h.close();
  }
}
const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*){0,2}$/;
// One at a time per film, whoever asks: a command thaws the box, so no copy may run beside it.
const turns = new Map<string, Promise<unknown>>();
const say = (text: string): McpContent[] => [{ type: "text", text }];
const schema = (keys: string[]) => ({ type: "object", properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])), required: keys, additionalProperties: false });
const text = (args: unknown, key: string): string => {
  const v = (args as Record<string, unknown> | null)?.[key];
  return typeof v === "string" ? v : "";
};

/** A path under `base` with no link anywhere on the way, or a refusal that names it. */
export async function plain(base: string, rel: string): Promise<string> {
  const full = safeWorkPath(base, rel);
  if (!full) throw new ToolMessage(`${rel} is not a path inside the folder.`);
  await noLinks(base, full).catch(() => { throw new ToolMessage(`${rel} goes through a link. Links are not allowed.`); });
  return full;
}

export async function sizeOfFolder(dir: string): Promise<number> {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await sizeOfFolder(p) : (await lstat(p)).size;
  }
  return n;
}

export async function copy(from: string, to: string, name: string): Promise<void> {
  const st = await lstat(from).catch(() => null);
  // A second name for a file (hard link) could be a file from outside the folder.
  if (!st?.isFile() || st.nlink !== 1) throw new ToolMessage(`${name} is not there, or is not a plain file.`);
  if (st.size > MAX_ASSET_BYTES) throw new ToolMessage(`${name} is over ${MAX_ASSET_BYTES / 1024 / 1024} MB. Use a smaller one.`);
  await mkdir(path.dirname(to), { recursive: true });
  await rm(to, { force: true });
  await copyRegular(from, to, MAX_ASSET_BYTES).catch((e: unknown) => { throw e instanceof KnownFailure ? new ToolMessage(e.message) : e; });
}

/** Runs a film's box tools one at a time, whichever tool asks: a command thaws the box, so no copy may run beside it. */
export const queuedFor = (videoId: string) => (fn: (a: unknown) => Promise<McpContent[]>) => (args: unknown) => {
  const turn = (turns.get(videoId) ?? Promise.resolve()).then(() => fn(args));
  const tail = turn.catch(() => undefined).then(() => { if (turns.get(videoId) === tail) turns.delete(videoId); });
  turns.set(videoId, tail);
  return turn;
};
/** Freezes the box, then runs fn: nothing in the box can change a file while the app reads or writes one. */
export const frozenBox = (box: Box, videoId: string) => async <T>(fn: () => Promise<T>): Promise<T> => {
  await box.pause(videoId).catch(() => { throw new ToolMessage("The box is not running, so no file can be copied."); });
  return fn();
};

export function boxTools(d: { box: Box; videoId: string; root: string; workDir: string; signal: AbortSignal }): McpTool[] {
  const inBox = boxDir(d.root, d.videoId);
  const film = path.join(d.workDir, "film");
  const assets = path.join(film, "assets");
  const queued = queuedFor(d.videoId);
  const frozen = frozenBox(d.box, d.videoId);

  return [
    {
      name: "run",
      description: `Run a shell command in your sealed box (bash, python3, node, pip, npm, git, curl, ffmpeg). It has internet. Its folder is /box. A command is stopped after ${BOX_LIMITS.commandMs / 1000} seconds; only the end of long output is shown.`,
      inputSchema: schema(["command"]),
      run: queued(async (a) => {
        const command = text(a, "command");
        if (!command || command.length > 20_000 || command.includes("\0")) throw new ToolMessage("command must be 1 to 20000 characters.");
        const r = await d.box.run(d.videoId, command, d.signal).catch(() => { throw new ToolMessage("The box could not run the command."); });
        if (r.killed === "disk") return say(`The box was removed: its folder grew to more than ${BOX_LIMITS.folderBytes / 1024 ** 3} GB, or the computer is nearly out of disk space. No more commands can run in this session.\n${r.output}`);
        if (r.timedOut) return say(`The command was stopped after ${BOX_LIMITS.commandMs / 1000} seconds.\n${r.output}`);
        return say(`exit code ${r.code}\n${r.output}`);
      }),
    },
    {
      name: "box_put",
      description: "Copy a file you wrote into the box. from is relative to film/, to is relative to /box.",
      inputSchema: schema(["from", "to"]),
      run: queued(async (a) => {
        const [from, to] = [text(a, "from"), text(a, "to")];
        const source = await plain(film, from);
        return frozen(async () => {
          await copy(source, await plain(inBox, to), from);
          return say(`copied to /box/${to}`);
        });
      }),
    },
    {
      name: "box_get",
      description: `Copy a file from the box into film/assets/ so the film can use it. from is relative to /box, to is relative to film/assets/. Types: ${ASSET_TYPES.join(" ")}.`,
      inputSchema: schema(["from", "to"]),
      run: queued(async (a) => {
        const [from, to] = [text(a, "from"), text(a, "to")];
        if (MODEL_TYPES.includes(path.extname(to).toLowerCase())) throw new ToolMessage("3D models come in only through get_model, which checks their licence and slims them.");
        if (!NAME.test(to) || !ASSET_TYPES.includes(path.extname(to).toLowerCase())) throw new ToolMessage(`${to || "to"} is not allowed: a plain name (letters, digits, . _ -) ending in ${ASSET_TYPES.join(" ")}.`);
        const dest = await plain(film, `assets/${to}`);
        return frozen(async () => {
          const source = await plain(inBox, from);
          const size = (await lstat(source).catch(() => null))?.size ?? 0;
          if (size <= MAX_ASSET_BYTES && (await sizeOfFolder(assets)) + size > MAX_ASSETS_BYTES) throw new ToolMessage(`${from} would take the film's assets past ${MAX_ASSETS_BYTES / 1024 / 1024} MB. Remove or shrink some first.`);
          await copy(source, dest, from);
          // The page's loader reads a model by its contents, not its name: a renamed model must not slip past get_model's licence check.
          if (await looksLikeModel(dest)) { await rm(dest, { force: true }); throw new ToolMessage("That file is a 3D model. 3D models come in only through get_model, which checks their licence and slims them."); }
          return say(`copied to film/assets/${to}`);
        });
      }),
    },
  ];
}
