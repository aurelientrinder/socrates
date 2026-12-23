import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	answerText,
	isBlank,
	quoteFound,
	sanitizeAnswers,
	type ExamAnswer,
	type ExamProblem,
} from "../src/core/exam.ts";
import {
	formatStudyProblemForTutor,
	renumberProblem,
	studyCalibrationAnswers,
	studyRecallEvents,
	studyView,
	type StudyProblemRecord,
	type StudyState,
} from "../src/core/study.ts";

const sampleProblem: ExamProblem = {
	id: "1",
	title: "Ideal Gas Expansion",
	scenario: "One mole of an ideal monatomic gas expands isothermally at $T = 300\\,\\text{K}$ from $V_1 = 2\\,\\text{L}$ to $V_2 = 6\\,\\text{L}$.",
	figure: '<svg viewBox="0 0 100 100"><line x1="10" y1="90" x2="90" y2="90"/></svg>',
	sources: ["Thermo.pdf, p. 4"],
	parts: [
		{
			id: "1a",
			prompt: "Compute the work done by the gas in J.",
			points: 4,
			kind: "numeric",
			solution: "$W = nRT\\ln(V_2/V_1) = 1 \\times 8.314 \\times 300 \\times \\ln(3) \\approx 2740\\,\\text{J}$.",
			finalAnswer: "2740 J",
			numeric: { value: 2740, tolerance: 0.02, unit: "J" },
			rubric: [
				{ id: "r1", criterion: "Applies W = nRT ln(V2/V1)", points: 2 },
				{ id: "r2", criterion: "Correct final value", points: 2, final: true },
			],
			topicKeys: ["prop:first_law"],
		},
		{
			id: "1b",
			prompt: "What is the change in internal energy $\\Delta U$?",
			points: 2,
			kind: "written",
			solution: "For an ideal gas, $U$ depends only on $T$, so $\\Delta U = 0$ in an isothermal process.",
			finalAnswer: "0",
			rubric: [{ id: "r1", criterion: "States ΔU = 0 because T is constant for an ideal gas", points: 2 }],
			topicKeys: ["prop:internal_energy"],
		},
	],
};

describe("ExamAnswer reMarkable sketch support", () => {
	const fakeSketch = { mimeType: "image/jpeg" as const, data: "AAAA", thumb: "BBBB" };

	it("treats a part with an attached sketch as non-blank even if text is empty", () => {
		const ans: ExamAnswer = { text: "", sketch: fakeSketch, updatedAt: "2026-12-01T00:00:00Z" };
		assert.equal(isBlank(sampleProblem.parts[1]!, ans), false);
		assert.equal(isBlank(sampleProblem.parts[1]!, { text: "", updatedAt: "2026-12-01T00:00:00Z" }), true);
	});

	it("sanitizes and preserves valid sketch and sketchText", () => {
		const sanitized = sanitizeAnswers(
			[sampleProblem],
			{
				"1b": {
					text: "",
					sketch: fakeSketch,
					sketchText: "Since T is constant for an ideal gas, ΔU = 0.",
					confidence: 80,
				},
			},
			"2026-12-01T00:00:00Z",
		);
		assert.deepEqual(sanitized["1b"]?.sketch, fakeSketch);
		assert.equal(sanitized["1b"]?.sketchText, "Since T is constant for an ideal gas, ΔU = 0.");
		assert.equal(sanitized["1b"]?.confidence, 80);
	});

	it("includes sketchText in answerText so quoteFound matches handwritten evidence", () => {
		const ans: ExamAnswer = {
			text: "",
			sketch: { mimeType: "image/jpeg", thumb: "BBBB" },
			sketchText: "W = nRT ln(V2/V1) = 8.314 * 300 * ln(3) = 2740 J",
			updatedAt: "2026-12-01T00:00:00Z",
		};
		const combined = answerText(ans);
		assert.ok(quoteFound(combined, "W = nRT ln(V2/V1)"));
	});
});

