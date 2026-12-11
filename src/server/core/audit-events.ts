// Audit event catalogue and detail redaction. Pure: no IO. The writer lives in src/server/db/audit.ts.
// Only event names listed here can be written through recordAudit (compile time and runtime).

export const AUDIT_EVENTS = {
  // Phase 1 foundations
  "setting.changed": "A system setting changed",
  "key.set": "An API key was saved to the vault",
  "key.removed": "An API key was removed from the vault",
  "key.tested": "An API key was tested",
  "model.added": "A model was added to the catalog",
  "model.changed": "A model in the catalog changed",
  "model.removed": "A model was removed from the catalog",
  "route.changed": "A model route changed",
  "model.tested": "A model was tested with one small call",
  "model.vision_tested": "A model was tested with one tiny picture",
  // Claude Code on this machine (ADR 0014; detail: source, stage -> model id before/after; result class only)
  "ai_source.changed": "The AI source for text stages was switched",
  "claude_code.tested": "Claude Code was tested with one tiny call",
  "claude_code.login_started": "A Claude sign-in was started on the Models page",
  "claude_code.login_submitted": "A sign-in code was sent to Claude (detail: accepted or not; never the code)",
  "google_app.saved": "The Google app details were saved",
  "google_app.tested": "The Google app details were format-checked",
  "meta_app.saved": "The Meta app details were saved",
  "instagram.connected": "An Instagram account was connected",
  "instagram.confirmed": "The owner confirmed an Instagram account for posting",
  "instagram.disconnected": "An Instagram account was disconnected",
  "instagram.post_queued": "An Instagram post was queued",
  "instagram.text_edited": "The owner edited a Reel's Instagram text",
  "instagram.post_cancelled": "An Instagram post was cancelled",
  "youtube.channel_connected": "A YouTube channel was connected (detail: channel id, status, old and new Google account ids; never a token or code)",
  "youtube.channel_confirmed": "The owner confirmed a connected channel is theirs (detail: channel id, session id)",
  "youtube.channel_disconnected": "A YouTube channel was disconnected and its saved token deleted here; revoking at Google is tried only when it was the last channel of the account, and is not guaranteed (detail: channel id, session id)",
  "youtube.channel_description_refreshed": "A channel's description was read from YouTube and saved as untrusted text for the idea researcher (detail: channel id, length, who asked; never the text or a token)",
  "youtube.channel_settings_changed": "The owner changed a channel's safety switches or defaults (detail: channel id, session id, each changed field with old and new value)",
  "youtube.channel_watermark_changed": "The owner changed a channel's watermark (detail: channel id, session id, kind, corner; never the picture)",
  "analytics.pulled": "Analytics were pulled from YouTube (detail: who asked, counts of videos pulled, failed, already done, skipped channels; never a token)",
  "comments.synced": "Comments were read from YouTube (detail: who asked, counts of videos read, new comments, failures, skipped channels; never comment text or a token)",
  "comment.drafts_added": "Reply drafts were written for a video's new comments; every draft starts held for review (detail: video id, counts)",
  "comment.reply_edited": "The owner edited a held reply, which voids any approval (detail: reply id, session id)",
  "comment.ignored": "The owner chose not to reply to a comment (detail: comment id, session id)",
  "comment.reply_dry_run": "A reply was approved in dry-run mode: the request that would be sent was recorded and nothing was sent to YouTube (detail: reply id, session id, text hash)",
  "comment.reply_posted": "A reply was approved by the owner and posted to YouTube (detail: reply id, YouTube comment id, session id, text hash)",
  "comment.reply_failed": "A reply post failed or its outcome is unclear, so it is never retried automatically (detail: reply id, reason class)",
  "comment.reply_resolved": "The owner checked YouTube and settled an unclear or stuck reply by hand; nothing was sent (detail: reply id, outcome, session id)",
  "backup.completed": "A backup was made (detail: session id, folder name, bytes, folders pruned; never a path or connection detail)",
  "backup.extra_dir_changed": "The owner turned the extra backup folder on or off (detail: session id, on or off; never the folder path)",
  "backup.restored": "A backup was restored from the command line (detail: backup folder name, the safety backup made first; never a path or connection detail)",
  "backup.failed": "A backup failed (detail: session id, reason class; never a path or connection detail)",
  "research.discovered": "Competitor suggestions were looked up on YouTube (detail: who asked, owner channel id, suggestions added, searches used today; never a token)",
  "research.winners": "Shorts that beat their channel's size were looked up on YouTube (detail: who asked, owner channel, keyword, language, subscriber ceiling, videos checked, how many found, searches today). Nothing found is stored.",
  "research.decided": "The owner chose Watch or Not relevant for a suggested channel (detail: owner channel id, competitor id, decision, session id)",
  "research.added": "The owner added a competitor channel to watch (detail: owner channel id, competitor id, session id)",
  "research.removed": "The owner stopped watching a channel (detail: owner channel id, competitor id, session id)",
  "research.refreshed": "Watched channels' public stats were refreshed from YouTube (detail: who asked, owner channel id, channels and videos counted)",
  "research.trends": "Trend lists were refreshed from Hacker News and Wikimedia (detail: who asked, item counts, sources that failed)",
  "research.trends_switched": "The owner turned the general trend lists on or off for one channel (detail: owner channel id, on, session id)",
  "research.purged": "Research rows not refreshed within 30 days were deleted (detail: counts per table)",
  "review.generated": "A weekly review was written (detail: week, who asked, shorts with data, whether a model added observations, model cost in micro-USD)",
  "optimizer.ran": "The optimizer looked at the numbers and wrote proposals (detail: who asked, proposals made, model cost in micro-USD)",
  "proposal.decided": "The owner accepted or dismissed an optimizer proposal; nothing else changes (detail: proposal id, kind, decision, session id)",
  "title_test.planned": "A title test was planned for an uploaded video; nothing on YouTube changes (detail: experiment id, video id)",
  "title_test.window_recorded": "The views of one title test window were read from saved snapshots (detail: experiment id, window label, views, days)",
  "title_test.concluded": "A title test was evaluated; the verdict is advice only (detail: experiment id, verdict)",
  "target.saved": "The owner saved a target (detail: channel id or all, metric, direction, value, session id)",
  "target.deleted": "The owner deleted a target (detail: target id, metric, session id)",
  "target.pause_fired": "Unattended drafting was switched off because cost per 1,000 views stayed over its target (detail: target dollars, shorts counted)",
  "retention.cleaned": "Old working files of an uploaded video were deleted (detail: video id, who asked, counts and bytes only; never a path)",
  "youtube.refresh_failed": "Google refused a saved channel token, so the channel needs reconnecting (detail: channel id, reason)",
  "api_token.created": "An API token was created (detail: ref, name, prefix, scopes, daily draft cap, session id; never the secret)",
  "api_token.revoked": "An API token was revoked (detail: ref, name, prefix, session id)",
  "vault.init": "The vault master key was initialised",
  "vault.unreadable": "A vault entry could not be decrypted",
  // Phase 2 gates (detail: video id, gate, short hash prefix only)
  "gate.approved": "A gate was approved",
  "gate.sent_back": "A gate was sent back",
  // Phase 2 publish (detail: ids, 12-character hash prefixes, content version ids; never a full hash or a file path)
  "publish.approved": "A publish was approved and queued for upload",
  "upload.started": "An approved upload began",
  "upload.refused": "A queued upload was refused before it began",
  // Phase 2 retries (detail: stage name and session id only)
  "breaker.reset": "A paused stage was released by the owner",
  // Phase 2 parked stages (detail: stage run id, video id, choice, reason, session id, dollar figure; never a call key)
  "stage.decision": "The owner resolved a parked stage",
  // Parked stage, "check the job" (detail: stage run id, video id, provider, provider job id, outcome, session id; never a key or a file path)
  "stage.job_checked": "The owner asked a provider about a parked paid job",
  // Phase 2 queue page (detail: ids and session id only)
  "stage.rerun_requested": "The owner asked to run a failed step again (detail: video id, stage, session id)",
  "stage.force_rerun_requested": "The owner asked to run a finished free step again (detail: video id, stage, session id)",
  "video.cancelled": "The owner cancelled a video",
  "upload.retry_requested": "The owner asked to send a failed upload again (detail: upload id, session id, whether Studio was checked first)",
  "upload.continue_requested": "The owner asked to continue an unclear upload on its saved YouTube session (detail: upload id, session id)",
  "upload.continue_started": "A continue of an unclear upload started its new attempt (detail: upload id, video id, approval id, attempt)",
  "upload.retry_started": "A human-requested re-send began after the job-time checks (detail: upload id, video id, approval id, attempt)",
  "upload.retry_refused": "A re-send was refused at job time (detail: upload id, reason)",
  "upload.checked": "The owner asked YouTube whether an unclear upload is live (detail: upload id, session id, outcome; never a token)",
  "upload.finished": "An upload ended (detail: upload id, outcome, YouTube video id when there is one; never a token or session address)",
  "upload.thumbnail": "The approved thumbnail of an uploaded long video was sent to YouTube (detail: upload id, video id, ok, reason; never a token)",
  "publish.choice_saved": "The owner chose visibility, schedule and channel for a publish (detail: video id, session id, visibility, publish time, channel id)",
  "upload.requeued": "An approved upload was sent to the uploader again",
  "video.created": "The owner started a new video",
  // Lemo films (detail: video id, session id)
  "lemo.session_started": "The owner started a lemo film's Claude Code session on the Mac",
  "lemo.session_resumed": "The owner resumed a lemo film's session",
  "lemo.cap_raised": "The owner allowed another 300 rupees for a lemo film",
  "lemo.session_stopped": "The owner stopped a lemo film's session",
  "lemo.film_done": "The owner said a lemo film is finished, so it is brought into the video",
  "lemo.script_approved": "The owner approved a You build film's script",
  "lemo.still_approved": "The owner approved a You build film's sample picture",
  "video.character_set": "The owner chose (or cleared) the locked character picture of an AI video (detail: video, asset id)",
  "outline.edited": "The owner edited the chapters of a long video's outline (detail: video id, session id, chapter count; never the text)",
  "dryrun.started": "A development dry run was started",
  // Mango films (detail: video id, old and new rupee limit, session id)
  "film.limit_raised": "The owner let one film use more (its rupee limit was raised)",
  // Phase 2 notifications (detail: event, channel, error class only)
  "notify.delivery_failed": "A notification channel failed to deliver",
  // Phase 3 budgets (detail: template scope, old and new cap in micro-USD; null means no limit)
  "budget.cap_changed": "A spending cap was changed",
  // Phase 3 providers page (detail: provider id, enabled; media route changes reuse route.changed with kind, scope, provider, voice)
  "provider.toggled": "A media provider was switched on or off",
  // Phase 3 captions (detail: video id, session id)
  "captions.checked": "The owner ticked that the approximate captions were checked",
  // Phase 3 asset ingest (detail: ingest job id, kind, asset id, whether it was a duplicate; never a file name or path)
  "asset.added": "An uploaded file was checked and added to the library",
  "asset.cutout_queued": "The owner asked for a see-through cut-out of a library picture (detail: asset, method)",
  "asset.cutout_made": "A see-through cut-out of a library picture was made (detail: source asset, new asset, method)",
  "asset.upload_refused": "An uploaded file was refused",
  // Phase 3 assets page (detail: asset ids and counts only; never a file name or path)
  "asset.kept": "An asset's Keep switch was changed",
  "asset.deleted": "Assets were moved to the trash",
  "asset.restored": "An asset was restored from the trash",
  "asset.tagged": "Tags were added to assets",
  // Phase 4 scenes (detail: video id, scene ids, versions, session id; never scene text)
  // Phase 4 code scenes (detail: video id, attempts, reason class; never source text)
  "video.tsx_fallback": "A code-scene video could not be made and was switched to the scene kit",
  "tsx.library_approved": "The owner approved saving a custom animation to the library (hash of the file; no source text)",
  "scenes.rechecked": "The saved scenes were re-checked against the house rules (free)",
  "scenes.repaired": "Failing scenes were repaired into a new version",
  "scenes.undone": "The previous scenes version was made current again",
  "scenes.repair_requested": "A repair of the failing scenes was requested",
  "video.derived_created": "The owner made a short from a run of scenes of a long video (detail: new video id, long video id, first and last scene, session id)",
  "video.version_made": "The owner started a new Short on the same topic as another video, as a different video type (detail: new video id, original video id, type, session id)",
  "video.thumbnail_requested": "The owner asked for the thumbnail card of a long video (detail: video id, whether one of their own pictures is on it, stage run id, session id)",
  "video.reframe_requested": "The owner asked for a 16:9 or 1:1 version of a finished video (detail: video id, format, stage run id, session id)",
  "clips.source_uploaded": "The owner uploaded a video to cut clips from (detail: new video id, file size in bytes, session id; never the file name)",
  "clips.requested": "The owner asked for a batch of short clips to be cut from a finished video (detail: video id, stage run id, session id)",
  "clips.short_created": "The owner made a Short from a clip of a finished video (detail: new video id, source video id, batch, clip id, how many of the source's evidence claims the clip does not state, session id)",
  "seo.requested": "The owner asked for titles, description and tags for the approved script (detail: video id, stage run id, session id)",
  "seo.auto_requested": "The first titles, description and tags were queued automatically after the video finished rendering (detail: video id, stage run id)",
  // Phase 5 slice 3 (detail: video id, session id; never claim text or URLs)
  "upload_details.saved": "The owner saved the upload details (title, description, tags, category, language, made for kids, synthetic content)",
  "evidence.saved": "The owner saved the evidence claims (detail: video id, session id, claim count)",
  "evidence.verified": "The owner ran Save and verify on the evidence (detail: video id, session id, ok, sources checked)",
  "evidence.reseeded": "The owner re-seeded the evidence claims from the script (detail: video id, session id, claim count)",
  // Phase 4 sound tab (detail: video id, session id, library item id or stage run id; never a file path)
  "sound.bed_chosen": "The owner picked the music bed for a video (or removed it)",
  "sound.ear_ok": "The owner listened and ticked that the sound is OK",
  // 3D films' own objects (detail: video id, object name, session id)
  "object.kept": "The owner kept an object a film built, for later films to use",
  "object.removed": "The owner removed a kept object",
  // Phase 6.3 ideas (detail: idea id, video id, session id, counts; never idea text or source links)
  "idea.added": "The owner added an idea to the backlog (detail: idea id, source count, session id)",
  "ideas.researched": "The idea researcher ran one capped model call and added proposed ideas; nothing was drafted or approved (detail: who asked, ideas added, model cost in micro-USD)",
  "idea.filmed": "The owner started a film from an idea with the New video form (detail: idea id, video id, session id)",
  "idea.dismissed_unproven": "The owner dismissed every waiting idea that had no proof (detail: how many, session id)",
  "ideas.channel_type": "A channel's type for idea research was set, by research or by the owner (detail: channel row id, who set it, session id)",
  "idea.dismissed": "The owner dismissed an idea (detail: idea id, session id)",
  "scheduler.draft_started": "Overnight drafting started a normal draft from an idea; nothing was approved or uploaded (detail: idea id, video id, kind, number this night)",
  "idea.drafted": "The owner turned an idea into a normal video draft; nothing was approved or uploaded (detail: idea id, video id, kind, session id)",
  // Phase 6b.1 series (detail: series id, part number, video id, session id; never titles or premise text)
  "series.created": "The owner created a series (detail: series id, channel id, formats, whether it has a spend cap, session id)",
  "series.part_started": "The owner started a series part as a normal video draft; nothing was approved or uploaded (detail: series id, part number, video id, session id)",
  "series.part_redo": "The owner put a started series part back in the plan to film it again; the old video is kept (detail: series id, part number, session id)",
  "series.cast_forgotten": "The owner threw away a series' saved cast; the next part started saves a new one (detail: series id, session id)",
  // Already written by owner setup, login and TOTP code
  "owner.created": "Owner account created",
  "owner.reset_completed": "Owner account reset completed",
  "owner.create_link": "Owner setup link issued",
  "owner.reset_link": "Owner reset link issued",
  "login.success": "Owner signed in",
  "login.failure": "Owner sign-in failed",
  "password.changed": "Owner password changed",
  "password.change_failure": "Owner password change failed",
  "session.revoked": "The owner signed out another session from the Account page (detail: that session id, the signed-in session id; never the token)",
  "sessions.others_revoked": "The owner signed out every other session from the Account page (detail: how many, the signed-in session id)",
  "totp.enabled": "Two-factor sign-in enabled",
  "totp.disabled": "Two-factor sign-in disabled",
  "totp.backfilled": "Existing two-factor secrets were encrypted into the vault",
  "totp.recovery_regenerated": "Recovery codes regenerated",
} as const;

