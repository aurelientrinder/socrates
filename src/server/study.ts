/**
 * STUDY MODE, server orchestration (core/study.ts has the pure shapes and
 * spoiler-free views; examiner.ts has the 3-pass authoring + rubric grading
 * agents).
 *
 * Lifecycle of a study session:
 *   1. startStudySession() creates a kind:"study" chat, appends a
 *      "study-problem" marker for Problem 1, and runs author → blind solve →
 *      audit in the background.
 *   2. While a problem is "active", the learner can type answers and attach
 *      reMarkable sketches per part (autosaved via saveStudyAnswers) AND chat
 *      freely with the Study AI tutor (no answers given until Solve).
 *   3. solveStudyProblem() transcribes any reMarkable sketches, runs the exact
 *      Mock Exam per-problem grader (gradeOne), reveals the marked breakdown
 *      and model solution on the card, and triggers an AI follow-up turn in
 *      chat asking to discuss or move on.
 *   4. requestNextStudyProblem() (triggered by the "Next problem" button or
 *      the Study agent's `next_problem` tool) spawns Problem N+1 inline.
 */

import { auditExam, authorExam, solveBlind, type ExaminerRun } from "../agent/subagents/examiner.ts";
import { notesToolFor } from "../agent/tools/notes.ts";
import {
	applyAudit,
	sanitizeAnswers,
	type ExamProblem,
	type PartGrade,
} from "../core/exam.ts";
import {
	newStudyProblemMessage,
	newStudySolvedMessage,
	type LhMarkerMessage,
} from "../core/native-messages.ts";
import {
	renumberProblem,
	studyView,
	type StudyProblemRecord,
	type StudyState,
	type StudyView,
} from "../core/study.ts";
import { notesLibrary } from "../store/notes.ts";
import {
	ExamError,
	examMaterial,
	examTopics,
	examinerRun,
	gradeOne,
	mergePreservingSketchData,
	prepareAnswersForGrading,
	stripSketchData,
} from "./exams.ts";
import { stores } from "./stores.ts";

interface LhStudyGlobal {
	__lhStudyRuns?: Map<string, AbortController>;
	__lhStudyFollowUp?: (chatId: string, marker: LhMarkerMessage) => Promise<void>;
}

function studyRuns(): Map<string, AbortController> {
	const g = globalThis as typeof globalThis & LhStudyGlobal;
	return (g.__lhStudyRuns ??= new Map());
}

/** Registered by chat-handler.ts so post-Solve AI follow-ups run through the
 *  exact same turn pipeline without circular imports. */
export function setStudyFollowUpRunner(fn: (chatId: string, marker: LhMarkerMessage) => Promise<void>): void {
	(globalThis as typeof globalThis & LhStudyGlobal).__lhStudyFollowUp = fn;
}

function runKey(chatId: string, problemId: string): string {
	return `${chatId}:${problemId}`;
}

export function abortStudyRuns(chatId: string): void {
	const runs = studyRuns();
	for (const [key, ctrl] of runs.entries()) {
		if (key.startsWith(`${chatId}:`)) {
			ctrl.abort();
			runs.delete(key);
		}
	}
}

function updateStudy(chatId: string, fn: (study: StudyState) => StudyState): StudyState | null {
	const record = stores.chatStore.getChat(chatId);
	if (!record?.study) return null;
	const next = fn(record.study);
	stores.chatStore.saveStudy?.(chatId, next);
	return next;
}

function updateProblem(chatId: string, problemId: string, fn: (p: StudyProblemRecord) => StudyProblemRecord): StudyState | null {
	return updateStudy(chatId, (s) => ({
		...s,
		problems: s.problems.map((p) => (p.id === problemId ? fn(p) : p)),
	}));
}

// ─── start & next ───────────────────────────────────────────────────────────