describe("Study mode core", () => {
	it("renumbers a problem and its parts cleanly", () => {
		const p3 = renumberProblem(sampleProblem, "3");
		assert.equal(p3.id, "3");
		assert.deepEqual(
			p3.parts.map((p) => p.id),
			["3a", "3b"],
		);
	});

	it("strips hidden solutions, rubrics, grades, and sketch.data while active, then reveals when graded", () => {
		const entry: StudyProblemRecord = {
			id: "1",
			status: "active",
			problem: sampleProblem,
			answers: {
				"1a": {
					text: "W = nRT ln(3)",
					final: "2740",
					confidence: 90,
					sketch: { mimeType: "image/jpeg", data: "BASE64_FULL", thumb: "BASE64_THUMB" },
					updatedAt: "2026-12-01T00:00:00Z",
				},
			},
			grades: {
				"1a": { partId: "1a", earned: 4, points: 4, criteria: [], feedback: "Great!", method: "rubric" },
			},
			createdAt: "2026-12-01T00:00:00Z",
		};
		const study: StudyState = {
			scope: { text: "Thermodynamics", noteIds: [] },
			topics: [{ key: "prop:first_law", title: "First law" }],
			problems: [entry],
		};

		const activeView = studyView({ id: "chat_1", title: "Study: Thermo", study })!;
		assert.equal(activeView.problems[0]!.problem!.parts[0]!.solution, undefined);
		assert.equal(activeView.problems[0]!.problem!.parts[0]!.finalAnswer, undefined);
		assert.equal(activeView.problems[0]!.problem!.parts[0]!.rubric, undefined);
		assert.deepEqual(activeView.problems[0]!.grades, {});
		assert.equal(activeView.problems[0]!.answers["1a"]!.sketch?.data, undefined);
		assert.equal(activeView.problems[0]!.answers["1a"]!.sketch?.thumb, "BASE64_THUMB");

		const gradedView = studyView({
			id: "chat_1",
			title: "Study: Thermo",
			study: { ...study, problems: [{ ...entry, status: "graded", solvedAt: "2026-12-01T00:05:00Z" }] },
		})!;
		assert.equal(gradedView.problems[0]!.problem!.parts[0]!.solution, sampleProblem.parts[0]!.solution);
		assert.equal(gradedView.problems[0]!.problem!.parts[0]!.finalAnswer, "2740 J");
		assert.equal(gradedView.problems[0]!.grades["1a"]!.earned, 4);
	});

	it("folds graded study problems into recall events and calibration answers", () => {
		const study: StudyState = {
			scope: { text: "Thermo", noteIds: [] },
			topics: [{ key: "prop:first_law", title: "First law" }],
			problems: [
				{
					id: "1",
					status: "graded",
					problem: sampleProblem,
					answers: {
						"1a": { text: "W = nRT ln(3)", final: "2740", confidence: 80, updatedAt: "2026-12-01T00:01:00Z" },
					},
					grades: {
						"1a": { partId: "1a", earned: 4, points: 4, criteria: [], feedback: "Correct", method: "rubric" },
					},
					createdAt: "2026-12-01T00:00:00Z",
					solvedAt: "2026-12-01T00:02:00Z",
				},
			],
		};
		const record = { id: "chat_study_1", title: "Study: Thermo", updatedAt: "2026-12-01T00:02:00Z", study };
		const recalls = studyRecallEvents(record);
		assert.equal(recalls.length, 1);
		assert.equal(recalls[0]!.topicId, "first_law");
		assert.equal(recalls[0]!.title, "First law");

		const cal = studyCalibrationAnswers(record);
		assert.equal(cal.length, 1);
		assert.equal(cal[0]!.confidence, 80);
		assert.equal(cal[0]!.correct, true);
	});

	it("formats active problem with draft answers and hidden reference tag for the Study tutor", () => {
		const entry: StudyProblemRecord = {
			id: "1",
			status: "active",
			problem: sampleProblem,
			answers: {
				"1a": { text: "I think W = P ΔV", updatedAt: "2026-12-01T00:00:00Z" },
			},
			grades: {},
			createdAt: "2026-12-01T00:00:00Z",
		};
		const ctx = formatStudyProblemForTutor(entry);
		assert.ok(ctx.includes('status="active"'));
		assert.ok(ctx.includes("I think W = P ΔV"));
		assert.ok(ctx.includes("<hidden-reference-do-not-reveal>"));
	});
});
