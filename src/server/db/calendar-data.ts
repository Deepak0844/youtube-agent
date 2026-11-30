import type pg from "pg";
import { listIdeas, type IdeaRow } from "@/server/db/ideas";
import { recentRuns, type ScheduleRunRow } from "@/server/db/scheduler";

// Read only data for /calendar. Nothing here writes.
export interface UploadLine {
  videoId: string;
  topic: string;
  status: string;
  at: Date | null;
}

export interface CalendarData {
  runs: ScheduleRunRow[]; // newest first, about 15
  ideas: IdeaRow[]; // top 10 proposed by score
  queue: UploadLine[];
  uploaded: UploadLine[];
}

async function uploadLines(db: pg.Pool, statuses: string[], limit: number): Promise<UploadLine[]> {
  const { rows } = await db.query<{ video_id: string; topic: string; status: string; at: Date | null }>(
    `select u.video_id, v.topic, u.status, coalesce(u.finished_at, u.started_at) as at
       from uploads u join videos v on v.id = u.video_id
      where u.status = any($1) order by coalesce(u.finished_at, u.started_at) desc nulls first limit $2`,
    [statuses, limit],
  );
  return rows.map((r) => ({ videoId: r.video_id, topic: r.topic, status: r.status, at: r.at }));
}

export async function loadCalendar(db: pg.Pool): Promise<CalendarData> {
  const [runs, ideas, queue, uploaded] = await Promise.all([
    recentRuns(db, 15),
    listIdeas(db),
    uploadLines(db, ["publish_approved", "uploading", "upload_failed"], 20),
    uploadLines(db, ["uploaded"], 20),
  ]);
  return {
    runs,
    ideas: ideas.filter((i) => i.status === "proposed").slice(0, 10),
    queue,
    uploaded,
  };
}
