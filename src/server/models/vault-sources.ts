import type pg from "pg";
import { secretName } from "@/server/core/provider-keys";
import { loadKeyring } from "@/server/db/master-key";
import { getSecret, hasSecret } from "@/server/db/vault";
import { safeFetch } from "@/server/net/safe-fetch";
import { hostedApiFetch } from "@/server/wiring/image-wire";
import type { SourceDeps } from "./sources";

/** The model sources with the Sketchfab key from the vault. The key is read per call and never leaves this process. */
export const vaultModelSources = (db: pg.Pool): SourceDeps => ({
  fetch: hostedApiFetch(safeFetch),
  getKey: async () => ((await hasSecret(db, secretName("sketchfab"))) ? getSecret(db, loadKeyring(), secretName("sketchfab")) : null),
});
