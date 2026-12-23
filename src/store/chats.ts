/**
 * ChatStore — the fs JSON adapter (one file per chat in data/chats/).
 *
 * Implements core/ports.ts ChatStore; the record shapes live in
 * core/contracts.ts (ChatRecord/ChatSummary). Idioms: sync fs, tiny
 * records, id-guarded filenames, JSON with tab indentation. Wired in the
 * composition root (src/server/stores.ts); nothing else constructs it.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { PATHS } from "../../config.ts";
import { emit } from "../core/events.ts";
import type { ChatStore } from "../core/ports.ts";
import type { ChatAside, ChatRecord, ChatSettings, ChatSummary, ExtractionRunUsage, PlanTree, TurnUsage } from "../core/contracts.ts";
import { CURRENT_CHAT_VERSION } from "../core/contracts.ts";
import type { LhMessage } from "../core/native-messages.ts";
import { activeProblemOf, danglingQuestionOf } from "../core/native-messages.ts";
import { phaseAt3Lh } from "../core/phases.ts";
import { writeFileAtomic } from "./fs-atomic.ts";

function chatFile(id: string): string {
	if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`Invalid chat id: ${id}`);
	return path.join(PATHS.chats, `${id}.json`);
}

/** THE SILENCE LAW (push S6, 2026-10-02): chats-changed announces ONLY
 *  list-SHAPE mutations — createChat, renameChat, deleteChat (below,
 *  each emits post-write). The content writers (saveMessages,
 *  appendTurnUsage, appendExtractionUsage, saveSettings, saveTree) are
 *  DELIBERATELY SILENT: saveMessages fires per turn-persist and would
 *  spam the bus, and every list-visible change it causes (title, order,
 *  phase, busy, pendingQuestion) is already announced by turn-started /
 *  turn-settled, which the sidebar refetches on. Silence here is law,
 *  not oversight. */
function createChat(title: string, kind?: "practice" | "review" | "study"): ChatRecord {
	const now = new Date().toISOString();
	const record: ChatRecord = {
		id: `chat_${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 8)}`,
		title: title.trim() || "Untitled session",
		createdAt: now,
		updatedAt: now,
		messages: [],
		// Practice, review, and study sessions carry the marker; teach stays ABSENT (absence
		// reads as teach — pre-practice records never migrate).
		...(kind === "practice" || kind === "review" || kind === "study" ? { kind } : {}),
	};
	fs.mkdirSync(PATHS.chats, { recursive: true });
	writeChat(record);
	emit("chats-changed", {});
	return { ...record, version: CURRENT_CHAT_VERSION }; // the in-memory twin of what landed on disk
}

/** THE WRITE CHOKE POINT (schema-versioning wave, owner 2026-10-10): every
 *  record persist goes through here and carries the CURRENT version stamp —
 *  lazy migration means existing files only get stamped on their next write.
 *  A future-version guard lives on the read side (getChat). */
function writeChat(record: ChatRecord): void {
	writeFileAtomic(chatFile(record.id), JSON.stringify({ ...record, version: CURRENT_CHAT_VERSION }, null, "\t"));
}

function getChat(id: string): ChatRecord | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(chatFile(id), "utf-8"));
	} catch {
		return null;
	}
	// Honest refusal (owner ruling 2026-10-10): a record stamped NEWER than
	// this build (the downgrade scenario) reads as absent, never misparsed —
	// the next read-modify-write must not rewrite what it doesn't understand.
	const v = (parsed as { version?: unknown }).version;
	if (typeof v === "number" && v > CURRENT_CHAT_VERSION) {
		console.error(`[chat ${id}] record stamped with schema version ${v} > ${CURRENT_CHAT_VERSION} — this app build is older; refusing to read it`);
		return null;
	}
	return parsed as ChatRecord;
}

/** Summaries by chat id, valid while the chat file keeps its size and
 *  mtime: the sidebar lists on every turn, and re-parsing every transcript
 *  each time is what made the list slow as sessions piled up. */
const summaryCache = new Map<string, { mtimeMs: number; size: number; summary: ChatSummary }>();

/** The same cache, kept on disk between launches (2026-11-01): the first
 *  list after a launch used to parse every transcript (about half a second
 *  with a few hundred long sessions, on the first screen the learner sees).
 *  Entries are still checked against each file's size and mtime, so a
 *  stale or hand-edited index only costs a re-parse. Bump SUMMARY_FORMAT
 *  when summarize() starts deriving something new. Not backed up or
 *  exported: it is rebuilt from the chats whenever it is missing. */
const SUMMARY_FORMAT = 1;
let summaryIndexLoaded = false;

