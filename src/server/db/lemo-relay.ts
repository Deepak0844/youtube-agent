// The video id a relay route may act on: a lemo film that is not cancelled. The routes check the owner's session and the host themselves.
import type pg from "pg";
import { z } from "zod";

export async function liveLemoVideo(db: pg.Pool, raw: string): Promise<string | null> {
  const id = z.uuid().safeParse(raw);
  if (!id.success) return null;
  return (await db.query("select 1 from videos where id = $1 and kind = 'lemo' and status <> 'cancelled'", [id.data])).rowCount ? id.data : null;
}
