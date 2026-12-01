import { describe, expect, it } from "vitest";
import { findMountRoot, windowsMountForms } from "@/server/core/mount-forms";
import { mountRootProblem } from "@/server/render/render-job";

describe("windowsMountForms", () => {
  it("gives the four forms in order for a Windows folder", () => {
    expect(windowsMountForms("C:\\Users\\Jane Doe\\data")).toEqual({
      forms: ["/run/desktop/mnt/host/c/Users/Jane Doe/data", "/host_mnt/c/Users/Jane Doe/data", "//c/Users/Jane Doe/data", "C:/Users/Jane Doe/data"],
    });
  });
  it("treats a lowercase drive letter and forward slashes the same", () => {
    expect(windowsMountForms("c:/Users/x")).toEqual(windowsMountForms("C:\\Users\\x"));
    expect((windowsMountForms("c:\\Users\\x") as { forms: string[] }).forms[3]).toBe("C:/Users/x");
  });
  it("passes spaces and brackets through, and every form is a valid mount root", () => {
    const r = windowsMountForms("D:\\OneDrive (Work)\\yt studio\\data") as { forms: string[] };
    expect(r.forms[0]).toBe("/run/desktop/mnt/host/d/OneDrive (Work)/yt studio/data");
    for (const f of r.forms) expect(mountRootProblem(f), f).toBeNull();
  });
  it("refuses a network share and a path with a comma, quote or line break, in plain words", () => {
    for (const p of ["\\\\server\\share\\data", "C:\\a,b", 'C:\\a"b', "C:\\a\nb", "/not/windows"]) {
      const r = windowsMountForms(p);
      expect("problem" in r && r.problem.length > 10, p).toBe(true);
    }
  });
});

describe("findMountRoot", () => {
  it("returns the first form that works and does not try the rest", async () => {
    const tried: string[] = [];
    const r = await findMountRoot(["a", "b", "c"], async (f) => { tried.push(f); return f === "b"; });
    expect(r).toBe("b");
    expect(tried).toEqual(["a", "b"]);
  });
  it("returns null when none works", async () => {
    expect(await findMountRoot(["a", "b"], async () => false)).toBeNull();
  });
});
