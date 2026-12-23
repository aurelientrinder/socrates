"use client";

import { useState } from "react";
import { CheckIcon, MinusIcon, XIcon } from "lucide-react";
import { MessageResponse } from "@/components/ai-elements/message";
import { DiagramFigure } from "@/components/diagram-figure";
import { RemarkableCapture } from "@/components/remarkable-capture";
import { cn } from "@/lib/utils";
import {
	CONFIDENCE_STOPS,
	OPTION_LETTERS,
	repairMathForDisplay,
	type ExamAnswer,
	type ExamPartView,
	type ExamProblemView,
	type PartGrade,
} from "@/src/core";

/**
 * Shared exam-style problem card, per-part inputs (written / numeric / choice +
 * per-part reMarkable tablet "Show my thinking" capture), and marked rubric
 * breakdown. Used identically by Mock Exam (components/exam-view.tsx) and
 * Study Mode (components/study-problem-card.tsx).
 */

export function fmtPoints(n: number): string {
	return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function pointsLabel(n: number): string {
	return `${n} ${n === 1 ? "point" : "points"}`;
}

export function isBlankPartAnswer(part: ExamPartView, answer: ExamAnswer | undefined): boolean {
	if (!answer) return true;
	if (part.kind === "choice") return answer.choice === undefined;
	return !answer.text.trim() && !answer.final?.trim() && !answer.sketch && !answer.sketchText?.trim();
}

/** A problem's or part's figure: drawn in the ink colour, so it reads on paper and in the dark theme. */
export function ExamFigure({ svg, label }: { svg: string | undefined; label: string }) {
	if (!svg) return null;
	return (
		<figure data-testid="exam-figure" aria-label={label} className="m-0">
			<DiagramFigure svg={svg} className="border-border/50 bg-transparent px-4 py-3" svgClassName="[&_svg]:max-h-80" />
		</figure>
	);
}

export function ProblemCard({
	problem,
	children,
	score,
	footer,
}: {
	problem: ExamProblemView;
	children: React.ReactNode;
	score?: React.ReactNode;
	footer?: React.ReactNode;
}) {
	const total = problem.parts.reduce((a, p) => a + p.points, 0);
	return (
		<section data-testid="exam-problem" className="flex flex-col gap-5 rounded-2xl border border-border/70 bg-card p-6">
			<header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h2 className="lh-page-title flex-1 text-2xl">
					Problem {problem.id}. {problem.title}
				</h2>
				{score ?? <span className="text-sm text-muted-foreground">{pointsLabel(total)}</span>}
			</header>
			<div className="font-prose text-[17px] leading-relaxed">
				<MessageResponse>{repairMathForDisplay(problem.scenario)}</MessageResponse>
			</div>
			<ExamFigure svg={problem.figure} label={`Figure for problem ${problem.id}`} />
			<div className="flex flex-col gap-6">{children}</div>
			{footer}
		</section>
	);
}

export function PartPrompt({ part }: { part: ExamPartView }) {
	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-start gap-3">
				<span className="pt-0.5 font-semibold">({part.id.replace(/^\d+/, "")})</span>
				<div className="min-w-0 flex-1 font-prose text-[17px]">
					<MessageResponse>{repairMathForDisplay(part.prompt)}</MessageResponse>
				</div>
				<span className="shrink-0 pt-1 text-xs text-muted-foreground tabular-nums">{pointsLabel(part.points)}</span>
			</div>
			<ExamFigure svg={part.figure} label={`Figure for part ${part.id}`} />
		</div>
	);
}

