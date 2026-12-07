import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { castProblems, restoreCast } from "@/server/mango/cast";

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "cast-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function folder(name: string, files: Record<string, string>) {
  const dir = path.join(root, name);
  for (const [f, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, f)), { recursive: true });
    await writeFile(path.join(dir, f), text);
  }
  return dir;
}
const good = { "cast/CAST.md": "Kamala", "cast/kamala.js": 'import { x } from "/core/lib.js";\nimport * as T from "three";\nimport "./parts/hair.js";', "cast/parts/hair.js": 'import "../kamala.js";' };

describe("castProblems", () => {
  it("accepts a cast that needs nothing outside itself", async () => {
    expect(await castProblems(await folder("film", good))).toEqual([]);
  });
  it("names what is missing, and an import that leaves the folder", async () => {
    expect(await castProblems(await folder("none", { "index.html": "" }))).toEqual(["film/cast/CAST.md is missing.", "film/cast/ has no drawing code (.js)."]);
    expect(await castProblems(await folder("out", { ...good, "cast/a.js": 'import e from "../engine.js";' }))).toEqual(["film/cast/a.js imports ../engine.js, which is outside film/cast/."]);
  });
  it("is not fooled by the word from in code, strings or comments", async () => {
    const code = "const a = QS.get('from') || 0, to = QS.get('to');\n// copied from '../x.js'\n/* from \"../y.js\" */\nexport const b = 1;";
    expect(await castProblems(await folder("words", { ...good, "cast/q.js": code }))).toEqual([]);
    expect(await castProblems(await folder("multi", { ...good, "cast/m.js": "import {\n  a,\n} from '../x.js';" }))).toHaveLength(1);
    expect(await castProblems(await folder("re", { ...good, "cast/r.js": "export * from '../x.js';\nawait import('../y.js');\nimport '../z.js';" }))).toHaveLength(3);
  });
  it("refuses a link", async () => {
    const dir = await folder("link", good);
    await symlink("/etc/hosts", path.join(dir, "cast/hosts.txt"));
    expect(await castProblems(dir)).toEqual(["cast/hosts.txt is not allowed in the cast folder"]);
  });
});

describe("restoreCast", () => {
  it("says nothing changed for an exact copy", async () => {
    const saved = path.join(await folder("saved", good), "cast");
    const work = await folder("work", good);
    expect(await restoreCast(saved, work)).toBe(false);
  });
  it("puts back edited and deleted files and removes extra ones", async () => {
    const saved = path.join(await folder("saved", good), "cast");
    const work = await folder("work", { ...good, "cast/kamala.js": "changed", "cast/extra.js": "new" });
    await rm(path.join(work, "cast/CAST.md"));
    expect(await restoreCast(saved, work)).toBe(true);
    expect(await readFile(path.join(work, "cast/CAST.md"), "utf8")).toBe("Kamala");
    expect(await readFile(path.join(work, "cast/kamala.js"), "utf8")).toContain("/core/lib.js");
    await expect(readFile(path.join(work, "cast/extra.js"))).rejects.toThrow();
  });
  it("refuses to go on without the saved cast", async () => {
    await expect(restoreCast(path.join(root, "gone"), root)).rejects.toThrow("saved cast is missing");
  });
});