export function startStudySession(input: { scope?: unknown; noteIds?: unknown }): { id: string } {
	const scope = typeof input.scope === "string" ? input.scope.trim().slice(0, 2000) : "";
	const noteIds = Array.isArray(input.noteIds)
		? [...new Set(input.noteIds.filter((id): id is string => typeof id === "string" && notesLibrary.get(id) !== null))].slice(0, 5)
		: [];
	if (!scope && noteIds.length === 0) {
		throw new ExamError("Say what you want to study, or pick notes to write problems from.", 400);
	}
	// Refuse upfront if no model/key is configured.
	examinerRun(new AbortController().signal);

	const title = scope ? `Study: ${scope.split("\n")[0]!.slice(0, 60)}` : "Study session";
	const chat = stores.chatStore.createChat(title, "study");
	const strong = stores.settingsStore.readSettings()?.models?.strong;
	if (strong?.model) {
		stores.chatStore.saveSettings(chat.id, {
			model: { provider: strong.model.provider, id: strong.model.id },
			thinkingLevel: strong.thinkingLevel,
		});
	}

	const now = new Date().toISOString();
	const firstProblem: StudyProblemRecord = {
		id: "1",
		status: "generating",
		phase: "Reading your notes",
		answers: {},
		grades: {},
		createdAt: now,
	};
	const study: StudyState = {
		scope: { text: scope, noteIds },
		topics: [],
		problems: [firstProblem],
	};
	stores.chatStore.saveMessages(chat.id, [newStudyProblemMessage("1")]);
	stores.chatStore.saveStudy?.(chat.id, study);
	void generateStudyProblem(chat.id, "1");
	return { id: chat.id };
}

export function requestNextStudyProblem(chatId: string): { problemId: string; view: StudyView } {
	const record = stores.chatStore.getChat(chatId);
	if (!record || record.kind !== "study" || !record.study) {
		throw new ExamError("Study session not found.", 404);
	}
	const blocking = record.study.problems.find((p) => p.status === "generating" || p.status === "active" || p.status === "grading");
	if (blocking) {
		throw new ExamError(`Problem ${blocking.id} is still ${blocking.status}. Solve it before moving on.`, 409);
	}
	// Refuse upfront if no model/key is configured.
	examinerRun(new AbortController().signal);

	const nextId = String(record.study.problems.length + 1);
	const nextEntry: StudyProblemRecord = {
		id: nextId,
		status: "generating",
		phase: "Reading your notes",
		answers: {},
		grades: {},
		createdAt: new Date().toISOString(),
	};
	stores.chatStore.saveMessages(chatId, [...record.messages, newStudyProblemMessage(nextId)]);
	stores.chatStore.saveStudy?.(chatId, {
		...record.study,
		problems: [...record.study.problems, nextEntry],
	});
	void generateStudyProblem(chatId, nextId);
	return { problemId: nextId, view: getStudyView(chatId)! };
}

// ─── background generation ──────────────────────────────────────────────────

async function generateStudyProblem(chatId: string, problemId: string): Promise<void> {
	const key = runKey(chatId, problemId);
	if (studyRuns().has(key)) return;
	const controller = new AbortController();
	studyRuns().set(key, controller);
	const phase = (text: string) => updateProblem(chatId, problemId, (p) => ({ ...p, phase: text }));
	try {
		const record = stores.chatStore.getChat(chatId);
		if (!record?.study) return;
		const run = examinerRun(controller.signal);
		const topics = record.study.topics.length > 0 ? record.study.topics : examTopics(record.study.scope.text, record.study.scope.noteIds);
		const material = examMaterial(record.study.scope.noteIds);
		const priorTitles = record.study.problems
			.filter((p) => p.id !== problemId && p.problem)
			.map((p) => `- Problem ${p.id}: ${p.problem!.title}`)
			.join("\n");
		const scopeWithHistory = priorTitles
			? `${record.study.scope.text}\n\nPrevious problems already covered in this session (write a fresh, distinct problem on a different angle or subtopic):\n${priorTitles}`
			: record.study.scope.text;

		phase("Writing the problem and its solution");
		const draft = await authorExam(run, {
			scope: scopeWithHistory,
			material,
			topics,
			minutes: 20,
			problems: 1,
			...(notesLibrary.list().length > 0 ? { notesTool: notesToolFor(notesLibrary) } : {}),
		});
		phase("Solving it independently");
		const blind = await solveBlind(run, draft.problems);
		phase("Checking every answer against the independent solution");
		const audit = await auditExam(run, draft.problems, blind);
		const audited = applyAudit(draft.problems, audit.verdicts, audit.badFigures);
		if (audited.problems.length === 0) {
			throw new Error("The problem did not pass the independent answer check. Press Retry to generate a fresh one.");
		}
		const verified: ExamProblem = renumberProblem(audited.problems[0]!, problemId);
		updateStudy(chatId, (s) => ({
			...s,
			topics,
			problems: s.problems.map((p) =>
				p.id === problemId
					? {
							...p,
							status: "active",
							problem: verified,
							phase: undefined,
							error: undefined,
							failedDuring: undefined,
						}
					: p,
			),
		}));
	} catch (err) {
		if (controller.signal.aborted && !stores.chatStore.getChat(chatId)) return;
		const message = err instanceof Error ? err.message : String(err);
		console.info(`[study ${chatId} #${problemId}] generation failed: ${message}`);
		updateProblem(chatId, problemId, (p) => ({
			...p,
			status: "failed",
			failedDuring: "generating",
			phase: undefined,
			error: message,
		}));
	} finally {
		studyRuns().delete(key);
	}
}

