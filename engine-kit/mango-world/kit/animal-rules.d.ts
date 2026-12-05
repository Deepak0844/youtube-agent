export const PLACES: string[];
export function animalFrame(frames: number, loops: boolean, seconds?: number | null, metres?: number | null, stride?: number | null): number;
export function gait(speed: number, runFrom: number, scale?: number): "walk" | "run";
export function animalMoves(moves: [number, string][] | null | undefined): [number, string][];
export function animalCheck(path: unknown[] | null | undefined, look: number[] | null | undefined): null;
export function animalPlace(animal: string, place: string): null;
export function animalEye(t: number, seed: number, mood: string): number;
export function animalLook(target: number[], place: number[], facing: number, scale: number, headZ: number): [number, number];
export function animalGoing(path: [number, number[]][], t: number): number;
