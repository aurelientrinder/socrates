/**
 * STUDY MODE: untimed, exam-style multi-part problems with diagrams inside a
 * chat workspace. Each problem is authored and verified by the same 3-pass
 * examiner pipeline as Mock Exams (author + draw_figure + blind solve + audit),
 * rendered inline in the chat stream with per-part inputs and reMarkable
 * handwriting capture, and graded by the exact per-problem rubric + code
 * grader when the learner presses "Solve".
 *
 * Pure and browser-safe: the server generates, stores, and grades; this module
 * defines the record/view shapes, spoiler-stripping projection, renumbering,
 * tutor context formatting, and retention/calibration folds.
 */

import type { CalibrationAnswer } from "./calibration.ts";
import {
	answerText,
	OPTION_LETTERS,
	PART_RIGHT_SHARE,
	partGrade,
	type ExamAnswer,
	type ExamPartView,
	type ExamProblem,
	type ExamProblemView,
	type ExamScope,
	type ExamTopic,
	type PartGrade,
} from "./exam.ts";
import { parseTopicKey, type RecallEvent } from "./retention.ts";

export type StudyProblemStatus = "generating" | "active" | "grading" | "graded" | "failed";

export interface StudyProblemRecord {
	/** Sequential problem number in this study session: "1", "2", ... */
	id: string;
	status: StudyProblemStatus;
	/** Short progress line while generating or grading. */
	phase?: string;
	error?: string;
	failedDuring?: "generating" | "grading";
	/** The verified problem (contains hidden solutions/rubrics until graded). */
	problem?: ExamProblem;
	answers: Record<string, ExamAnswer>;
	grades: Record<string, PartGrade>;
	createdAt: string;
	solvedAt?: string;
}

export interface StudyState {
	scope: ExamScope;
	topics: ExamTopic[];
	problems: StudyProblemRecord[];
}

export interface StudyProblemView {
	id: string;
	status: StudyProblemStatus;
	phase?: string;
	error?: string;
	failedDuring?: "generating" | "grading";
	problem?: ExamProblemView;
	answers: Record<string, ExamAnswer>;
	grades: Record<string, PartGrade>;
	createdAt: string;
	solvedAt?: string;
}

export interface StudyView {
	chatId: string;
	title: string;
	scope: ExamScope;
	problems: StudyProblemView[];
}

/** Renumber a single-problem draft (normally "1", "1a", "1b") to the target
 *  problem number in a study session (e.g. "3", "3a", "3b"). */
export function renumberProblem(problem: ExamProblem, problemId: string): ExamProblem {
	return {
		...problem,
		id: problemId,
		parts: problem.parts.map((part, idx) => {
			const suffix = part.id.replace(/^\d+/, "") || String.fromCharCode(97 + idx);
			return { ...part, id: `${problemId}${suffix}` };
		}),
	};
}

/** Strip full base64 sketch data from client polling payloads (thumb suffices for UI preview). */
function viewAnswers(answers: Record<string, ExamAnswer>): Record<string, ExamAnswer> {
	const out: Record<string, ExamAnswer> = {};
	for (const [partId, a] of Object.entries(answers)) {
		if (a.sketch?.data) {
			out[partId] = {
				...a,
				sketch: { mimeType: a.sketch.mimeType, thumb: a.sketch.thumb },
			};
		} else {
			out[partId] = a;
		}
	}
	return out;
}

/** Project one study problem for the browser: solutions, final answers,
 *  correct options, rubrics, and grades stay hidden until status === "graded". */
export function studyProblemView(entry: StudyProblemRecord): StudyProblemView {
	const graded = entry.status === "graded";
	const p = entry.problem;
	const problem: ExamProblemView | undefined = p
		? {
				id: p.id,
				title: p.title,
				scenario: p.scenario,
				...(p.figure ? { figure: p.figure } : {}),
				sources: p.sources,
				parts: p.parts.map((part): ExamPartView => ({
					id: part.id,
					prompt: part.prompt,
					points: part.points,
					kind: part.kind,
					...(part.options ? { options: part.options } : {}),
					...(part.figure ? { figure: part.figure } : {}),
					...(part.numeric?.unit ? { unit: part.numeric.unit } : {}),
					...(graded
						? {
								solution: part.solution,
								finalAnswer: part.finalAnswer,
								...(part.correctOption !== undefined ? { correctOption: part.correctOption } : {}),
								rubric: part.rubric,
								topicKeys: part.topicKeys,
							}
						: {}),
				})),
			}
		: undefined;
	return {
		id: entry.id,
		status: entry.status,
		...(entry.phase ? { phase: entry.phase } : {}),
		...(entry.error ? { error: entry.error } : {}),
		...(entry.failedDuring ? { failedDuring: entry.failedDuring } : {}),
		...(problem ? { problem } : {}),
		answers: viewAnswers(entry.answers),
		grades: graded ? entry.grades : {},
		createdAt: entry.createdAt,
		...(entry.solvedAt ? { solvedAt: entry.solvedAt } : {}),
	};
}

/** Project the full StudyView for a chat record (null if not a study session). */
export function studyView(record: { id: string; title: string; study?: StudyState }): StudyView | null {
	if (!record.study) return null;
	return {
		chatId: record.id,
		title: record.title,
		scope: record.study.scope,
		problems: record.study.problems.map(studyProblemView),
	};
}