export function PartInput({
	part,
	answer,
	disabled,
	onAnswer,
}: {
	part: ExamPartView;
	answer: ExamAnswer | undefined;
	disabled?: boolean;
	onAnswer: (c: Partial<ExamAnswer>) => void;
}) {
	const [preview, setPreview] = useState(false);
	const text = answer?.text ?? "";
	const sketch = answer?.sketch;
	return (
		<div data-testid="exam-part" className="flex flex-col gap-3 border-t border-border/50 pt-5 first:border-t-0 first:pt-0">
			<PartPrompt part={part} />
			{part.kind === "choice" ? (
				<div role="radiogroup" aria-label={`Answer to ${part.id}`} className="flex flex-col gap-2">
					{part.options?.map((option, i) => (
						<button
							key={i}
							type="button"
							role="radio"
							disabled={disabled}
							aria-checked={answer?.choice === i}
							onClick={() => onAnswer({ choice: i })}
							className={cn(
								"flex items-start gap-3 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left text-base transition-colors disabled:opacity-60",
								answer?.choice === i ? "border-good bg-good-soft" : "border-border/70 bg-background hover:bg-accent/60",
							)}
						>
							<span className="font-semibold">{OPTION_LETTERS[i]}</span>
							<span className="min-w-0 flex-1">
								<MessageResponse>{repairMathForDisplay(option)}</MessageResponse>
							</span>
						</button>
					))}
				</div>
			) : (
				<>
					{preview ? (
						<div className="min-h-24 rounded-xl border bg-background px-3.5 py-3 font-prose text-base">
							{text.trim() ? <MessageResponse>{repairMathForDisplay(text)}</MessageResponse> : <span className="text-muted-foreground">Nothing written yet.</span>}
						</div>
					) : (
						<textarea
							aria-label={part.kind === "numeric" ? `Working for ${part.id}` : `Answer to ${part.id}`}
							value={text}
							disabled={disabled}
							rows={part.kind === "numeric" ? 4 : 6}
							onChange={(e) => onAnswer({ text: e.target.value })}
							placeholder={part.kind === "numeric" ? "Your working. Marks are given for method." : "Your answer. Show your reasoning."}
							className="lh-input min-h-24 resize-y rounded-xl border bg-background px-3.5 py-3 font-prose text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
						/>
					)}
					<div className="flex flex-wrap items-center gap-3">
						{part.kind === "numeric" && (
							<label className="flex items-center gap-2 text-sm font-semibold">
								Final answer
								<input
									aria-label={`Final answer to ${part.id}`}
									value={answer?.final ?? ""}
									disabled={disabled}
									onChange={(e) => onAnswer({ final: e.target.value })}
									inputMode="decimal"
									className="lh-input h-9 w-40 rounded-lg border bg-background px-3 text-base font-normal tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
								/>
								{part.unit && <span className="font-normal text-muted-foreground">{part.unit}</span>}
							</label>
						)}
						<button type="button" onClick={() => setPreview((p) => !p)} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
							{preview ? "Edit" : "Preview math"}
						</button>
					</div>
				</>
			)}
			<div className="flex flex-wrap items-center gap-2">
				<RemarkableCapture
					disabled={disabled}
					onSketch={(nextSketch) => onAnswer({ sketch: nextSketch, sketchText: undefined })}
				/>
				{sketch && (
					<div data-testid="part-sketch-preview" className="relative inline-flex items-center gap-2 rounded-lg border border-border/70 bg-background p-1.5 pr-2">
						<img
							src={`data:${sketch.mimeType};base64,${sketch.thumb}`}
							alt={`Handwritten thinking for part ${part.id}`}
							className="h-14 w-auto rounded object-contain bg-white"
						/>
						<span className="text-xs text-muted-foreground">reMarkable page attached</span>
						{!disabled && (
							<button
								type="button"
								aria-label={`Remove handwritten page for part ${part.id}`}
								onClick={() => onAnswer({ sketch: undefined, sketchText: undefined })}
								className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
							>
								<XIcon className="size-3.5" />
							</button>
						)}
					</div>
				)}
			</div>
			<ConfidencePicker value={answer?.confidence} disabled={disabled} onChange={(confidence) => onAnswer({ confidence })} />
		</div>
	);
}

export function ConfidencePicker({
	value,
	disabled,
	onChange,
}: {
	value: number | undefined;
	disabled?: boolean;
	onChange: (v: number) => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-2">
			<span className="text-sm text-muted-foreground">How sure are you this is right?</span>
			<div role="group" aria-label="How sure are you" className="flex gap-0.5 rounded-lg bg-accent/70 p-0.5">
				{CONFIDENCE_STOPS.map((stop) => (
					<button
						key={stop}
						type="button"
						disabled={disabled}
						aria-pressed={value === stop}
						onClick={() => onChange(stop)}
						className={cn(
							"h-7 rounded-md px-2.5 text-xs tabular-nums transition-colors disabled:opacity-60",
							value === stop ? "bg-surface font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
						)}
					>
						{stop}%
					</button>
				))}
			</div>
		</div>
	);
}

export function ScoreBadge({ earned, points: total }: { earned: number; points: number }) {
	const share = total > 0 ? earned / total : 0;
	return (
		<span
			className={cn(
				"rounded-full px-2.5 py-0.5 text-sm font-semibold tabular-nums",
				share >= 0.8 ? "bg-good-soft text-good-ink" : share >= 0.5 ? "bg-warn-soft text-warn-ink" : "bg-destructive/10 text-destructive",
			)}
		>
			{fmtPoints(earned)} / {total}
		</span>
	);
}