function summaryIndexFile(): string {
	return path.join(PATHS.data, "cache", "chat-summaries.json");
}

function loadSummaryIndex(): void {
	if (summaryIndexLoaded) return;
	summaryIndexLoaded = true;
	try {
		const raw = JSON.parse(fs.readFileSync(summaryIndexFile(), "utf-8")) as {
			format?: unknown;
			chatVersion?: unknown;
			entries?: Record<string, { mtimeMs: number; size: number; summary: ChatSummary }>;
		};
		if (raw.format !== SUMMARY_FORMAT || raw.chatVersion !== CURRENT_CHAT_VERSION || !raw.entries) return;
		for (const [id, entry] of Object.entries(raw.entries)) {
			if (entry && typeof entry.mtimeMs === "number" && typeof entry.size === "number" && entry.summary?.id === id) {
				if (!summaryCache.has(id)) summaryCache.set(id, entry);
			}
		}
	} catch {
		// no index yet (first launch) or unreadable: rebuilt below
	}
}

function saveSummaryIndex(): void {
	try {
		fs.mkdirSync(path.dirname(summaryIndexFile()), { recursive: true });
		writeFileAtomic(
			summaryIndexFile(),
			JSON.stringify({ format: SUMMARY_FORMAT, chatVersion: CURRENT_CHAT_VERSION, entries: Object.fromEntries(summaryCache) }),
		);
	} catch (err) {
		console.error("[chats] could not save the summary index:", err);
	}
}

function summarize(id: string): ChatSummary | null {
	const record = getChat(id);
	if (!record) return null;
	const { messages, tree, turns, extractions, asides: _asides, ...summary } = record;
	// Per-record isolation (Wave B): a record whose messages fail the
	// projection (e.g. pre-Wave-B UIMessage-format scratch — the
	// zero-back-compat wipe makes these "corrupt") must not blank the
	// whole sidebar — same isolation getChat's per-file catch gives.
	try {
		return {
			// turns and extractions stay out of the list payload (list =
			// summaries; usage aggregates ride the full record, the picker
			// never needs them).
			...summary,
			// Normalized kind: absent record field reads as teach.
			kind: summary.kind ?? "teach",
			messageCount: messages.length,
			// Record-derived status for the session picker: phase from the
			// transcript's explicit events (probe_done concluded / verdict
			// accepted — docs/probe-teach-split.md §4), pending question
			// from the native dangling-call scan. Wave D: both folds read
			// the NATIVE record (core/phases.ts phaseAt3Lh +
			// native-messages.ts danglingQuestionOf). Liveness (busy) is
			// NOT record-derived — the API route merges it (ChatListItem).
			phase: phaseAt3Lh(messages),
			pendingQuestion: danglingQuestionOf(messages) !== null,
		} as ChatSummary; // as before: the list payload never carried pendingProblem
	} catch (err) {
		console.error(`[chat ${summary.id}] summary projection failed:`, err);
		return null;
	}
}

function listChats(): ChatSummary[] {
	try {
		fs.mkdirSync(PATHS.chats, { recursive: true });
		loadSummaryIndex();
		let changed = false;
		const seen = new Set<string>();
		const out: ChatSummary[] = [];
		for (const f of fs.readdirSync(PATHS.chats)) {
			if (!f.endsWith(".json")) continue;
			const id = f.slice(0, -5);
			let st: fs.Stats;
			try {
				st = fs.statSync(path.join(PATHS.chats, f));
			} catch {
				continue;
			}
			seen.add(id);
			const cached = summaryCache.get(id);
			if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
				out.push({ ...cached.summary });
				continue;
			}
			const summary = summarize(id);
			changed = true;
			if (summary) {
				summaryCache.set(id, { mtimeMs: st.mtimeMs, size: st.size, summary });
				out.push({ ...summary });
			} else summaryCache.delete(id);
		}
		for (const id of summaryCache.keys()) {
			if (!seen.has(id)) {
				summaryCache.delete(id);
				changed = true;
			}
		}
		if (changed) saveSummaryIndex();
		return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
	} catch {
		return [];
	}
}

/** Persist the full native message list (the record IS the agent state —
 *  Wave B: replay is state.messages = record.messages). SILENT by the
 *  events law — see the SILENCE LAW comment at createChat. */
function saveMessages(id: string, messages: LhMessage[]): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.messages = messages;
	record.updatedAt = new Date().toISOString();
	writeChat(record);
}

/** Append one usage entry to the record's turn log — idempotent per
 * turn id: each REQUEST carries its own id, so a replay of the same turn's
 * persist appends once, while continuation turns (which share a response
 *  message id) each keep their usage. */