/** The currently active (unsolved) problem in a study session, if any. */
export function activeStudyProblem(study: StudyState | undefined): StudyProblemRecord | null {
	if (!study) return null;
	for (let i = study.problems.length - 1; i >= 0; i--) {
		const p = study.problems[i]!;
		if (p.status === "active") return p;
	}
	return null;
}

/** The most recent problem in a study session, regardless of status. */
export function latestStudyProblem(study: StudyState | undefined): StudyProblemRecord | null {
	if (!study || study.problems.length === 0) return null;
	return study.problems[study.problems.length - 1]!;
}

/** Format the current study problem (active or recently graded) and the
 *  learner's draft/submitted answers as a structured block for the Study AI
 *  tutor's context. */
export function formatStudyProblemForTutor(entry: StudyProblemRecord): string {
	const p = entry.problem;
	if (!p) return "";
	const graded = entry.status === "graded";
	const lines: string[] = [
		`<study-problem id="${entry.id}" status="${entry.status}">`,
		`Title: Problem ${p.id}. ${p.title}`,
		`Scenario:\n${p.scenario}`,
	];
	if (p.figure) lines.push(`(Problem ${p.id} includes a diagram/figure shown to the learner.)`);
	for (const part of p.parts) {
		const a = entry.answers[part.id];
		const letter = part.id.replace(/^\d+/, "");
		lines.push(`\nPart (${letter}) [id=${part.id}, ${part.points} pts, ${part.kind}]: ${part.prompt}`);
		if (part.options) {
			lines.push(part.options.map((o, i) => `  ${OPTION_LETTERS[i]}. ${o}`).join("\n"));
		}
		if (part.figure) lines.push(`(Part ${part.id} includes a diagram/figure shown to the learner.)`);
		const draft =
			part.kind === "choice"
				? a?.choice !== undefined
					? `Picked ${OPTION_LETTERS[a.choice]} (${part.options?.[a.choice] ?? ""})`
					: "(blank)"
				: answerText(a) || (a?.sketch ? "(handwritten reMarkable page attached)" : "(blank)");
		lines.push(`Learner's ${graded ? "submitted answer" : "current draft"}:\n${draft}`);
		if (graded) {
			const g = entry.grades[part.id];
			if (g) {
				lines.push(`Grade: ${g.earned}/${g.points}. Feedback: ${g.feedback}`);
			}
			lines.push(`Reference solution: ${part.solution}\nFinal answer: ${part.finalAnswer}`);
		} else {
			lines.push(
				`<hidden-reference-do-not-reveal>\nSolution: ${part.solution}\nFinal answer: ${part.finalAnswer}\n</hidden-reference-do-not-reveal>`,
			);
		}
	}
	lines.push("</study-problem>");
	return lines.join("\n");
}

// ─── into the memory model and calibration ──────────────────────────────────

/** Recall events from all graded problems in a study session. */
export function studyRecallEvents(record: { id: string; title: string; updatedAt: string; study?: StudyState }): RecallEvent[] {
	if (!record.study) return [];
	const titles = new Map(record.study.topics.map((t) => [t.key, t.title]));
	const out: RecallEvent[] = [];
	for (const entry of record.study.problems) {
		if (entry.status !== "graded" || !entry.problem) continue;
		const at = Date.parse(entry.solvedAt ?? entry.createdAt ?? record.updatedAt);
		if (Number.isNaN(at)) continue;
		for (const part of entry.problem.parts) {
			const grade = entry.grades[part.id];
			if (!grade) continue;
			for (const key of part.topicKeys) {
				const parsed = parseTopicKey(key);
				if (!parsed) continue;
				const confidence = entry.answers[part.id]?.confidence;
				out.push({
					...parsed,
					title: titles.get(key) ?? parsed.topicId,
					chatId: record.id,
					chatTitle: record.title,
					at,
					grade: partGrade(grade, confidence),
					review: true,
					...(typeof confidence === "number" ? { confidence } : {}),
					question: part.prompt,
				});
			}
		}
	}
	return out;
}

/** Calibration answers from all rated, graded parts in a study session. */
export function studyCalibrationAnswers(record: { id: string; title: string; updatedAt: string; study?: StudyState }): CalibrationAnswer[] {
	if (!record.study) return [];
	const out: CalibrationAnswer[] = [];
	for (const entry of record.study.problems) {
		if (entry.status !== "graded" || !entry.problem) continue;
		const answeredAt = entry.solvedAt ?? entry.createdAt ?? record.updatedAt ?? "";
		for (const part of entry.problem.parts) {
			const grade = entry.grades[part.id];
			const answer = entry.answers[part.id];
			if (!grade || !answer || grade.method === "blank" || typeof answer.confidence !== "number") continue;
			out.push({
				chatId: record.id,
				chatTitle: record.title,
				questionText: `${entry.problem.title} (${part.id}): ${part.prompt}`,
				confidence: answer.confidence,
				correct: grade.points > 0 && grade.earned / grade.points >= PART_RIGHT_SHARE,
				dontKnow: false,
				answeredAt,
			});
		}
	}
	return out;
}
