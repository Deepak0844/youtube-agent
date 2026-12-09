export type Place = [number, number, number];
export type Path = [number, Place][];
export function ease(x: number): number;
export function pick(what: string, name: string, names: string[]): string;
export function along(path: Path, t: number): [Place, number, number, number | null];
export function travel(path: Path, t: number): [Place, number, number];
export function actingAt(moves: [number, string][], t: number): { move: string; seconds: number; weight: number }[];
export function going(path: Path, t: number): number;
export function facing(path: Path, t: number, rest: number): number;
export function eyeHigh(t: number, seed: number, mood: string): number;
export function isUpper(bone: string): boolean;
export function lookAngles(target: Place, place: Place, facingDeg: number, scale: number): { side: number; up: number };
export type Film = { DUR: number; LINES: Record<string, number>; EV: { t: number; type: string }[]; TEXTS: { id: string; text: string; style?: string; t0: number; t1: number }[] };
export function locked(target: object, values: Record<string, () => unknown>): void;
export function checkFilm(film: object): Film;
export function filmEvents(film: Film): Record<string, unknown>[];
export function hex(colour: string): string;
export function tubeRings(points: Place[], radius: number | number[], sides: number): { point: number[]; normal: number[] }[][];
export function random(seed: string | number): { next(): number; uniform(low: number, high: number): number; choice<T>(list: T[]): T; shuffle<T>(list: T[]): T[] };
export function needGround(place: { cut: number } | null | undefined): void;
export function groundLayers(spec: { layers: [string, number][]; stones: Record<string, unknown> }, cut: number, layers?: [string, number][]): [string, number][];
export function faceQuads(
  layers: [string, number][],
  holes: [number, number, number, number][],
  half: number,
  top?: (x: number) => number,
  sink?: number,
): { kind: string; top: number; low: number; thick: number; last: boolean; edge(x: number): number; quads: [number, number][][] }[];
export function checkBorewell(
  place: { cut: number; size: number; around: Place } | null,
  ask: { deep: number; width: number; layers: [string, number][]; well?: number[] },
): void;
export function needDugWell(dug: number): void;
export class Parts {
  use(key: string): void;
  settle(keys: string[], hide: (key: string) => void): void;
}
type Water = { top: number; bottom: number; surface: number | null } | null;
export function wellWater(at: { depth: number; water: number | null; dug: number; wellLevel: number | null }): [Water, Water];
export function needAble(objects: Record<string, object>, name: string, what: "open" | "reach"): void;
export function needHeld(objects: Record<string, object>, name: string): void;
export function needSpout(objects: Record<string, object>, name: string): void;
export function needStand(objects: Record<string, object>, name: string): void;
export function stroke(t: number, start?: number): number;
export function swingPoint(point: Place, hinge: Place, axis: string, degrees: number): Place;
type Texts = { id: string; text: string }[];
export function cardAt(texts: Texts, placed: Set<string>, id: string, size: { w: number; h: number }, x: number, y: number): { w: number; h: number };
export function cardTall(id: string, h: number): void;
export function allPlaced(texts: Texts, placed: Set<string>): void;
export function wordPx(widthAt: (px: number) => number): number;
export function faceBehind(heads: { x: number; y: number; reach: number }[], w: number, h: number, y: number): boolean;
export function checkPlace(name: string, size: number, cut: number): void;
export const SEA: number;
export function shore(y: number): number;
export function sandHeight(x: number, y: number): number;
export function seaWave(x: number, y: number, t: number): { z: number; crest: number; sand: number; deep: number; foam: number };
export function trafficX(i: number, n: number, speed: number, flip: number, t: number): number;
export function elbows(points: Place[], bend: number): { line: Place[]; joints: [Place, Place][] };
export function lengths(line: Place[]): number[];
export function partOf(line: Place[], amount: number, count: number): Place[];
export function takeGround(by: string | null | undefined, who: "ground" | "borewell" | "water"): string;
export function checkWaterHome(place: { cut: number; around: number[]; size: number } | null | undefined): void;

export function checkWarp(raw: unknown): Array<[number, number]>;
export function warpMap(anchors: Array<[number, number]>): { toOld(t: number): number; toNew(t: number): number };
export function applyLabels<T extends { id: string; text: string }>(texts: T[], labels: unknown): T[];
export function roomAt(x: number): number;
