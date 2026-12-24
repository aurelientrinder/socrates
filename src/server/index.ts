/**
 * THE SERVER-SIDE SURFACE — the only src module (besides the core barrel)
 * that app/ may import. Route handlers and server components come through
 * here; nothing under app/ touches src/store or src/agent directly.
 */

export * from "./chat-handler.ts";
export { handleAside, parseAsideInput } from "./aside.ts";
export * from "./events-stream.ts";
export * from "./chats.ts";
export { backupIfDue, exportData } from "./backup.ts";
export { listSnapshots, restoreExport, restoreSnapshot, RestoreError } from "./restore.ts";
export * from "./web-auth.ts";
export * from "./review.ts";
export * from "./flashcards.ts";
export * from "./exams.ts";
export * from "./study.ts";
export * from "./cheatsheets.ts";
export * from "./graph.ts";
export * from "./handwriting.ts";
export * from "./sketch.ts";
export * from "./notes.ts";
export * from "./reading-queue.ts";
export { notesLibrary } from "../store/notes.ts";
export { NotesImportError } from "../agent/subagents/extraction.ts";
export * from "./commit-positions.ts";
export * from "./jobs.ts";
export * from "./stores.ts";
export { readRenderSettings, writeRenderSettings } from "../store/render-settings.ts";
// The settings record + prompt overrides (settings-storage wave, 2026-09-19).
// The *Record aliases keep the app/api/settings routes explicit about which
// seam they touch (the raw record, not the chat-section convenience view).
export {
	readSettings as readSettingsRecord,
	writeSettings as writeSettingsRecord,
	settingsStore,
	settingsRecovery,
	dismissSettingsRecovery,
	type SettingsRecovery,
} from "../store/settings.ts";
export { promptOverrides } from "../store/prompt-overrides.ts";
export { isValidSegmentPath } from "../core/prompt-segments.ts";
// The canonical segment discovery/resolution lives in the agent layer
// (composition is an agent concern); the barrel re-exports it for the
// routes — server→agent is the lawful direction (chat-handler precedent).
export { effectivePromptSegments, allSegmentPaths, readPromptOverride } from "../agent/prompt-segments.ts";

// The auth/keys composition (auth-keys wave, 2026-09-19): the curated
// key catalog + the env-reflecting store behind GET/PUT/DELETE /api/keys.
// Importing this module runs the idempotent boot fill-gap — every consumer
// keeps its plain process.env reads (that seam is the point).
export * from "./keys.ts";
export * from "./search.ts";
export * from "./dictation.ts";
export { authStore } from "../store/auth.ts";
export * from "./settings-body.ts";
export * from "./turn-liveness.ts";
export * from "./turn-runs.ts";
export * from "./dismissal-park.ts";
export * from "./compaction.ts";
export { runPiTurn, piTurnResponse, type PiTurnHandle, type PiTurnSpec } from "./pi/ui-stream.ts";
export * from "./observability.ts";
export * from "./model-catalog.ts";
export { sessionCost } from "./pricing.ts";
// The daily briefing (calendar + to-do + retention → what to study first).
export * from "./briefing.ts";
// Course groups: one per class, with its notes and sessions.
export * from "./courses.ts";
export * from "./class-page.ts";
export * from "./course-calendar.ts";
export {
	GOOGLE_CALLBACK_PATH,
	resolvePublicOrigin,
	googleCalendarStatus,
	startGoogleSignIn,
	completeGoogleSignIn,
	cancelGoogleSignIn,
	disconnectGoogle,
	type GoogleCalendarStatus,
} from "./integrations/google-calendar.ts";
export { TASK_PROVIDERS } from "./integrations/todoist.ts";
// Reminder alerts on the Socrates calendar (phone + laptop).
export * from "./reminders.ts";
