import { bootstrapRoles } from "@/server/db/bootstrap";
import { createPool } from "@/server/db/pool";

// Usage: BOOTSTRAP_DATABASE_URL=<superuser url of the target db> AISTUDIO_OWNER_PASSWORD=... AISTUDIO_APP_PASSWORD=... [AISTUDIO_BACKUP_PASSWORD=...] npm run db:bootstrap
async function main(): Promise<void> {
  const url = process.env.BOOTSTRAP_DATABASE_URL;
  const ownerPassword = process.env.AISTUDIO_OWNER_PASSWORD;
  const appPassword = process.env.AISTUDIO_APP_PASSWORD;
  const backupPassword = process.env.AISTUDIO_BACKUP_PASSWORD || undefined; // optional: the read-only backup role (compose)
  if (!url || !ownerPassword || !appPassword) {
    process.stderr.write("BOOTSTRAP_DATABASE_URL, AISTUDIO_OWNER_PASSWORD and AISTUDIO_APP_PASSWORD must be set\n");
    process.exitCode = 1;
    return;
  }
  const pool = createPool(url);
  try {
    await bootstrapRoles(pool, { ownerPassword, appPassword, ...(backupPassword && { backupPassword }) });
    process.stdout.write(`roles aistudio_owner and aistudio_app${backupPassword ? " and aistudio_backup" : ""} are ready\n`);
  } catch (err) {
    process.stderr.write(`failed: ${err instanceof Error ? err.message : "unknown error"}\n`);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
}
void main();