export type AuditEvent = keyof typeof AUDIT_EVENTS;

export function isAuditEvent(e: unknown): e is AuditEvent {
  return typeof e === "string" && Object.hasOwn(AUDIT_EVENTS, e);
}

export const REDACTED = "[redacted]";
const REDACTED_KEY = "[redacted-key]";

// Key names that may hold a secret. Deliberately broad (fail safe): a harmless field that matches is blanked, never stored.
const SECRET_KEY_RE = /secret|pass|pwd|token|code|key|authorization|cookie|totp|otp|credential|bearer/i;
// A run of 32+ URL-safe / base64 characters anywhere in a string looks like a token, hash, key or link.
const LONG_TOKEN_RE = /[A-Za-z0-9_+/=-]{32,}/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i; // row ids are not secrets
const MAX_DEPTH = 8;

const looksSecret = (s: string) => !UUID_RE.test(s) && LONG_TOKEN_RE.test(s);

export interface Redaction {
  safe: Record<string, unknown>;
  /** Key names (never values) that were blanked, so a caller bug is visible without leaking anything. */
  redacted: string[];
}

export function redactDetail(detail: Record<string, unknown> = {}): Redaction {
  const redacted: string[] = [];
  const seen = new WeakSet<object>();

  const walk = (v: unknown, key: string, depth: number): unknown => {
    switch (typeof v) {
      case "string":
        if (looksSecret(v)) return (redacted.push(key), REDACTED);
        return v;
      case "number":
      case "boolean":
        return v;
      case "bigint":
        return v.toString();
      case "object": {
        if (v === null) return null;
        if (depth >= MAX_DEPTH) return (redacted.push(key), REDACTED); // too deep to inspect, so not stored
        if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
        if (seen.has(v)) return "[circular]";
        seen.add(v);
        const out = Array.isArray(v) ? v.map((x) => walk(x, key, depth + 1)) : walkObject(v as Record<string, unknown>, depth);
        seen.delete(v);
        return out;
      }
      default:
        return undefined; // undefined, function, symbol: not storable
    }
  };

  const walkObject = (o: Record<string, unknown>, depth: number): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o)) {
      if (k === "__proto__") continue;
      if (looksSecret(k)) {
        redacted.push(REDACTED_KEY);
        out[`${REDACTED_KEY}:${redacted.length}`] = REDACTED;
        continue;
      }
      if (SECRET_KEY_RE.test(k)) {
        redacted.push(k);
        out[k] = REDACTED;
        continue;
      }
      let val: unknown;
      try {
        val = o[k];
      } catch {
        redacted.push(k); // a throwing getter is not trusted
        out[k] = REDACTED;
        continue;
      }
      const w = walk(val, k, depth + 1);
      if (w !== undefined) out[k] = w;
    }
    return out;
  };

  return { safe: walkObject(detail ?? {}, 0), redacted };
}
