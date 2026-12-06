import { describe, expect, it } from "vitest";
import { planAiSource, readRemembered, type SwitchInput } from "@/server/core/ai-source";
import type { ModelRow } from "@/server/core/llm-catalog";

const all = { structuredOutput: true, toolUse: true, vision: true, nativeWebSearch: true, contextWindow: 200000 };
const api: ModelRow = { id: "00000000-0000-4000-8000-0000000000a1", provider: "anthropic", modelId: "m", label: "Paid", baseUrl: null, prices: { inputPerMTokMicro: 1, outputPerMTokMicro: 1 }, isFree: false, capabilities: all, enabled: true, endpointKind: "hosted" };
const other: ModelRow = { ...api, id: "00000000-0000-4000-8000-0000000000a2", label: "Other" };
const cc: ModelRow = { id: "00000000-0000-4000-8000-0000000000c1", provider: "claude_code", modelId: "default", label: "Claude Code", baseUrl: null, prices: null, isFree: true, capabilities: { structuredOutput: true, toolUse: false, vision: false, nativeWebSearch: false, contextWindow: 200000 }, enabled: true, endpointKind: "local" };

const everyStageOnApi = { qa_vision: api.id, research: api.id, titles: api.id };
const base: SwitchInput = { on: true, routes: everyStageOnApi, models: [api, other, cc], local: [], previous: null, claudeCodeId: cc.id };

describe("AI source switch (pure)", () => {
  it("ON routes the text stages and the picture checks Claude Code can do (not tool stages) and remembers what they had", () => {
    const p = planAiSource(base);
    if (!p.ok) throw new Error(p.reason);
    expect(p.routes).toEqual({ ...everyStageOnApi, titles: cc.id, comment_replies: cc.id, qa_vision: cc.id });
    expect(p.previous).toMatchObject({ titles: api.id, qa_vision: api.id, comment_replies: null });
    const text = p.notes.join("\n");
    expect(text).toMatch(/Research and ideas stays on its current model/);
  });

  it("ON judges Claude Code as tool-free even if an older catalog row claims tools", () => {
    const p = planAiSource({ ...base, models: [api, other, { ...cc, capabilities: all }] });
    expect(p.ok && [p.routes.titles, p.routes.research, p.routes.qa_vision]).toEqual([cc.id, api.id, cc.id]);
  });

  it("ON refuses when already on, without a Claude Code model, or when it is disabled", () => {
    expect(planAiSource({ ...base, previous: {} }).ok).toBe(false);
    expect(planAiSource({ ...base, claudeCodeId: undefined }).ok).toBe(false);
    expect(planAiSource({ ...base, claudeCodeId: api.id }).ok).toBe(false); // not a claude_code row
    expect(planAiSource({ ...base, models: [api, { ...cc, enabled: false }] }).ok).toBe(false);
  });

  it("OFF restores the remembered routes stage by stage, including 'no model'", () => {
    const on = planAiSource(base);
    if (!on.ok) throw new Error();
    const routes = Object.fromEntries(Object.entries(on.routes).filter(([, v]) => v !== null)) as Record<string, string>;
    const off = planAiSource({ ...base, on: false, routes, previous: on.previous });
    if (!off.ok) throw new Error(off.reason);
    expect(off.routes).toEqual({ ...everyStageOnApi, comment_replies: null });
    expect(off.previous).toBeNull();
    expect(off.notes).toEqual([]);
  });

  it("OFF leaves a stage the owner changed after switching, and unsets one whose model was deleted or disabled (and says so)", () => {
    const routes = { titles: cc.id, research: other.id, comment_replies: cc.id, qa_vision: cc.id };
    const previous = { titles: "00000000-0000-4000-8000-0000000000dd", research: api.id, comment_replies: other.id, qa_vision: api.id };
    const off = planAiSource({ ...base, on: false, routes, previous, models: [api, { ...other, enabled: false }, cc] });
    if (!off.ok) throw new Error(off.reason);
    expect(off.routes).toMatchObject({ titles: null, research: other.id, comment_replies: null, qa_vision: api.id });
    expect(off.notes.join("\n")).toMatch(/Titles and insights: the model it used before was deleted, so it is now unset/);
    expect(off.notes.join("\n")).toMatch(/Research and ideas keeps the model you chose/);
    expect(off.notes.join("\n")).toMatch(/Comment replies: the model it used before \(Other\) is disabled/);
  });

  it("OFF refuses when the switch is not on and ignores unknown stages in the remembered set", () => {
    expect(planAiSource({ ...base, on: false }).ok).toBe(false);
    const off = planAiSource({ ...base, on: false, routes: {}, previous: { nope: api.id } });
    expect(off.ok && Object.values(off.routes).every((v) => v === null)).toBe(true);
  });

  it("OFF unsets every stage still on Claude Code, including one routed there by hand before ON, and says so", () => {
    const routes = { qa_vision: cc.id, titles: cc.id, comment_replies: cc.id };
    const previous = { qa_vision: cc.id, comment_replies: api.id }; // qa_vision was on Claude Code by hand; titles was never remembered
    const off = planAiSource({ ...base, on: false, routes, previous });
    if (!off.ok) throw new Error(off.reason);
    expect(off.routes).toMatchObject({ qa_vision: null, titles: null, comment_replies: api.id });
    const text = off.notes.join("\n");
    expect(text).toMatch(/QA, vision review was on Claude Code, which is now off, so it is unset/);
    expect(text).toMatch(/Titles and insights was on Claude Code/);
  });

  it("OFF ignores prototype-looking stage names in a hostile remembered set", () => {
    const hostile = JSON.parse(`{"constructor":"${api.id}","__proto__":"${api.id}","titles":null}`) as Record<string, string | null>;
    const off = planAiSource({ ...base, on: false, routes: { titles: cc.id }, previous: hostile });
    if (!off.ok) throw new Error(off.reason);
    expect(Object.keys(off.routes).sort()).toEqual(["comment_replies", "qa_vision", "research", "titles"]);
    expect(off.routes.titles).toBeNull();
  });
});

describe("readRemembered", () => {
  it("anything that is not a valid remembered set means 'no previous routes'", () => {
    for (const v of [null, undefined, 5, "x", [], [api.id], { outline: "not-a-uuid" }, { "Bad Key": null }]) expect(readRemembered(v), JSON.stringify(v)).toBeNull();
    expect(readRemembered({})).toEqual({});
    expect(readRemembered({ outline: api.id, titles: null })).toEqual({ outline: api.id, titles: null });
  });
});
