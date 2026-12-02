// A channel's watermark in the database. Saved by the owner session only; the picture bytes are never audited.
import type pg from "pg";
import { actorProblem, ACTOR_REASON, type GateActor } from "@/server/core/approvals";
import { parseWatermark, type Watermark, type WatermarkInput } from "@/server/core/watermark";
import { recordAudit } from "@/server/db/audit";

const COLS = "c.watermark_kind as kind, c.watermark_corner as corner, c.watermark_text as text, c.watermark_png as png";

export async function saveWatermark(pool: pg.Pool, id: string, raw: WatermarkInput, actor: GateActor): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (actorProblem(actor)) return { ok: false, reason: ACTOR_REASON };
  const p = parseWatermark(raw);
  if (!p.ok) return p;
  const client = await pool.connect();
  try {
    await client.query("begin");
    const cur = await client.query<{ channel_id: string; watermark_kind: string | null; watermark_png: Buffer | null }>("select channel_id, watermark_kind, watermark_png from youtube_channels where id = $1 for update", [id]);
    const row = cur.rows[0];
    const v = p.value;
    const png = v.kind === "none" ? null : (v.png ?? (row?.watermark_kind === "logo" ? row.watermark_png : null));
    if (!row || (v.kind !== "none" && !png)) {
      await client.query("rollback");
      return { ok: false, reason: row ? "Choose a PNG file for the logo." : "That channel was not found." };
    }
    const values = v.kind === "none" ? [null, null, null, null] : [v.kind, v.corner, v.text, png];
    await client.query("update youtube_channels set watermark_kind = $2, watermark_corner = $3, watermark_text = $4, watermark_png = $5, updated_at = now() where id = $1", [id, ...values]);
    await recordAudit(client, "youtube.channel_watermark_changed", { channelId: row.channel_id, sessionId: actor.sessionId, kind: v.kind, corner: v.kind === "none" ? null : v.corner });
    await client.query("commit");
    return { ok: true };
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** The mark of the channel this video is for, or null (no channel, or the channel has none). */
export async function loadWatermarkForVideo(db: Pick<pg.Pool, "query">, videoId: string): Promise<Watermark | null> {
  const { rows } = await db.query<Watermark>(`select ${COLS} from videos v join youtube_channels c on c.channel_id = v.channel_id where v.id = $1 and c.watermark_kind is not null`, [videoId]);
  return rows[0] ?? null;
}

/** Saved marks by youtube_channels.id, for the settings page. */
export async function listWatermarks(db: Pick<pg.Pool, "query">): Promise<Map<string, Watermark>> {
  const { rows } = await db.query<Watermark & { id: string }>(`select c.id, ${COLS} from youtube_channels c where c.watermark_kind is not null`);
  return new Map(rows.map(({ id, ...mark }) => [id, mark]));
}