// ─── view, autosave, solve & retry ──────────────────────────────────────────

export function getStudyView(chatId: string): StudyView | null {
	const record = stores.chatStore.getChat(chatId);
	if (!record?.study) return null;
	let mutated = false;
	const problems = record.study.problems.map((p): StudyProblemRecord => {
		if ((p.status === "generating" || p.status === "grading") && !studyRuns().has(runKey(chatId, p.id))) {
			mutated = true;
			const during = p.status;
			return {
				...p,
				status: "failed",
				failedDuring: during,
				phase: undefined,
				error: during === "grading" ? "Grading was interrupted. Your answers are saved." : "Writing the problem was interrupted.",
			};
		}
		return p;
	});
	if (mutated) {
		const nextStudy: StudyState = { ...record.study, problems };
		stores.chatStore.saveStudy?.(chatId, nextStudy);
		return studyView({ ...record, study: nextStudy });
	}
	return studyView(record);
}

export function saveStudyAnswers(chatId: string, problemId: string, patch: unknown): { savedAt: string } {
	const record = stores.chatStore.getChat(chatId);
	if (!record?.study) throw new ExamError("Study session not found.", 404);
	const entry = record.study.problems.find((p) => p.id === problemId);
	if (!entry || !entry.problem) throw new ExamError("Problem not found.", 404);
	if (entry.status !== "active") throw new ExamError("This problem is no longer open for editing.", 409);
	const savedAt = new Date().toISOString();
	const sanitized = sanitizeAnswers([entry.problem], patch, savedAt);
	const merged = mergePreservingSketchData(entry.answers, sanitized);
	updateProblem(chatId, problemId, (p) => ({ ...p, answers: merged }));
	return { savedAt };
}

export function solveStudyProblem(chatId: string, problemId: string, answersPatch?: unknown): StudyView {
	const record = stores.chatStore.getChat(chatId);
	if (!record?.study) throw new ExamError("Study session not found.", 404);
	const entry = record.study.problems.find((p) => p.id === problemId);
	if (!entry || !entry.problem) throw new ExamError("Problem not found.", 404);
	if (entry.status === "grading" || entry.status === "graded") return getStudyView(chatId)!;
	if (entry.status !== "active") throw new ExamError("This problem cannot be solved right now.", 409);

	const savedAt = new Date().toISOString();
	const merged = answersPatch
		? mergePreservingSketchData(entry.answers, sanitizeAnswers([entry.problem], answersPatch, savedAt))
		: entry.answers;
	updateProblem(chatId, problemId, (p) => ({
		...p,
		answers: merged,
		status: "grading",
		phase: "Grading your answer",
		error: undefined,
		failedDuring: undefined,
	}));
	void gradeStudyProblem(chatId, problemId);
	return getStudyView(chatId)!;
}

