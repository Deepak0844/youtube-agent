export const PLACES: string[];
export function animalFrame(frames: number, loops: boolean, seconds?: number | null, metres?: number | null, stride?: number | null): number;
export function gait(speed: number, runFrom: number): "walk" | "run";
export function animalPlace(animal: string, place: string): null;
export function animalEye(t: number, seed: number, mood: string): number;
export function animalLook(target: number[], place: number[], facing: number, scale: number, headZ: number): [number, number];
export function animalGoing(path: [number, number[]][], t: number): number;