export function MarkedPart({ part, answer, grade }: { part: ExamPartView; answer: ExamAnswer | undefined; grade: PartGrade | undefined }) {
	const hasContent =
		part.kind === "choice"
			? answer?.choice !== undefined
			: Boolean(answer && (answer.text.trim() || answer.final?.trim() || answer.sketch || answer.sketchText?.trim()));
	return (
		<div data-testid="exam-marked-part" className="flex flex-col gap-3 border-t border-border/50 pt-5 first:border-t-0 first:pt-0">
			<div className="flex items-start gap-3">
				<div className="min-w-0 flex-1">
					<PartPrompt part={part} />
				</div>
				{grade && <ScoreBadge earned={grade.earned} points={grade.points} />}
			</div>
			<div className="flex flex-col gap-2 rounded-xl bg-background px-4 py-3">
				<p className="text-xs font-semibold text-muted-foreground">
					Your answer{typeof answer?.confidence === "number" ? ` · you were ${answer.confidence}% sure` : ""}
				</p>
				{part.kind === "choice" ? (
					<p className="text-base">
						{answer?.choice !== undefined ? `${OPTION_LETTERS[answer.choice]}. ${part.options?.[answer.choice] ?? ""}` : <span className="text-muted-foreground">Blank</span>}
					</p>
				) : hasContent ? (
					<div className="flex flex-col gap-2 font-prose text-base">
						{answer?.text.trim() && <MessageResponse>{repairMathForDisplay(answer.text)}</MessageResponse>}
						{answer?.final?.trim() && (
							<p className="mt-1 text-sm font-semibold">
								Final answer: {answer.final}
								{part.unit ? ` ${part.unit}` : ""}
							</p>
						)}
					</div>
				) : (
					<p className="text-base text-muted-foreground">Blank</p>
				)}
				{answer?.sketch?.thumb && (
					<div className="flex flex-col gap-1.5 pt-1">
						<img
							src={`data:${answer.sketch.mimeType};base64,${answer.sketch.thumb}`}
							alt={`Handwritten thinking for part ${part.id}`}
							className="max-h-56 w-auto self-start rounded-lg border border-border/60 bg-white object-contain"
						/>
						{answer.sketchText?.trim() && (
							<details className="text-xs text-muted-foreground">
								<summary className="cursor-pointer select-none hover:text-foreground">Handwriting transcription</summary>
								<div className="mt-1.5 rounded-lg border border-border/50 bg-surface px-3 py-2 font-prose text-sm text-foreground/90">
									<MessageResponse>{repairMathForDisplay(answer.sketchText)}</MessageResponse>
								</div>
							</details>
						)}
					</div>
				)}
			</div>
			{grade && (
				<>
					{grade.feedback && <p className="text-base">{grade.feedback}</p>}
					{grade.method === "rubric" && part.rubric && (
						<ul className="flex flex-col gap-2" aria-label="Marking">
							{part.rubric.map((item) => {
								const c = grade.criteria.find((x) => x.id === item.id);
								const awarded = c?.awarded ?? 0;
								return (
									<li key={item.id} className="flex items-start gap-2.5 text-sm">
										<span
											className={cn(
												"mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
												awarded >= item.points ? "bg-good-soft text-good-ink" : awarded > 0 ? "bg-warn-soft text-warn-ink" : "bg-accent text-muted-foreground",
											)}
										>
											{awarded >= item.points ? <CheckIcon className="size-3.5" /> : awarded > 0 ? <MinusIcon className="size-3.5" /> : <XIcon className="size-3.5" />}
										</span>
										<div className="min-w-0 flex-1">
											<p>
												{item.criterion}
												{item.final && <span className="text-muted-foreground"> (checked against the exact value)</span>}
											</p>
											{c?.evidence && awarded > 0 && <p className="mt-0.5 border-l-2 border-border pl-2 text-muted-foreground">“{c.evidence}”</p>}
										</div>
										<span className="shrink-0 tabular-nums text-muted-foreground">
											{fmtPoints(awarded)}/{item.points}
										</span>
									</li>
								);
							})}
						</ul>
					)}
					{grade.carriedForward && (
						<p className="text-sm text-muted-foreground">Your method was credited using your own earlier result (error carried forward).</p>
					)}
					{grade.withheld ? (
						<p className="text-sm text-muted-foreground">
							{fmtPoints(grade.withheld)} {grade.withheld === 1 ? "point was" : "points were"} not given because the marker could not point to where your answer earns
							{grade.withheld === 1 ? " it" : " them"}.
						</p>
					) : null}
				</>
			)}
			{part.solution && (
				<details className="group rounded-xl border border-border/70 bg-surface px-4 py-3" open={!grade || grade.earned < grade.points}>
					<summary className="cursor-pointer text-sm font-semibold">Model solution</summary>
					<div className="mt-2 font-prose text-base">
						<MessageResponse>{repairMathForDisplay(part.solution)}</MessageResponse>
						{part.finalAnswer && (
							<div className="mt-2 font-semibold">
								<MessageResponse>
									{repairMathForDisplay(
										`Answer: ${part.kind === "choice" && part.correctOption !== undefined ? `${OPTION_LETTERS[part.correctOption]}. ` : ""}${part.finalAnswer}`,
									)}
								</MessageResponse>
							</div>
						)}
					</div>
				</details>
			)}
		</div>
	);
}