async function gradeStudyProblem(chatId: string, problemId: string): Promise<void> {
	const key = runKey(chatId, problemId);
	if (studyRuns().has(key)) return;
	const controller = new AbortController();
	studyRuns().set(key, controller);
	try {
		const record = stores.chatStore.getChat(chatId);
		const entry = record?.study?.problems.find((p) => p.id === problemId);
		if (!record?.study || !entry?.problem) return;

		const hasSketches = Object.values(entry.answers).some((a) => a.sketch?.data && !a.sketchText?.trim());
		let preparedAnswers = entry.answers;
		if (hasSketches) {
			updateProblem(chatId, problemId, (p) => ({ ...p, phase: "Reading your handwritten pages" }));
			preparedAnswers = await prepareAnswersForGrading(entry.answers, controller.signal);
			updateProblem(chatId, problemId, (p) => ({ ...p, answers: preparedAnswers }));
		}

		updateProblem(chatId, problemId, (p) => ({ ...p, phase: "Grading your answer" }));
		let run: ExaminerRun | undefined;
		const getRun = () => (run ??= examinerRun(controller.signal));
		const grades: Record<string, PartGrade> = await gradeOne(getRun, entry.problem, preparedAnswers);
		const solvedAt = new Date().toISOString();
		updateProblem(chatId, problemId, (p) => ({
			...p,
			answers: stripSketchData(preparedAnswers),
			grades,
			status: "graded",
			solvedAt,
			phase: undefined,
			error: undefined,
			failedDuring: undefined,
		}));

		// Trigger the Study AI tutor's follow-up reaction in chat.
		const followUp = (globalThis as typeof globalThis & LhStudyGlobal).__lhStudyFollowUp;
		if (followUp) {
			const earned = entry.problem.parts.reduce((a, pt) => a + (grades[pt.id]?.earned ?? 0), 0);
			const total = entry.problem.parts.reduce((a, pt) => a + pt.points, 0);
			const partLines = entry.problem.parts.map((pt) => {
				const g = grades[pt.id];
				return `- Part (${pt.id.replace(/^\d+/, "")}): ${g?.earned ?? 0}/${pt.points} — ${g?.feedback ?? ""}`;
			});
			const summary = [
				`The learner just pressed Solve on Problem ${problemId} ("${entry.problem.title}").`,
				`Score: ${earned}/${total}.`,
				...partLines,
				"Briefly react to their work, highlight any key gap or offer to clarify anything about the solution shown on the card, and ask if they are ready to move on to the next problem.",
			].join("\n");
			void followUp(chatId, newStudySolvedMessage(problemId, summary)).catch((err) => {
				console.info(`[study ${chatId} #${problemId}] follow-up turn failed: ${err instanceof Error ? err.message : String(err)}`);
			});
		}
	} catch (err) {
		if (controller.signal.aborted && !stores.chatStore.getChat(chatId)) return;
		const message = err instanceof Error ? err.message : String(err);
		console.info(`[study ${chatId} #${problemId}] grading failed: ${message}`);
		updateProblem(chatId, problemId, (p) => ({
			...p,
			status: "failed",
			failedDuring: "grading",
			phase: undefined,
			error: `${message} Your answers are saved.`,
		}));
	} finally {
		studyRuns().delete(key);
	}
}

export function retryStudyProblem(chatId: string, problemId: string): StudyView {
	const record = stores.chatStore.getChat(chatId);
	if (!record?.study) throw new ExamError("Study session not found.", 404);
	const entry = record.study.problems.find((p) => p.id === problemId);
	if (!entry) throw new ExamError("Problem not found.", 404);
	if (entry.status !== "failed") throw new ExamError("Nothing to retry.", 409);

	examinerRun(new AbortController().signal);
	if (entry.failedDuring === "grading" && entry.problem) {
		updateProblem(chatId, problemId, (p) => ({
			...p,
			status: "grading",
			phase: "Grading your answer",
			error: undefined,
		}));
		void gradeStudyProblem(chatId, problemId);
	} else {
		updateProblem(chatId, problemId, (p) => ({
			...p,
			status: "generating",
			phase: "Reading your notes",
			error: undefined,
			problem: undefined,
		}));
		void generateStudyProblem(chatId, problemId);
	}
	return getStudyView(chatId)!;
}
