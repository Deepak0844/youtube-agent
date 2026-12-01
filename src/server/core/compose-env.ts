import path from "node:path";

// The .env that `npm run compose:up` writes for docker-compose.yml on a first run. Pure: the caller supplies the secrets and ids.
export const COMPOSE_ENV_KEYS = [
  "POSTGRES_PASSWORD",
  "YTSTUDIO_OWNER_PASSWORD",
  "YTSTUDIO_APP_PASSWORD",
  "YTSTUDIO_BACKUP_PASSWORD",
  "RENDER_RUNNER_TOKEN",
  "VAULT_MASTER_KEY",
  "HOST_STORAGE_ROOT",
  "APP_URL",
  "RENDER_IMAGE",
  "APP_UID",
  "APP_GID",
  "DOCKER_GID",
  "RENDER_HELPER_TOKEN",
] as const;

export function renderComposeEnv(o: { hostStorageRoot: string; mountRoot?: string; uid: number; gid: number; dockerGid: number; password: () => string; masterKey: () => string }): string {
  if (!path.isAbsolute(o.hostStorageRoot)) throw new Error("hostStorageRoot must be an absolute path.");
  const v: Record<(typeof COMPOSE_ENV_KEYS)[number], string> = {
    POSTGRES_PASSWORD: o.password(),
    YTSTUDIO_OWNER_PASSWORD: o.password(),
    YTSTUDIO_APP_PASSWORD: o.password(),
    YTSTUDIO_BACKUP_PASSWORD: o.password(),
    RENDER_RUNNER_TOKEN: o.password(), // base64url: letters, digits, - and _
    VAULT_MASTER_KEY: o.masterKey(),
    HOST_STORAGE_ROOT: o.hostStorageRoot,
    APP_URL: "http://localhost:3000",
    RENDER_IMAGE: "ytstudio-render:dev",
    APP_UID: String(o.uid),
    APP_GID: String(o.gid),
    DOCKER_GID: String(o.dockerGid),
    RENDER_HELPER_TOKEN: o.password(),
  };
  // RENDER_MOUNT_ROOT is not in COMPOSE_ENV_KEYS: only Windows writes it (the folder as Docker spells it), right after HOST_STORAGE_ROOT.
  return COMPOSE_ENV_KEYS.flatMap((k) => [`${k}=${v[k]}`, ...(k === "HOST_STORAGE_ROOT" && o.mountRoot !== undefined ? [`RENDER_MOUNT_ROOT=${o.mountRoot}`] : [])]).join("\n") + "\n";
}
