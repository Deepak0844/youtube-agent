import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { expect } from "vitest";

// Runs the same pure rule in the Blender kit (Python) and the browser kit (JavaScript) and holds both to one answer.
// Python names are snake_case, JavaScript ones camelCase. One dict argument is passed to Python as keywords.

export const hasPython = spawnSync("python3", ["--version"]).status === 0;
const BLENDER_KIT = path.resolve("engine-kit/blender/kit");

const camel = (s: string) => s.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
const round = (v: unknown): unknown =>
  typeof v === "number" ? Math.round(v * 1e5) / 1e5 + 0 : Array.isArray(v) ? v.map(round) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;

function python(module: string, fn: string, args: unknown[]): { ok: unknown } | { error: string } {
  const code = `import json, sys
sys.path.insert(0, ${JSON.stringify(BLENDER_KIT)})
import ${module} as m
a = json.loads(sys.argv[1])
try:
    r = getattr(m, ${JSON.stringify(fn)})(**a[0]) if len(a) == 1 and isinstance(a[0], dict) else getattr(m, ${JSON.stringify(fn)})(*a)
    print(json.dumps({"ok": r}))
except ValueError as e:
    print(json.dumps({"error": str(e)}))`;
  return JSON.parse(execFileSync("python3", ["-I", "-B", "-c", code, JSON.stringify(args)], { encoding: "utf8" })) as { ok: unknown } | { error: string };
}

function javascript(lib: Record<string, unknown>, fn: string, args: unknown[]): { ok: unknown } | { error: string } {
  const f = lib[camel(fn)] as (...a: unknown[]) => unknown;
  if (typeof f !== "function") throw new Error(`no ${camel(fn)} in the browser rules`);
  try {
    return { ok: f(...args) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** both(fn, args, expected) and bothThrow(fn, args, message) for one pair of rule files. */
export function twoKits(module: string, lib: Record<string, unknown>) {
  const both = (fn: string, args: unknown[], expected: unknown) => {
    const py = python(module, fn, args);
    const js = javascript(lib, fn, args);
    expect(round(py), `python ${fn}`).toEqual({ ok: round(expected) });
    expect(round(js), `javascript ${fn}`).toEqual({ ok: round(expected) });
  };
  const bothThrow = (fn: string, args: unknown[], message: string) => {
    expect(python(module, fn, args), `python ${fn}`).toEqual({ error: message });
    expect(javascript(lib, fn, args), `javascript ${fn}`).toEqual({ error: message });
  };
  return { both, bothThrow };
}
