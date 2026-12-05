// Shapes shared by the server action and the client form. The submitted secrets are never part of any state.
import type { MetaFieldErrors } from "@/server/db/meta-app";

export interface MetaSaveState { status: "idle" | "saved" | "error"; message?: string; fieldErrors?: MetaFieldErrors }
export const IDLE_META: MetaSaveState = { status: "idle" };
