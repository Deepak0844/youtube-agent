// Shared by the Instagram client (providers), account connect (db) and login helpers (core): the Graph API version and
// the injected HTTP function. Production calls go through safeFetch; tests pass fakes.
import { GRAPH_VERSION } from "@/server/core/meta-app";
import { safeFetch } from "./safe-fetch";

export { GRAPH_VERSION };
export type MetaHttp = (url: string, init?: RequestInit, opts?: { timeoutMs?: number }) => Promise<Response>;
export const defaultMetaHttp: MetaHttp = (url, init, opts) => safeFetch(url, init, { mode: "indirect", ...(opts?.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}) });