function appendTurnUsage(id: string, entry: TurnUsage): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.turns = record.turns?.some((t) => t.id === entry.id)
		? record.turns
		: [...(record.turns ?? []), entry];
	writeChat(record);
}

function saveTurn(id: string, messages: LhMessage[], turnUsage?: TurnUsage): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.messages = messages;
	record.updatedAt = new Date().toISOString();
	if (turnUsage && !record.turns?.some((t) => t.id === turnUsage.id)) {
		record.turns = [...(record.turns ?? []), turnUsage];
	}
	writeChat(record);
}

/** Append one side exchange to the record's asides log (idempotent per id). */
function appendAside(id: string, aside: ChatAside): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (record.asides?.some((a) => a.id === aside.id)) return;
	record.asides = [...(record.asides ?? []), aside];
	writeChat(record);
}

/** Append one extraction-run usage entry to the record's extractions
 * log — idempotent per startedAt: a retry that reaches the append twice
 * (abort replays) does not double-count spend. */
function appendExtractionUsage(id: string, entry: ExtractionRunUsage): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.extractions = record.extractions?.some((r) => r.startedAt === entry.startedAt)
		? record.extractions
		: [...(record.extractions ?? []), entry];
	writeChat(record);
}

/** Persist the per-chat model/thinking settings — replace-whole (the
 * picker sends the complete object; absent = config defaults). */
function saveSettings(id: string, settings: ChatSettings): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	// Like saveTree: a settings tweak is not conversation activity, so it
	// deliberately does NOT bump updatedAt (sidebar order must not churn).
	record.settings = settings;
	writeChat(record);
}

/** Rename a session (the header's click-to-edit title, 2026-09-17). Like
 * saveSettings, a rename is NOT conversation activity: updatedAt stays put
 * so sidebar order never churns. Same fallback as createChat — the empty
 * string becomes "Untitled session" (the API gate rejects it first; this
 * is the honest floor for any other caller). */
function renameChat(id: string, title: string): ChatRecord {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.title = title.trim() || "Untitled session";
	writeChat(record);
	emit("chats-changed", {});
	return record;
}

/** Delete the session record file entirely (session-deletion wave 6,
 *  owner 2026-09-22). False when the id is unknown — the route turns that
 *  into a 404. The record's graph traces and jobs are the route's
 *  choreography (core/graph-deletion.ts), not the store's. */
function deleteChat(id: string): boolean {
	try {
		fs.unlinkSync(chatFile(id));
		emit("chats-changed", {}); // only a real removal — the present-entry law
		return true;
	} catch {
		return false; // never existed, already deleted, or unreadable — same answer
	}
}

/** Replace the record's asides log (rewind pruning). */
function saveAsides(id: string, asides: ChatAside[]): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (asides.length === 0) delete record.asides;
	else record.asides = asides;
	writeChat(record);
}

/** Persist the session plan tree (or clear when undefined during rewind). */
function saveTree(id: string, tree: PlanTree | undefined): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	if (tree === undefined) delete record.tree;
	else record.tree = tree;
	// Deliberately does NOT bump updatedAt: tree mutations piggyback on the
	// turn's saveMessages, and sidebar ordering shouldn't churn on tree edits.
	writeChat(record);
}

/** Persist Study mode state (problems, draft answers, grades) on a study chat. */
function saveStudy(id: string, study: import("../core/study.ts").StudyState): void {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	record.study = study;
	record.updatedAt = new Date().toISOString();
	writeChat(record);
}

/** Persist a per-section personal margin note (trimmed empty deletes the key). */
function saveSectionNote(id: string, nodeId: string, note: string): Record<string, string> {
	const record = getChat(id);
	if (!record) throw new Error(`Chat not found: ${id}`);
	const next: Record<string, string> = { ...(record.sectionNotes ?? {}) };
	const trimmed = note.trim();
	if (trimmed === "") {
		delete next[nodeId];
	} else {
		next[nodeId] = trimmed;
	}
	if (Object.keys(next).length === 0) delete record.sectionNotes;
	else record.sectionNotes = next;
	// Like saveSettings / saveTree: editing a personal note does not bump updatedAt.
	writeChat(record);
	return next;
}

export const chatStore: ChatStore = {
	createChat,
	getChat,
	listChats,
	saveMessages,
	saveTurn,
	saveTree,
	saveStudy,
	saveSettings,
	saveSectionNote,
	renameChat,
	deleteChat,
	appendTurnUsage,
	appendAside,
	saveAsides,
	appendExtractionUsage,
};
