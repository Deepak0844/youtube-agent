export type Point = [number, number, number];
export function amount(name: string, value: number): number;
export function known(piece: string, parts: string[], name: string): string;
export function placed(point: Point, at: Point, scale: number): Point;
export function waterState(o: { sump: number; tank: number; pump: boolean; tap: number; rising?: number | null; falling?: number | null; drain?: number | null }): { pump: boolean; rising: number; falling: number; tap: number; drain: number };
export const FLOW: number;
export function pathLength(points: Point[]): number;
export function atDistance(points: Point[], s: number): Point;
export function beads(points: Point[], t: number, amount: number, n: number): [Point, Point][];
