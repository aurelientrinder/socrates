/**
 * STUDY MODE TOOLS:
 * - `next_problem`: generates the next verified, multi-part exam-style problem
 *   inline in the study chat (only allowed when no problem is currently active
 *   or generating).
 * - `notes` (when the learner has saved notes): search/read notes to answer
 *   conceptual questions accurately without revealing problem answers.
 */

import { Type } from "typebox";
import type { AgentTool } from "../../llm/index.ts";
import type { NotesLibraryReader } from "../../core/ports.ts";
import { notesToolFor } from "./notes.ts";

export interface StudyToolContext {
	/** Spawn the next problem in this study session. Returns { ok, problemId } or { ok: false, reason }. */
	onNextProblem: () => { ok: true; problemId: string } | { ok: false; reason: string };
	notes?: NotesLibraryReader;
}

const nextProblemSchema = Type.Object({});

export function nextProblemTool(onNextProblem: StudyToolContext["onNextProblem"]): AgentTool<typeof nextProblemSchema> {
	return {
		name: "next_problem",
		label: "next_problem",
		description:
			"Start generating the next verified, multi-part study problem inline in the chat. " +
			"Call this ONLY after the current problem has been graded (Solve pressed) and the learner says they want to move on.",
		parameters: nextProblemSchema,
		executionMode: "sequential",
		execute: async () => {
			const res = onNextProblem();
			if (!res.ok) {
				return {
					content: [{ type: "text", text: `Cannot start the next problem: ${res.reason}` }],
					details: { ok: false, reason: res.reason },
				};
			}
			return {
				content: [{ type: "text", text: `Started generating Problem ${res.problemId}. Tell the learner briefly that Problem ${res.problemId} is being written.` }],
				details: { ok: true, problemId: res.problemId },
			};
		},
	};
}

export function studyTools(ctx: StudyToolContext): Record<string, AgentTool<any>> {
	const tools: Record<string, AgentTool<any>> = {
		next_problem: nextProblemTool(ctx.onNextProblem),
	};
	if (ctx.notes) {
		tools.notes = notesToolFor(ctx.notes);
	}
	return tools;
}
