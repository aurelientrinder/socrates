"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRightIcon, CheckCircle2Icon, Loader2Icon, RotateCcwIcon } from "lucide-react";
import {
	MarkedPart,
	PartInput,
	ProblemCard,
	ScoreBadge,
} from "@/components/exam-problem-card";
import { cn } from "@/lib/utils";
import type { ExamAnswer, StudyProblemView } from "@/src/core";

const SAVE_DEBOUNCE_MS = 1000;

const GENERATION_STEPS = [
	"Writing the problem and its solution",
	"Solving it independently",
	"Checking every answer against the independent solution",
];

export function StudyProblemCard({
	entry,
	isLatest,
	busyAction,
	onSaveAnswers,
	onSolve,
	onNext,
	onRetry,
}: {
	entry: StudyProblemView;
	isLatest: boolean;
	busyAction: boolean;
	onSaveAnswers: (problemId: string, patch: Record<string, ExamAnswer>) => Promise<boolean>;
	onSolve: (problemId: string, answers: Record<string, ExamAnswer>) => Promise<void>;
	onNext: () => Promise<void>;
	onRetry: (problemId: string) => Promise<void>;
}) {
	const [answers, setAnswers] = useState<Record<string, ExamAnswer>>(entry.answers);
	const [saveState, setSaveState] = useState<"saved" | "saving" | "offline">("saved");
	const dirty = useRef(new Set<string>());
	const answersRef = useRef(answers);
	answersRef.current = answers;

	// Sync server answers when problem transitions out of active or loads initially.
	useEffect(() => {
		if (entry.status !== "active") {
			setAnswers(entry.answers);
		} else if (dirty.current.size === 0) {
			setAnswers((prev) => (Object.keys(prev).length === 0 ? entry.answers : prev));
		}
	}, [entry.status, entry.answers]);

	const flush = useCallback(async (): Promise<boolean> => {
		if (dirty.current.size === 0) return true;
		const ids = [...dirty.current];
		dirty.current.clear();
		const patch = Object.fromEntries(ids.map((id) => [id, answersRef.current[id]!]).filter(([, v]) => Boolean(v)));
		setSaveState("saving");
		const ok = await onSaveAnswers(entry.id, patch);
		if (ok) {
			setSaveState("saved");
			return true;
		}
		for (const id of ids) dirty.current.add(id);
		setSaveState("offline");
		return false;
	}, [entry.id, onSaveAnswers]);

	useEffect(() => {
		if (entry.status !== "active" || dirty.current.size === 0) return;
		const timer = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [answers, entry.status, flush]);

	const onAnswer = (partId: string, change: Partial<ExamAnswer>) => {
		setAnswers((prev) => ({
			...prev,
			[partId]: { text: "", ...prev[partId], ...change, updatedAt: new Date().toISOString() },
		}));
		dirty.current.add(partId);
	};

	const handleSolve = async () => {
		dirty.current.clear();
		await onSolve(entry.id, answersRef.current);
	};

	if (entry.status === "generating") {
		const activeIdx = GENERATION_STEPS.findIndex((s) => s === entry.phase);
		return (
			<section
				data-testid="study-problem-card"
				data-status="generating"
				className="flex flex-col gap-4 rounded-2xl border border-border/70 bg-card p-6"
			>
				<div className="flex items-center gap-3">
					<Loader2Icon className="size-5 shrink-0 animate-spin text-muted-foreground" />
					<h3 className="lh-page-title text-xl">Writing Problem {entry.id}</h3>
				</div>
				<ol className="flex flex-col gap-2 text-sm">
					{GENERATION_STEPS.map((step, i) => {
						const done = activeIdx > i;
						const current = activeIdx === i;
						return (
							<li
								key={step}
								className={cn(
									"flex items-center gap-2.5",
									current ? "font-medium text-foreground" : done ? "text-muted-foreground" : "text-muted-foreground/50",
								)}
							>
								<span
									className={cn(
										"size-2 shrink-0 rounded-full",
										done ? "bg-good" : current ? "bg-primary" : "bg-border",
									)}
								/>
								{step}
							</li>
						);
					})}
				</ol>
				{entry.phase && !GENERATION_STEPS.includes(entry.phase) && (
					<p className="text-sm text-muted-foreground">{entry.phase}</p>
				)}
			</section>
		);
	}

	if (entry.status === "failed") {
		return (
			<section
				data-testid="study-problem-card"
				data-status="failed"
				className="flex flex-col gap-3 rounded-2xl border border-destructive/30 bg-card p-6"
			>
				<h3 className="lh-page-title text-xl">
					{entry.failedDuring === "grading" ? `Could not grade Problem ${entry.id}` : `Could not write Problem ${entry.id}`}
				</h3>
				<p className="text-sm text-destructive">{entry.error ?? "Something went wrong."}</p>
				<div>
					<button
						type="button"
						disabled={busyAction}
						onClick={() => void onRetry(entry.id)}
						className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
					>
						<RotateCcwIcon className="size-3.5" />
						Retry
					</button>
				</div>
			</section>
		);
	}

	const problem = entry.problem;
	if (!problem) return null;

	if (entry.status === "graded") {
		const got = problem.parts.reduce((a, p) => a + (entry.grades[p.id]?.earned ?? 0), 0);
		const total = problem.parts.reduce((a, p) => a + p.points, 0);
		return (
			<div data-testid="study-problem-card" data-status="graded">
				<ProblemCard
					problem={problem}
					score={<ScoreBadge earned={got} points={total} />}
					footer={
						<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
							{problem.sources.length > 0 ? (
								<p className="text-xs text-muted-foreground">From your notes: {problem.sources.join("; ")}</p>
							) : (
								<span />
							)}
							{isLatest && (
								<button
									type="button"
									data-testid="study-next"
									disabled={busyAction}
									onClick={() => void onNext()}
									className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
								>
									{busyAction ? <Loader2Icon className="size-4 animate-spin" /> : <ArrowRightIcon className="size-4" />}
									Next problem
								</button>
							)}
						</div>
					}
				>
					{problem.parts.map((part) => (
						<MarkedPart key={part.id} part={part} answer={entry.answers[part.id]} grade={entry.grades[part.id]} />
					))}
				</ProblemCard>
			</div>
		);
	}

	const grading = entry.status === "grading";
	return (
		<div data-testid="study-problem-card" data-status={entry.status}>
			<ProblemCard
				problem={problem}
				footer={
					<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-4">
						<div className="flex flex-col gap-0.5">
							<p className="text-xs text-muted-foreground">
								{grading
									? entry.phase ?? "Grading your answer…"
									: "Ask Socrates in the chat below for hints or clarification — no answers until you press Solve."}
							</p>
							{!grading && (
								<span data-testid="study-save" className="text-[11px] text-muted-foreground/80">
									{saveState === "saving" ? "Saving draft…" : saveState === "offline" ? "Not saved yet, retrying" : "Draft saved"}
								</span>
							)}
						</div>
						<button
							type="button"
							data-testid="study-solve"
							disabled={busyAction || grading}
							onClick={() => void handleSolve()}
							className="inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
						>
							{grading ? <Loader2Icon className="size-4 animate-spin" /> : <CheckCircle2Icon className="size-4" />}
							{grading ? "Grading…" : "Solve"}
						</button>
					</div>
				}
			>
				{problem.parts.map((part) => (
					<PartInput
						key={part.id}
						part={part}
						answer={answers[part.id]}
						disabled={grading}
						onAnswer={(c) => onAnswer(part.id, c)}
					/>
				))}
			</ProblemCard>
		</div>
	);
}
