"use client";

import { createContext, Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useChatSession } from "@/components/session";
import { visibleQueuedSteers } from "@/components/session-core";
import { SetupDialog } from "@/components/setup-dialog";
import { Hint } from "@/components/ui/hint";
import { useZeroKeys, ZeroKeysPill } from "@/components/setup-cta";
import { useStickToBottomContext, type StickToBottomContext } from "use-stick-to-bottom";
import {
	Conversation,
	ConversationContent,
	ConversationEmptyState,
	ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { ThinkingGroup, ThinkingIndicator } from "@/components/ai-elements/reasoning";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { BrailleSpinner } from "@/components/braille-spinner";
import { LiveToolCard } from "@/components/artifacts/live-tool-card";
import { AnsweredCard } from "@/components/answered-card";
import { artifactRenderers } from "@/components/artifacts";
import { SubagentSteerCard } from "@/components/artifacts/steer-card";
import { ComposerHost } from "@/components/composer";
import { ReplyActions } from "@/components/reply-actions";
import { RegenerateDialog } from "@/components/regenerate-dialog";
import { DiagramFigure } from "@/components/diagram-figure";
import { latestChatSettings } from "@/components/model-picker";
import { useEnterSubmits } from "@/components/enter-submits";
import { blurAfterPointerClick } from "@/components/focus-hygiene";
import { dockStateKey } from "@/components/dock-state-key";
import { AsideBar, SideThreadLink, SideThreadPanel, questionTextOf, type PendingAside } from "@/components/aside";
import { QueuedSteersBody, type QueuedSteerLine } from "@/components/queued-steers";
import { DictationBar, finishDictation, joinDictation, useDictation } from "@/components/dictation";
import { useFieldCycle } from "@/components/field-cycle";
import { JobsContext } from "@/components/jobs-context";
import { StatsBar } from "@/components/stats-bar";
import { useServerEvent, useServerResync } from "@/components/server-events";
import {
	activeStreamingDiagram,
	isProviderKeyRefusal,
	firstSourceTextParts,
	messageAnchorId,
	textPartMessageId,
	kbdEventForAction as kbdEventForChat,
	needsContinuation,
	retryBase,
	type ChatInput,
	type ChatSettings,
	type LhMessage,
	type ModelSlotName,
} from "@/src/core";
import dynamic from "next/dynamic";
import { PlanBlock, latestTree } from "@/components/plan-block";
import { PlanMarginalia, planExists } from "@/components/plan-window";
const PlanPopup = dynamic(() => import("@/components/plan-block").then((m) => m.PlanPopup), { ssr: false });
import { PlanRail, planStepOf, railProgress, usePlanSteps } from "@/components/session-rail";
import { PlanProgressLine, SessionTimerChip, useSessionTimer } from "@/components/session-timer";
import { MermaidOverlay, SessionMermaidContext } from "@/components/session-overlay";
import { AbortTurnDialog, type AbortMode } from "@/components/abort-turn-dialog";
import { ArrowRightIcon, BookOpenIcon, DumbbellIcon, FlagIcon, RepeatIcon, WaypointsIcon } from "lucide-react";
import { SessionClassKindTile } from "@/components/sidebar";
import { sessionDisplay } from "@/components/session-display";
import { StudyProblemCard } from "@/components/study-problem-card";
import type { ExamAnswer, PlanBlockData, StudyView } from "@/src/core";
import { numberCitations } from "@/src/core";
import { QuestionDock, type WarmupStep } from "@/components/question-dock";
import { SessionFind } from "@/components/session-find";
import { SessionMessageNavigation } from "@/components/session-navigation";
import { PracticeDock } from "@/components/practice-dock";
import { ThinkingCard, type PracticeThinkingData } from "@/components/practice-cards";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { DiagnosticContextCard } from "@/components/diagnostic-context-card";
import { SourceSplit } from "@/components/source-pane";
import { StudyFlowStrip } from "@/components/study-flow-strip";
import {
	DialogueArchiveToggle,
	LessonStateStrip,
	OpeningProbeDisclosure,
	SectionHeader,
	SectionMarginNote,
	SectionQuotePopover,
	SectionTrapCallout,
	type LessonViewMode,
} from "@/components/lesson-document";
import {
	deriveLessonSections,
	derivePlanStatuses,
	derivedNodeStatus,
	distillLessonSection,
	isExpositionPart,
	messageIdFromHash,
	openingProbeSpan,
	sectionAnchorId,
	sectionForMessage,
	type DiagnosticContextData,
	type DistilledSection,
	type LessonSection,
} from "@/src/core";
import { ReviewContextCard, WarmupDoneDivider, type ReviewContextData } from "@/components/review-context-card";
import { TopBar } from "@/components/top-bar";
import type { ArtifactPartProps, ChatAside, JobRecord, Phase3, QuestionAnswerData, TurnUsage, SessionPricing } from "@/src/core";
import type { LhViewMessage } from "@/src/core";
import { PhaseChip, PhaseDivider } from "@/components/phase-divider";
import {
	CompactionCutDivider,
	CompactionMomentDivider,
	type CompactionDividerData,
} from "@/components/compaction-divider";
import { CoverageRing } from "@/components/extraction-coverage";
import {
	activeProblemOf,
	dismissedAnswer,
	findPendingToolCall,
	phaseAt3,
	phaseTimeline,
	teachStepIndex,
	toolQuestionKind,
	questionNeedsReveal,
} from "@/src/core";
import { ReadingThinkingField } from "@/components/reading-thinking";
import { currentUserThinkingOpen, setAllUserThinkingOpen } from "@/components/thinking-block";
import { slotsConfigured, type ModelsSettings } from "@/src/core";
import { reviewTally, warmupActive, type WarmupDoneData } from "@/src/core";
import { useSettingsSaved } from "@/components/settings-signal";

/** One width for everything: transcript, cards, and the bottom blob share this column. */
/**
 * Width tokens (wave-5 reskin, owner decision): the teaching PROSE spans the
 * full session width with a thin px-6 margin; the composer/question DOCK is
 * deliberately narrower (~46rem centered) per the reference. Same ELEMENT,
 * same place — width polish only.
 */
/** What "Finish and recap" sends (redesign wave): the learner's own words,
 *  asking the tutor to close the session with a recap and one last check. */
export const RECAP_PROMPT =
	"Let's wrap up here. Give me a short recap of what we covered, then one question to check I've got the most important idea.";

// The reading column (owner, feed redesign 2026-11-01): the transcript
// shares the dock's width, so lines stay near 70 characters and the reply
// sits right above the box you answer in — the Claude feed.
const COLUMN = "mx-auto w-full max-w-[46rem] px-4";
const DOCK = "mx-auto w-full max-w-[46rem] px-4";
// The DOCK container's fixed width (46rem) and the plan marginalia's
// geometry (owner, plan-placement round): the bare diagram sits in the
// dock band's RIGHT flank — MARGIN_GAP from the DOCK container's edge and
// the same from the column's right edge. The box width is pure CSS, so
// the diagram shrinks CONTINUOUSLY with the flank; MARGIN_MIN_W is only
// the fade floor (owner, resize round) — below it the marginalia fades
// out over the normal transition instead of popping away, and it stays
// mounted while the question owns the band so widening fades it back.
const DOCK_W = 46 * 16;
const MARGIN_GAP = 16;
const MARGIN_MIN_W = 220;
// The dock overlay's gradient band (h-24) — part of the reserved tail.
const GRADIENT_H = 96;

/**
 * Server-sync channel for artifact renderers: the CENTRAL jobs poll in Chat
 * calls syncFromServer() when a background job settles — the wake turn's
 * steer + response are already persisted by then, so fresh messages replace
 * local state in one pull. sendText feeds the demo error-fix loop.
 * (contracts.ts "THE ASYNC PROTOCOL" §4.)
 */
export const ChatActionsContext = createContext<{
	chatId: string;
	syncFromServer: () => Promise<void>;
	/** Send a user message into the session (demo error-fix loop, W6). */
	sendText: (text: string) => void;
	/** Opens the model setup dialog (BYOK, 2026-09-22): refused job cards
	 *  deep-link into the same SetupDialog the send interception uses. */
	openSetup: () => void;
} | null>(null);

/** The BYOK refusal envelope from the transport's error text: the
 *  DefaultChatTransport throws the 503 body VERBATIM as the error message,
 *  so the machine-readable {code, missing} shape survives to here. Real
 *  errors (any other text) read as null and keep the honest banner.
 *  Exported pure for tests. */
export function parseModelsRefusal(message: string | undefined): ModelSlotName[] | null {
	if (!message) return null;
	try {
		const body = JSON.parse(message) as { code?: unknown; missing?: unknown };
		if (body.code === "models_not_configured" && Array.isArray(body.missing)
			&& body.missing.every((s) => typeof s === "string")) {
			return body.missing as ModelSlotName[];
		}
		return null;
	} catch {
		return null;
	}
}

/** The provider-key refusal's transport seam (zero-keys wave, Platform's
 *  66dbea9): same discipline as parseModelsRefusal — the 503 body rides
 *  the thrown error message verbatim, so the envelope's own matcher
 *  (core, invariant-tail) decides; the wording can never drift client-
 *  side. Exported pure for tests. */
export function parseProviderKeyRefusal(message: string | undefined): boolean {
	if (!message) return false;
	try {
		const body = JSON.parse(message) as { code?: unknown; error?: unknown };
		return body.code === "provider_key_missing" && typeof body.error === "string" && isProviderKeyRefusal(body.error);
	} catch {
		return false;
	}
}

/** useLayoutEffect that is silent during SSR (client components still render on the server in Next). */
const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A wake-pipeline steer message: user-role delivery whose metadata marks it
 * as a sub-agent result — rendered as an artifact card, never a bubble. */
/** The quiet system line (custom-message scheme rendering): centered, muted,
 *  small — the transcript's voice for events that are not speech (wake
 *  scaffolding). */
function SystemLine({ children, testId }: { children: React.ReactNode; testId?: string }) {
	return (
		<div
			data-testid={testId}
			className="flex items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground"
		>
			{children}
		</div>
	);
}

/** The reply's thinking, grouped (owner, feed redesign 2026-11-01): the
 *  index of the first reasoning part — where the one block renders — and
 *  every reasoning text in order. first = -1 when the reply never thought.
 *  Exported pure for tests. */
export function thinkingGroupOf(parts: readonly { type: string; text?: string }[]): { first: number; texts: string[] } {
	let first = -1;
	const texts: string[] = [];
	parts.forEach((p, i) => {
		if (p.type !== "reasoning") return;
		if (first === -1) first = i;
		texts.push(p.text ?? "");
	});
	return { first, texts };
}

const thinkingCache = new WeakMap<object, { first: number; texts: string[] }>();
function cachedThinkingGroup(parts: readonly { type: string; text?: string }[]) {
	let g = thinkingCache.get(parts);
	if (!g) {
		g = thinkingGroupOf(parts);
		thinkingCache.set(parts, g);
	}
	return g;
}

function isSubagentSteer(m: LhViewMessage): boolean {
	return (m.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null;
}

/**
 * The teaching session. All chat state lives in useChat; the server persists
 * the canonical transcript after every turn.
 *
 * The bottom blob is ONE persistent shell whose contents swap (chat composer ↔
 * question dock ↔ collapsed bar). The shell is sticky INSIDE the scroller —
 * never overlapping the transcript at rest, never covering the scrollbar —
 * and DockOverlay animates its height on variant changes.
 */
export function Chat({
	chatId,
	title,
	initialMessages,
	initialAsides,
	initialStudy = null,
	initialPrompt,
	initiallyInFlight,
	initiallyCompacting = false,
	initialConfigured = false,
	kind = "teach",
}: {
	chatId: string;
	title: string;
	initialMessages: LhMessage[];
	/** Side questions already asked while a quiz question waited. */
	initialAsides?: ChatAside[];
	/** Study mode state (kind === "study"): sanitized problems, answers, and grades. */
	initialStudy?: StudyView | null;
	/** The session kind (practice sessions, owner 2026-10-04): practice
	 *  renders no phase chip (no probe→teach arc applies) and a Practice
	 *  tag rides the header instead. Review sessions (spaced repetition)
	 *  likewise carry a Review tag with their progress. */
	kind?: "teach" | "practice" | "review" | "study";
	initialPrompt?: string;
	/** A teacher turn is running server-side but attached to no client
	 * (navigated away mid-turn, returned while in flight). */
	initiallyInFlight?: boolean;
	/** A compaction holds the chat's model gate at mount (navigated away
	 * mid-compaction — the registry is live server state, the
	 * compaction-changed event already fired). The transcript spinner
	 * and send gates key on it. */
	initiallyCompacting?: boolean;
	/** slotsConfigured(server record) — the persistent setup CTA keys on
	 *  it (BYOK, owner 2026-09-22). The server gate stays the truth; this
	 *  only decides whether the pill rides the composer. */
	initialConfigured?: boolean;
}) {
	// Reattach plumbing (background-turn runner wave): the hook holds the
	// settled terminal's callback — a stable ref assigned below, once
	// syncFromServer exists (refs, not closures: no stale capture).
	const reattachSettledRef = useRef<() => void>(() => {});

	// THE SESSION HOOK (Wave D, owner-approved 2026-09-26): the app-owned
	// replacement for useChat + the AI-SDK transport. The record is native
	// history; the VIEW (grouped, golden-master) is derived client-side
	// (core/view.ts projectView); sends are ONE explicit input event each
	// ({chatId, input} — the stash indirection died with the SDK), and the
	// turn stream is the VERBATIM AgentEvent passthrough the server emits.
	const { messages, nativeMessages, contextTokens, send, steer, steerQueue, submitAnswer, dismissQuestion, dismissProblem, setMessages, adoptRecord, status, error, stop, clearError, resumeStream, setReattachSettled } =
		useChatSession({ chatId, initialMessages, initiallyInFlight });

	const sessionFindScopeRef = useRef<HTMLDivElement | null>(null);
	const scrollContextRef = useRef<StickToBottomContext | null>(null);
	const sourceTextParts = useMemo(() => firstSourceTextParts(messages), [messages]);
	// Note citation codes -> numbered markers, numbered per reply (a message group).
	const citedTexts = useMemo(() => {
		const out = new Map<string, string>();
		for (const m of messages) {
			if (m.role !== "assistant") continue;
			const parts = m.parts.flatMap((p) => (p.type === "text" && p.id ? [{ id: p.id, text: p.text ?? "" }] : []));
			if (!parts.some((p) => p.text.includes("[["))) continue;
			numberCitations(parts.map((p) => p.text)).forEach((t, i) => out.set(parts[i]!.id, t));
		}
		return out;
	}, [messages]);

	// The reattach settled terminal → the sync-and-continue seam (below).
	setReattachSettled(() => reattachSettledRef.current());

	// New chat with a topic: send the first message exactly once
	// (initialPromptOwed — the pure gate, pinned in the test suite).
	const sentInitial = useRef(false);
	useEffect(() => {
		if (!sentInitial.current && initialPromptOwed(initialMessages, initialPrompt)) {
			sentInitial.current = true;
			void send({ type: "text", text: initialPrompt! });
		}
	}, [initialPrompt, initialMessages, send]);

	// A turn running server-side, attached to no live view of ours (navigate
	// away mid-turn, or a wake turn discovered mid-session): the reattach
	// stream is the primary channel (resumeStream — the same rendering path
	// as a live turn); this flag is the FALLBACK liveness source — it gates
	// the composer, shows the pre-first-chunk shimmer, and drives the 1500ms
	// record poll that adopts at settle if the stream can't attach.
	const [turnInFlight, setTurnInFlight] = useState(initiallyInFlight ?? false);

	// Session title: click-to-rename (owner, 2026-09-17). Clicking the header
	// title opens edit mode with everything selected — typing replaces, arrows
	// move inside. Enter or a click away commits (PUT /api/chats/:id); Escape
	// discards. The server never bumps updatedAt on a rename (sidebar order
	// must not churn), and the sidebar patch is instant via the window event —
	// its 2.5s poll is only a backstop.
	const [titleText, setTitleText] = useState(title);
	const [renaming, setRenaming] = useState(false);
	const [titleDraft, setTitleDraft] = useState("");
	const titleInputRef = useRef<HTMLInputElement | null>(null);

	const commitRename = useCallback(
		async (next: string) => {
			setRenaming(false);
			const t = next.trim();
			if (t === "" || t === titleText) return; // empty commit = discard
			try {
				const res = await fetch(`/api/chats/${chatId}`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ title: t }),
				});
				if (!res.ok) throw new Error(`rename failed: ${res.status}`);
				setTitleText(t);
				window.dispatchEvent(
					new CustomEvent("lh:chat-renamed", { detail: { id: chatId, title: t } }),
				);
			} catch (err) {
				console.error("rename failed:", err); // keep the old title
			}
		},
		[chatId, titleText],
	);

	// Select-all when edit mode opens: the click means "replace", so the
	// whole title highlights on entry (owner ask, 2026-09-17).
	useEffect(() => {
		if (renaming) {
			const el = titleInputRef.current;
			if (el) {
					el.focus();
					el.select();
			}
		}
	}, [renaming]);

	// ── Keyboard seams (shortcut wave A, 2026-09-17) ──
	// F2 opens the title rename (the chat header owns the editing state).
	useEffect(() => {
		const onRename = () => {
			setTitleDraft(titleText);
			setRenaming(true);
		};
		window.addEventListener("lh:kbd-rename-session", onRename);
		return () => window.removeEventListener("lh:kbd-rename-session", onRename);
	}, [titleText]);

	// The OTHER rename surface (wave 6: the sidebar's inline rename): its
	// commit dispatches the same lh:chat-renamed event this header's rename
	// does — if it renamed THIS chat, patch the header title in place (the
	// event is the single source of truth; the header is one more listener).
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			if (id === chatId) setTitleText((prev) => (title !== prev ? title : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, [chatId]);

	// The Esc chain's last link: abort the turn. The background runner
	// decoupled turns from views, so the abort is ALWAYS the remote kill
	// (POST /api/activity/abort — any in-flight turn dies server-side, our
	// view renders the aborted-partial close when the finish arrives). A
	// LOCAL view also detaches first — stop() settles the client instantly
	// and keeps the partial; the server-side partial persists via the
	// abort's own onFinish. Inert when nothing runs (busyRef gate).
	const abortInFlightTurn = useCallback(() => {
		if (localStreamRef.current) stop();
		void fetch("/api/activity/abort", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ kind: "turn", id: chatId }),
		}).catch(() => {
			/* transient — the turn settles on its own; the record poll adopts */
		});
		// 409 not_running is the benign raced-settle: the stream's finish
			// already settled the view (or the poll fallback adopts) — nothing owed.
	}, [chatId, stop]);
	// ESC-abort guard (owner, 2026-10-02): the abort chain opens a confirm
	// popup EVERYWHERE (streams and pending questions alike). Both window
	// listeners fire per Esc, so the state gate here — not stopPropagation
	// ordering — is what keeps the popup's own Esc from chaining.
	// LAYERED ESC (owner, 2026-10-04): an open overlay CLAIMS Esc — closing
	// itself — before the abort chain may open its confirm. A mermaid focus,
	// the plan popup, or the setup dialog over a pending question must not
	// dismiss the question underneath.
	const [abortAsk, setAbortAsk] = useState<AbortMode | null>(null);
	const abortAskRef = useRef<AbortMode | null>(null);
	abortAskRef.current = abortAsk;
	const [regenerateTarget, setRegenerateTarget] = useState<{ messageId: string } | null>(null);
	const regenerateTargetRef = useRef<{ messageId: string } | null>(null);
	regenerateTargetRef.current = regenerateTarget;
	useEffect(() => {
		const onAbort = () => {
			const target = escAbortTarget({
				abortAsk: abortAskRef.current !== null || regenerateTargetRef.current !== null,
				mermaidFocus: mermaidFocusRef.current !== null || figureFocusRef.current !== null,
				planOpen: planOpenRef.current,
				setupOpen: setupOpenRef.current,
				pending: pendingRef.current !== null,
				problem: activeProblemRef.current !== null,
				busy: busyRef.current,
			});
			if (target === "question") setAbortAsk("question");
			else if (target === "problem") setAbortAsk("problem");
			else if (target === "turn") setAbortAsk("turn");
			else if (target === "mermaid") {
				setMermaidFocus(null);
				setFigureFocus(null);
			}
			else if (target === "plan") setPlanOpen(false);
			// setup closes itself; null = nothing to do — both claimed.
		};
		window.addEventListener("lh:kbd-abort-turn", onAbort);
		return () => window.removeEventListener("lh:kbd-abort-turn", onAbort);
	}, []);
	const confirmAbort = useCallback(
		(mode: AbortMode) => {
			setAbortAsk(null);
			if (mode === "turn") {
				abortInFlightTurn();
				return;
			}
			// From a pending question the dismiss is silent (A2, 2026-10-03):
			// the skipped toolResult lands via the SILENT route, no turn, no
			// wake — the next plain send is the wake. MID-TURN (owner,
			// 2026-10-04 — the GLM loop): the question can only dangle because a
			// turn is STILL RUNNING, so the discard ALSO kills that turn; the
			// route parks the dismissal (202) and the settle applies it.
			const p = pendingRef.current;
			if (p) {
				const question = (p.input as { question?: string } | null)?.question ?? "";
				const reading = readingThinkingRef.current.trim() || undefined;
				clearReadingThinking();
				const answer = dismissedAnswer(toolQuestionKind(p.tool), question);
				void dismissQuestion(
					p.toolCallId,
					reading ? { ...answer, readingThinking: reading } : answer,
				);
				if (busyRef.current) abortInFlightTurn();
				return;
			}
			// The practice discard (owner, 2026-10-04): ask-style — the
			// silent marker route; the conclude synthesis rides the user's
			// next input. The composer returns immediately. Mid-turn the
			// discard also kills the running turn (same park + settle law).
			const problem = activeProblemRef.current;
			if (problem) {
				void dismissProblem(problem.toolCallId);
				if (busyRef.current) abortInFlightTurn();
			}
		},
		[abortInFlightTurn, dismissQuestion, dismissProblem],
	);
	// Mount continuation: if the stored transcript ends with a fulfilled tool
	// (a job result landed while no client was open), resume the lesson — the
	// SDK's sendAutomaticallyWhen only fires inside addToolOutput, so reloads
	// need this nudge. Once per mount; the turn that follows ends in text (or
	// a pending question), so no loop. NEVER while a turn is already running
	// server-side — that would double-run the teacher (the server would 409
	// it; the poll below resumes instead).
	const mountContinuation = useRef(false);
	useEffect(() => {
		if (mountContinuation.current) return;
		mountContinuation.current = true;
		if (!turnInFlight && status === "ready" && needsContinuation(initialMessages)) {
			void send({ type: "continue" });
		}
		// mount-only by design (turnInFlight read at initial value)
	}, []);

	const pending = findPendingToolCall(messages);
	// The abort handler reads the pending question from a ref (the window
	// listener is mount-scoped; the value it needs is render-scoped).
	const pendingRef = useRef(pending);
	pendingRef.current = pending;
	const messagesRef = useRef(messages);
	messagesRef.current = messages;

	// THE ACTIVE PRACTICE PROBLEM (practice sessions, 2026-10-04): the
	// same dock-ownership rule as a pending question — an active problem
	// replaces the composer. Computed from the NATIVE record (the fold is
	// the gate the tools themselves read), not the projected view.
	const activeProblem = activeProblemOf(nativeMessages);
	const activeProblemRef = useRef(activeProblem);
	activeProblemRef.current = activeProblem;

	// THE REVIEW PROGRESS (spaced repetition): which queued topics this
	// session has answered, and how — the header tag and the queue card.
	const reviewProgress = useMemo(() => reviewTally(nativeMessages), [nativeMessages]);
	// WARM-UP RECALL: a learn or practice session that opened with a few
	// earlier topics — the same tally reads its progress while it runs.
	const warmingUp = kind !== "review" && kind !== "study" && warmupActive(nativeMessages);

	const localStream = status === "submitted" || status === "streaming";
	const busy = localStream || turnInFlight;
	// RETRY (2026-11-01): re-ask the last reply. Offered when nothing runs,
	// no question waits, and the reply after the learner's last message only
	// talked and read (retryBase — the server applies the same rule).
	const canRetry = !busy && pending === null && (status === "ready" || status === "error") && retryBase(nativeMessages) !== null;
	const retryLast = useCallback(() => {
		clearError();
		const settings = latestChatSettings(chatId);
		void send({ type: "retry", ...(settings ? { settings } : {}) });
	}, [chatId, clearError, send]);
	const runRegenerate = useCallback(
		(messageId: string) => {
			clearError();
			const settings = latestChatSettings(chatId);
			void send({ type: "regenerate", messageId, ...(settings ? { settings } : {}) });
		},
		[chatId, clearError, send],
	);
	const requestRegenerate = useCallback(
		(messageId: string, mi: number) => {
			if (
				mi === messagesRef.current.length - 1 &&
				!pendingRef.current &&
				!activeProblemRef.current
			) {
				runRegenerate(messageId);
			} else {
				setRegenerateTarget({ messageId });
			}
		},
		[runRegenerate],
	);
	const busyRef = useRef(busy);
	busyRef.current = busy;

	// The attach handoff (stream-reattach wave): the moment a resumed
	// stream takes over the rendering — the SDK left "ready", so
	// submitted/streaming means chunks are flowing — localStream covers
	// busy/shimmer/gates on its own. Keeping turnInFlight set would only
	// double-render the shimmer and keep the 1500ms fallback poll fighting
	// the live stream it was a fallback FOR.
	useEffect(() => {
		if (turnInFlight && (status === "submitted" || status === "streaming")) setTurnInFlight(false);
	}, [status, turnInFlight]);

	// Mid-session discovery (jobs poll, handoff watch): a server-side turn
	// exists that none of our views holds — attach to it through the same
	// resume path as mount reattach (live rendering, instant catch-up). The
	// flag stays as the fallback until the stream attaches (watcher above);
	// concurrent resume calls are SDK-guarded (a newer one aborts the older
	// request), so discovery ticks re-firing this are harmless.
	const turnInFlightRef = useRef(turnInFlight);
	turnInFlightRef.current = turnInFlight;
	const attachToRunningTurn = useCallback(() => {
		setTurnInFlight(true);
		void resumeStream();
	}, [resumeStream]);

	// The practice dock's send (ONE lane, owner 2026-10-05): POSTs the
	// thinking against the ACTIVE problem — whether it claims an answer is
	// read from the text by the agent, not declared here. Starts a turn;
	// the dock stays mounted (the problem is still active until the agent
	// concludes).
	const submitThinking = useCallback(
		(text: string) => {
			const problem = activeProblemRef.current;
			if (!problem) return;
			void send({ type: "thinking", problemCallId: problem.toolCallId, text });
		},
		[send],
	);

	// Teach-phase check (W5, vision §2): a pending QUIZ that lands once a
	// plan node is OCCUPIED (phaseAt3 "teach") starts collapsed behind a
	// "Check your understanding" reveal button; probe- and plan-phase
	// questions auto-open as today. Both teach quizzing tools obey the
	// law (owner, 2026-10-09: explain checks join quiz checks behind the
	// reveal); predictions of either mechanic and ask always arrive open.
	// A pending question can never precede its phase's seam in the transcript (the teacher's turn
	// ends at the question call), so the session's current phase IS the
	// question's phase.
	const requiresReveal = pending !== null && questionNeedsReveal(pending.tool, pending.input, phaseAt3(messages));

	/* The READING-THINKING channel (owner 2026-10-03): a draft field for
	 * thinking while reading the teaching prose, mounted while a check waits
	 * behind its reveal, riding the check answer (or its dismissal) as the
	 * separate `readingThinking` field. State lives in DockOverlay; Chat
	 * keeps only the ref mirror so typing never re-renders the transcript. */
	const readingThinkingRef = useRef("");

	// ⌘T (toggle-user-thinking, owner round 2026-10-07): set EVERY user
	// thinking row to one state — transcript rows default open, so the
	// first press collapses everything, the second re-expands.
	useEffect(() => {
		const onToggle = () => setAllUserThinkingOpen(!currentUserThinkingOpen());
		window.addEventListener(kbdEventForChat("toggle-user-thinking"), onToggle);
		return () => window.removeEventListener(kbdEventForChat("toggle-user-thinking"), onToggle);
	}, []);
	const applyReadingThinking = useCallback((v: string) => {
		readingThinkingRef.current = v;
	}, []);
	const clearReadingThinking = useCallback(() => {
		readingThinkingRef.current = "";
	}, []);
	const pendingQuestionId = pending?.toolCallId ?? null;
	useEffect(() => {
		// A new pending question never inherits the previous one's draft.
		readingThinkingRef.current = "";
	}, [pendingQuestionId]);

	// The phase at every message (one linear fold): the transcript draws a
	// color-coded dotted divider at each boundary; the header chip reads the
	// session's current phase.
	const phases = useMemo(() => phaseTimeline(messages), [messages]);

	/* PERF (2026-11-08): the composer's text lives in <ComposerHost> below, not
	 * here — a keystroke used to re-render the whole transcript (10k DOM nodes
	 * on a long session, ~80ms per key on a mid-range laptop). Chat only keeps
	 * the ref mirror and one boolean (empty vs not) that gates canSend. */
	const [hasText, setHasText] = useState(false);
	const composerSetRef = useRef<(v: string) => void>(() => {});
	/* The composer's value MIRROR ("nothing gets lost" round, owner
	 * 2026-10-01): a dictation flush lands via setState, which a closure
	 * waiting through `await finish()` cannot observe in time. Kept
	 * current at every write site via applyText. */
	const textRef = useRef("");
	const applyText = useCallback((v: string) => {
		textRef.current = v;
		composerSetRef.current(v);
		setHasText(v.trim().length > 0);
	}, []);
	// The BYOK setup flow (owner, 2026-09-22): the persistent CTA and the
	// refusal interception share one SetupDialog mount. `configured` is
	// seeded server-side (slotsConfigured on the record) and flips on Save.
	const [configured, setConfigured] = useState(initialConfigured);
	// The zero-keys truth (zero-keys wave): no provider key = the pill
	// takes precedence over the models CTA (keys come first in the chain).
	// Reads once on mount, re-reads on the "keys" signal.
	const zeroKeys = useZeroKeys();
	// Cross-surface freshness (fix wave): another surface's models write —
	// setup save, composer pick, a settings write — re-reads the record so
	// the setup CTA appears/disappears live (it used to lag until reload).
	useSettingsSaved((section) => {
		if (section !== "models") return;
		fetch("/api/settings")
			.then((r) => r.json() as Promise<{ settings?: { models?: ModelsSettings } | null } | null>)
			.then((body) => setConfigured(slotsConfigured(body?.settings?.models)))
			.catch(() => {});
	});
	const [setupOpen, setSetupOpen] = useState(false);
	/** The last explicitly-sent draft (composer send): the
	 *  refusal flow restores it into the composer, where it waits for the
	 *  learner to re-send (Save never auto-sends, owner 2026-10-09).
	 *  Auto-continuations (probe answers) never set it — their refusal
	 *  opens the dialog with no replay. */
	const draftRef = useRef<string | null>(null);

	// THE BYOK REFUSAL (owner, 2026-09-22): a send that lands the server's
	// 503 models_not_configured envelope renders as the SETUP FLOW, never
	// the error banner. The gate refuses BEFORE the write-ahead persist,
	// so the server record is the truth minus the refused send — the
	// optimistic message is an orphan that goes HOME: refetch the record,
	// drop the orphan, put the draft back in the composer, open the
	// dialog (the prefilled tiers carry their picks, the unpinned ones the
	// "needed" marks). The draft stays in the composer until the learner
	// re-sends it (owner ruling 2026-10-09).
	useEffect(() => {
		if (!error) return;
		const missing = parseModelsRefusal(error.message);
		// The key-refusal twin (zero-keys wave): a pinned model whose
		// provider key is gone gets the SAME treatment — revert-draft and
		// open setup (the dialog derives to its first-key stage on its own).
		const keyRefused = parseProviderKeyRefusal(error.message);
		if (!missing && !keyRefused) return; // a real error keeps the honest banner
		// ORDER MATTERS: clearError() flips this effect's own dep (`error`)
		// and would cancel the in-flight work below — so the banner dismiss,
		// the draft restore, and the dialog open all land TOGETHER after the
		// record refetch (the honest truth minus the refused send).
		let cancelled = false;
		void (async () => {
			const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}`);
			if (!cancelled && res.ok) {
				const record = (await res.json().catch(() => null)) as { messages?: LhMessage[] } | null;
				if (Array.isArray(record?.messages)) setMessages(record.messages);
			}
			if (cancelled) return;
			if (draftRef.current !== null) {
				applyText(draftRef.current);
				draftRef.current = null;
			}
			clearError();
			setSetupOpen(true);
		})();
		return () => {
			cancelled = true;
		};
		// (setMessages/clearError are stable per useChat instance — the
		//  dep pair [error, chatId] is what the flow actually keys on.)
	}, [error, chatId]);
	// Voice dictation (STT wave, 2026-09-17): finals append at the end of
	// the current text (the page owns the separator, dictate-flush style);
	// interims ghost in the stats bar's middle slot next to the meter.
	// TAB CYCLES THE CHAT'S FIELDS (owner, keyboard round 2026-10-06):
	// reading-thinking → the active dock's field → the composer, in
	// visual order, forward-only with wrap; Tab from anywhere else
	// focuses the first live field (navigate IN). Gathered from live
	// DOM at event time — the docks mount and unmount, refs would go
	// stale. The quiz dock's rows↔thinking claim never reaches here.
	const cycleChatFields = useCallback((): readonly HTMLElement[] => {
		const pick = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel));
		return [
			...pick('[data-testid="reading-thinking-field"] textarea'),
			...pick('[data-testid="question-dock"] textarea'),
			...pick('[data-testid="practice-dock"] textarea'),
			...pick('[data-testid="composer"] textarea'),
		];
	}, []);
	useFieldCycle(cycleChatFields);
	const dictation = useDictation({
		// Ref-first (see textRef): the join is computed from the mirror so a
		// send resuming after `await finish()` reads the dictated tail.
		append: (t) => applyText(joinDictation(textRef.current, t)),
	});
	/* When a dictation run ends, the bare composer takes focus (owner
	 * 2026-10-01) — the hands are already on the keyboard from the stop.
	 * Falling edge of `active` only (idle→idle never focuses), and ONLY the
	 * composer: with a question pending the Composer is unmounted, the ref
	 * is null, and the thinking field is left alone by design. */
	const dictationWasActiveRef = useRef(false);
	const composerInputRef = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (dictation.active) {
			dictationWasActiveRef.current = true;
		} else if (dictationWasActiveRef.current) {
			dictationWasActiveRef.current = false;
			composerInputRef.current?.focus();
		}
	}, [dictation.active]);

	// Jobs never gate the composer (contracts.ts "THE ASYNC PROTOCOL" §4): job
	// tools resolve with an ack mid-turn, so the learner can interject while
	// sub-agents run — a feature, not a race: the wake pipeline queues steers
	// until the current turn ends. Only a QUESTION pending or a turn in
	// flight (client or server-side wake turn) gates sending.
	// A LIVE dictation also makes the composer sendable (owner 2026-10-01):
	// the spoken text is deferred in the run's buffer — Enter must be able
	// to trigger the finish-first send (see onSend), not be gated out by an
	// empty textarea. If nothing was said, the send is a harmless no-op.
	// Steering (2026-10-03): a turn in flight no longer gates the composer —
	// Enter while a turn runs STEERS it (the quiet queue above the composer);
	// a pending question still owns the interaction (the dock replaces the
	// composer, and there is no live turn to steer anyway — questions end
	// turns).
	// Compaction (owner round 14): the RUNNING state — compaction-changed
	// flips it; the send paths, canSend, and the docks gate on it (the
	// server's registry mutex is the structural gate; this is the
	// affordance).
	const [compacting, setCompacting] = useState(initiallyCompacting);
	const canSend =
		(hasText || dictation.active) && !pending && !activeProblem && !compacting;

	/* THE PRACTICE PAUSE (owner round 16): between problems — practice
	 * kind, nothing active, nothing in flight, and at least one problem
	 * has ever been posed (the fresh session's opening turn is owed, not
	 * the move-on). Enter-on-empty and the Next chip both key on it. */
	const nextReady =
		kind === "practice" &&
		!pending &&
		!activeProblem &&
		!compacting &&
		!busy &&
		nativeMessages.some(
			(m) => (m as { role?: string }).role === "assistant" &&
				Array.isArray((m as { content?: unknown[] }).content) &&
				(m as { content: Array<{ type?: string; name?: string }> }).content.some(
					(b) => b.type === "toolCall" && b.name === "problem",
				),
		);
	const sendNext = useCallback(() => {
		if (!nextReady) return;
		void send({ type: "next" });
	}, [nextReady, send]);

	/* ENTER FROM ANYWHERE (owner round 16 refinement, 2026-10-06 —
	 * keyboard-first): the move-on must not require composer focus. The
	 * window-level Enter (typing surfaces and buttons excluded — a
	 * focused composer/button keeps its own lane, so no double fire)
	 * fires the signal from body focus, a scroll, anywhere. sendNext
	 * self-guards on nextReady, so the listener is inert outside the
	 * pause — the dock-mounted listeners are gone by then (docks unmount
	 * when nothing is active; the two never overlap). */
	useEnterSubmits(sendNext);

	/* ASIDES (2026-11-04): questions for the tutor while a quiz question
	 * waits. The exchange is answered at once and the question stays open;
	 * `asides` mirrors the record's log, `asideInFlight` is the one being
	 * written (or its error). A 409 means the question is gone or a turn
	 * runs: the message goes the ordinary way instead. */
	const [asides, setAsides] = useState<ChatAside[]>(initialAsides ?? []);
	const [asideInFlight, setAsideInFlight] = useState<PendingAside | null>(null);
	/** The question whose side thread is open in the right-hand split
	 *  view (2026-11-15). Asking opens it; the feed's link toggles it. */
	const [threadFor, setThreadFor] = useState<string | null>(null);
	const askAside = useCallback(
		async (raw: string, retryId?: string) => {
			const q = pending?.toolCallId;
			const t = raw.trim();
			if (!q || !t) return;
			const id = retryId ?? `aside_${crypto.randomUUID()}`;
			setAsideInFlight({ id, questionCallId: q, text: t });
			setThreadFor(q);
			try {
				const res = await fetch(`/api/chats/${chatId}/aside`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ input: { id, text: t } }),
				});
				if (res.status === 409) {
					setAsideInFlight(null);
					setThreadFor(null);
					void send({ type: "text", text: t });
					return;
				}
				const body = (await res.json().catch(() => null)) as { aside?: ChatAside; error?: string } | null;
				if (!res.ok || !body?.aside) {
					setAsideInFlight({ id, questionCallId: q, text: t, error: body?.error ?? `The question failed (${res.status}).` });
					return;
				}
				const landed = body.aside;
				setAsides((prev) => (prev.some((a) => a.id === landed.id) ? prev : [...prev, landed]));
				setAsideInFlight(null);
			} catch (err) {
				setAsideInFlight({ id, questionCallId: q, text: t, error: (err as Error).message });
			}
		},
		[chatId, pending?.toolCallId, send],
	);

	const syncAbortRef = useRef<AbortController | null>(null);
	const syncSeqRef = useRef(0);
	const syncFromServer = useCallback(async () => {
		syncAbortRef.current?.abort();
		const ac = new AbortController();
		syncAbortRef.current = ac;
		const seq = ++syncSeqRef.current;
		let res: Response;
		try {
			res = await fetch(`/api/chats/${chatId}`, { signal: ac.signal });
		} catch (err) {
			if ((err as { name?: string })?.name === "AbortError") return;
			throw err;
		}
		if (!res.ok || seq !== syncSeqRef.current) return;
		const record = (await res.json()) as {
			messages?: LhMessage[];
			turns?: TurnUsage[];
			pricing?: SessionPricing;
			asides?: ChatAside[];
			study?: StudyView | null;
		};
		if (seq !== syncSeqRef.current) return;
		if (Array.isArray(record.turns)) setTurns(record.turns);
		if (Array.isArray(record.asides)) setAsides(record.asides);
		if (record.study !== undefined) setStudyView(record.study);
		setPricing(record.pricing);
		if (!Array.isArray(record.messages)) return;
		setMessages(record.messages);
		// The continuation seam (contracts.ts protocol §4): a job result
		// landing in the record leaves the agent owing a continuation — the
		// record ENDS on un-consumed results, the dock owns no question, and
		// nothing runs. The native fold (needsContinuation) is the old SDK
		// lastAssistantMessageIsCompleteWithToolCalls check.
		if (status === "ready" && needsContinuation(record.messages)) {
			void send({ type: "continue" });
		}
	}, [chatId, setMessages, send, status]);

	/* STUDY MODE: sanitized problems, polling while generating/grading, and
	 * Solve / Next / Retry / Autosave actions. */
	const [studyView, setStudyView] = useState<StudyView | null>(initialStudy);
	const [studyBusy, setStudyBusy] = useState(false);
	const studyHasPending = Boolean(
		kind === "study" && studyView?.problems.some((p) => p.status === "generating" || p.status === "grading"),
	);
	const prevGradingRef = useRef<Set<string>>(new Set());
	useEffect(() => {
		if (kind !== "study" || !studyView) return;
		const nowGrading = new Set(studyView.problems.filter((p) => p.status === "grading").map((p) => p.id));
		let newlyGraded = false;
		for (const id of prevGradingRef.current) {
			const cur = studyView.problems.find((p) => p.id === id);
			if (cur?.status === "graded") newlyGraded = true;
		}
		prevGradingRef.current = nowGrading;
		if (newlyGraded) {
			attachToRunningTurn();
			void syncFromServer();
		}
	}, [kind, studyView, attachToRunningTurn, syncFromServer]);

	useEffect(() => {
		if (kind !== "study" || !studyHasPending) return;
		const timer = setInterval(() => {
			void fetch(`/api/study/${chatId}`, { cache: "no-store" })
				.then((r) => (r.ok ? (r.json() as Promise<StudyView>) : null))
				.then((next) => {
					if (next) setStudyView(next);
				})
				.catch(() => {});
		}, 2500);
		return () => clearInterval(timer);
	}, [kind, chatId, studyHasPending]);

	const handleSaveStudyAnswers = useCallback(
		async (problemId: string, patch: Record<string, ExamAnswer>): Promise<boolean> => {
			try {
				const res = await fetch(`/api/study/${chatId}/answers`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ problemId, answers: patch }),
				});
				return res.ok;
			} catch {
				return false;
			}
		},
		[chatId],
	);

	const handleSolveStudy = useCallback(
		async (problemId: string, answers: Record<string, ExamAnswer>) => {
			setStudyBusy(true);
			try {
				const res = await fetch(`/api/study/${chatId}/solve`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ problemId, answers }),
				});
				if (res.ok) {
					const next = (await res.json()) as StudyView;
					setStudyView(next);
				}
			} finally {
				setStudyBusy(false);
			}
		},
		[chatId],
	);

	const handleNextStudy = useCallback(async () => {
		setStudyBusy(true);
		try {
			const res = await fetch(`/api/study/${chatId}/next`, { method: "POST" });
			if (res.ok) {
				const body = (await res.json()) as { view?: StudyView };
				if (body.view) setStudyView(body.view);
				await syncFromServer();
			}
		} finally {
			setStudyBusy(false);
		}
	}, [chatId, syncFromServer]);

	const handleRetryStudy = useCallback(
		async (problemId: string) => {
			setStudyBusy(true);
			try {
				const res = await fetch(`/api/study/${chatId}/retry`, {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ problemId }),
				});
				if (res.ok) {
					const next = (await res.json()) as StudyView;
					setStudyView(next);
				}
			} finally {
				setStudyBusy(false);
			}
		},
		[chatId],
	);

	// The settled terminal's other half (stream-reattach wave): the
	// transport resolved turn-settled — no turn running, the record is
	// current. Drop the fallback busy state and adopt the record (its
	// continuation check fires the owed next turn, exactly as the poll's
	// settle branch always did).
	reattachSettledRef.current = () => {
		setTurnInFlight(false);
		void syncFromServer();
	};

	// ── Append-only record adoption (owner ground rules, 2026-09-15) ──
	// Content delivered into the record server-side — sub-agent
	// artifacts, abort notes — must become visible the
	// moment it persists, mid-turn included: it sits between messages, and
	// nothing about a running turn should hide it. The full snapshot sync
	// mid-stream is forbidden (it breaks the SDK's in-place continuation
	// merge — the stale-snapshot lesson), so adoption here is APPEND-ONLY
	// (the session hook's adoptRecord): insert the record's new ids in their canonical
	// order, never rewrite a local one, keep the in-flight tail last. The
	// full syncFromServer stays the net at idle (reorder, plan blocks, turns).
	const adoptAppendOnly = useCallback(async () => {
		try {
			const res = await fetch(`/api/chats/${chatId}`);
			if (!res.ok) return;
			const record = (await res.json()) as { messages?: LhMessage[] };
			if (!Array.isArray(record.messages)) return;
			adoptRecord(record.messages);
		} catch {
			/* transient — the idle full sync is the net */
		}
	}, [chatId, adoptRecord]);

	// Turn-start window: the server inserts claimed steers right after our
	// outgoing message, BEFORE the stream produces anything — so a bounded,
	// self-terminating window of three record fetches (400ms/1s/2s) catches
	// the insert and shows the marker during the turn, then stops. No
	// standing poll — the window exists only for these seconds. (The dock
	// nudges that lived here died at S5: dispatch writes announce jobs-changed
	// from the store, extraction announces activity-changed at setPhase.)
	const turnStartStatusRef = useRef(status);
	// The window must survive the submitted→streaming flip (the stream starts
	// in well under 400ms), so the timers are guarded by this ref — dropped at
	// unmount, left alone otherwise: the window self-terminates after 2s.
	const adoptionWindowOpenRef = useRef(false);
	const turnStartTimerRefs = useRef<ReturnType<typeof setTimeout>[]>([]);
	useEffect(() => {
		const was = turnStartStatusRef.current;
		turnStartStatusRef.current = status;
		if (was === "submitted" || status !== "submitted") return;
		// A turn just started (status flipped ready → submitted): open the
		// bounded adoption window.
		adoptionWindowOpenRef.current = true;
		const timers = [400, 1000, 2000].map((ms) =>
			setTimeout(() => {
				if (adoptionWindowOpenRef.current) {
					void adoptAppendOnly();
				}
			}, ms),
		);
		// Deliberately no cleanup here: this effect re-runs on every status
		// flip, which would cancel the window at submitted→streaming.
		timers.forEach((t) => {
			turnStartTimerRefs.current.push(t);
		});
	}, [status, adoptAppendOnly]);
	useEffect(() => {
		const timers = turnStartTimerRefs;
		return () => {
			adoptionWindowOpenRef.current = false;
			timers.current.forEach(clearTimeout);
			timers.current = [];
		};
	}, []);

	// The live plan popup (wave 4): opened by any transcript plan block, the
	// top-bar plan chip, and the dock band's marginalia.
	const [planOpen, setPlanOpen] = useState(false);
	const [sourceOpen, setSourceOpen] = useState(false);
	const [sourceNoteId, setSourceNoteId] = useState<string | null>(null);

	useEffect(() => {
		if (typeof window === "undefined") return;
		const note = new URLSearchParams(window.location.search).get("note");
		if (note && note.startsWith("src_")) {
			setSourceNoteId(note);
			setSourceOpen(true);
		}
	}, []);

	const insertSourceQuote = useCallback(
		(quoted: string) => {
			const cur = textRef.current.trimEnd();
			applyText(cur ? `${cur}\n\n${quoted}` : quoted);
			composerInputRef.current?.focus();
		},
		[applyText],
	);
	// Real plan presence — gates the marginalia's clickable flank. A JSX
	// element is always truthy; gating on the node alone mounted a phantom
	// (invisible, clickable) button in the bottom-right whenever a question
	// was pending with no plan yet (owner report, UI round 2026-10-01).
	const hasPlan = useMemo(() => planExists(messages), [messages]);
	// The coverage ring's refresh chain (extraction-UX redesign): bumped at
	// turn settle — the moment this session's uncovered mass changes.
	const [coverageTick, setCoverageTick] = useState(0);
	// The mermaid focus (chrome-melt wave, 2026-09-19): md-blocks' expand
	// button registers the chart source here; the overlay (and the plan
	// popup) mount INSIDE the session-area div — both are session-scoped, so
	// the drag bar stays sharp and draggable while a focus owns the area.
	const [mermaidFocus, setMermaidFocus] = useState<string | null>(null);
	// Figure focus (2026-10-07): the figure card's fullscreen button — same
	// overlay shell as mermaid, but carrying the raw svg + the card's invert
	// state so the fullscreen view stays faithful to the toggled card.
	const [figureFocus, setFigureFocus] = useState<{ svg: string; inverted: boolean; themed?: boolean } | null>(null);

	// Overlay mirrors for the layered-Esc gate (owner 2026-10-04): the
	// lh:kbd-abort-turn handler reads these at EVENT time — declared here
	// beside their states, consumed below wherever the states live.
	const mermaidFocusRef = useRef(mermaidFocus);
	mermaidFocusRef.current = mermaidFocus;
	// The figure focus rides the mermaid layer in the Esc gate — the same
	// overlay class (session-scoped diagram focus, Esc claimed at the
	// document level by the overlay itself); the window chain must stay out.
	const figureFocusRef = useRef(figureFocus);
	figureFocusRef.current = figureFocus;
	const planOpenRef = useRef(planOpen);
	planOpenRef.current = planOpen;
	const setupOpenRef = useRef(setupOpen);
	setupOpenRef.current = setupOpen;
	// The session's live plan (drives the top-bar chip; the marginalia
	// derives its own from the same transcript).
	const planTree = useMemo(() => latestTree(messages), [messages]);
	// The redesign wave's session chrome: the plan as a checklist rail and a
	// progress line, and the studied-time chip when the session has a budget.
	const planSteps = usePlanSteps(messages);
	const sessionTimer = useSessionTimer(chatId);

	// Document-First Lesson UX: derive contiguous chapter sections from the plan
	// tree, support collapsing covered sections, PlanRail TOC jump, and auto-expand
	// on #message-<id> deep links from the Knowledge Map.
	const lessonSections = useMemo(() => {
		if (!planTree || kind !== "teach") return [];
		const statuses = derivePlanStatuses(planTree, messages as Parameters<typeof derivePlanStatuses>[1]);
		return deriveLessonSections(messages, planTree, (id) => derivedNodeStatus(statuses, id));
	}, [planTree, kind, messages]);
	const sectionStartByIndex = useMemo(() => new Map(lessonSections.map((s) => [s.startIndex, s])), [lessonSections]);
	const sectionByMessageIndex = useMemo(() => {
		const map = new Map<number, LessonSection>();
		for (const s of lessonSections) {
			for (let i = s.startIndex; i <= s.endIndex; i++) map.set(i, s);
		}
		return map;
	}, [lessonSections]);
	const [lessonViewMode, setLessonViewMode] = useState<LessonViewMode>("textbook");
	const [probeOpen, setProbeOpen] = useState(false);
	const [expandedArchives, setExpandedArchives] = useState<Set<string>>(() => new Set());
	const [sectionNotes, setSectionNotes] = useState<Record<string, string>>(() => ({}));
	const [editingNoteNodeId, setEditingNoteNodeId] = useState<string | null>(null);
	const transcriptRootRef = useRef<HTMLDivElement>(null);

	const distilledByNode = useMemo(() => {
		const map = new Map<string, DistilledSection>();
		for (const s of lessonSections) {
			map.set(s.nodeId, distillLessonSection(s, messages));
		}
		return map;
	}, [lessonSections, messages]);
	const probeSpan = useMemo(() => openingProbeSpan(lessonSections, messages), [lessonSections, messages]);
	const isTextbookActive = lessonSections.length > 0 && lessonViewMode === "textbook";

	const toggleArchive = useCallback((nodeId: string) => {
		setExpandedArchives((prev) => {
			const next = new Set(prev);
			if (next.has(nodeId)) next.delete(nodeId);
			else next.add(nodeId);
			return next;
		});
	}, []);

	const saveSectionNote = useCallback(
		async (nodeId: string, note: string) => {
			const trimmed = note.trim();
			setEditingNoteNodeId((cur) => (cur === nodeId ? null : cur));
			setSectionNotes((prev) => {
				const next = { ...prev };
				if (trimmed === "") delete next[nodeId];
				else next[nodeId] = trimmed;
				return next;
			});
			try {
				const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/section-notes`, {
					method: "PUT",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ nodeId, note }),
				});
				if (res.ok) {
					const data = (await res.json()) as { sectionNotes?: Record<string, string> };
					if (data.sectionNotes && typeof data.sectionNotes === "object") {
						setSectionNotes(data.sectionNotes);
					}
				}
			} catch {
				// optimistic state stays intact; next sync reconciles
			}
		},
		[chatId],
	);

	const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
	const toggleSection = useCallback((nodeId: string) => {
		setCollapsedSections((prev) => {
			const next = new Set(prev);
			if (next.has(nodeId)) next.delete(nodeId);
			else next.add(nodeId);
			return next;
		});
	}, []);
	const collapseCoveredSections = useCallback(() => {
		setCollapsedSections(new Set(lessonSections.filter((s) => s.status === "visited").map((s) => s.nodeId)));
	}, [lessonSections]);
	const expandAllSections = useCallback(() => {
		setCollapsedSections(new Set());
	}, []);
	const jumpToSection = useCallback((nodeId: string) => {
		setCollapsedSections((prev) => {
			if (!prev.has(nodeId)) return prev;
			const next = new Set(prev);
			next.delete(nodeId);
			return next;
		});
		requestAnimationFrame(() => {
			document.getElementById(sectionAnchorId(nodeId))?.scrollIntoView({ behavior: "smooth", block: "start" });
		});
	}, []);
	useEffect(() => {
		if (typeof window === "undefined" || lessonSections.length === 0) return;
		const ensureVisible = () => {
			const targetId = messageIdFromHash(window.location.hash);
			if (!targetId) return;
			const secNode = sectionForMessage(lessonSections, messages, targetId);
			if (!secNode) {
				setProbeOpen(true);
				return;
			}
			setCollapsedSections((prev) => {
				if (!prev.has(secNode)) return prev;
				const next = new Set(prev);
				next.delete(secNode);
				return next;
			});
			setExpandedArchives((prev) => {
				if (prev.has(secNode)) return prev;
				const next = new Set(prev);
				next.add(secNode);
				return next;
			});
		};
		ensureVisible();
		window.addEventListener("hashchange", ensureVisible);
		return () => window.removeEventListener("hashchange", ensureVisible);
	}, [lessonSections, messages]);

	// ── Session usage (wave-4 stats bar) ──
	// The money channel: the record's turns log and read-time server Pi
	// pricing projection. Seeded once on mount (the page doesn't carry turns),
	// refreshed when the local stream settles (each turn appends to the log
	// server-side), and kept fresh by syncFromServer whenever it already
	// fetches the record. No turns yet → the bar renders "—" everywhere.
	const [turns, setTurns] = useState<TurnUsage[]>([]);
	const [pricing, setPricing] = useState<SessionPricing | undefined>();
	// The per-chat model control state (model-picker writes via PUT; the
	// record is the source of truth, lifted here so the stats bar re-renders).
	// The dock's reserved tail height (DockOverlay reports it; the spacer at
	// the end of the transcript renders it). Lives here because the spacer is
	// inside the scroller while the dock overlays OUTSIDE it — two parents.
	// 208 ≈ gradient(96) + composer block(~112): the SSR/pre-hydration
	// guess so the static paint has a sane tail. The first layout effect
	// replaces it with the measured truth before paint.
	// The dock's reserved tail is written straight to the spacer element: a
	// state update re-rendered the whole transcript (markdown + KaTeX) on
	// every dock open/close, which made the animation stutter.
	const dockSpacerRef = useRef<HTMLDivElement>(null);
	const setDockReserve = useCallback((h: number) => {
		if (dockSpacerRef.current) dockSpacerRef.current.style.height = `${h}px`;
	}, []);
	const syncTurns = useCallback(async () => {
		try {
			const res = await fetch(`/api/chats/${chatId}`);
			if (!res.ok) return;
			const record = (await res.json()) as {
				turns?: TurnUsage[];
				pricing?: SessionPricing;
				sectionNotes?: Record<string, string>;
			};
			if (Array.isArray(record.turns)) setTurns(record.turns);
			setPricing(record.pricing);
			if (record.sectionNotes && typeof record.sectionNotes === "object") {
				setSectionNotes(record.sectionNotes);
			}
		} catch {
			// transient blip: stats stay on the last known figures
		}
	}, [chatId]);
	useEffect(() => {
		void syncTurns();
	}, [syncTurns]);
	// After the learner's own turn ends the log has a fresh entry — and the
	// Post-turn settle (the SLIMMED watch — push-architecture S3,
	// 2026-10-02): our own stream just ended. Two instant LOCAL actions
	// only — the turns-only refetch lands the log entry while the server's
	// persist/endTurn lags by milliseconds, and the coverage ring re-reads
	// (this turn's messages just joined the uncovered mass). The ADOPTION
	// LOOP and the HANDOFF WATCH that lived here are RETIRED: a
	// server-initiated turn (the probe→teach handoff, a job wake, another
	// tab) is now ANNOUNCED on the events channel — the turn-started
	// subscription (below the jobs poll) attaches to it live. No polling
	// window can expire; the freeze class is gone.
	const prevStatusRef = useRef(status);
	useEffect(() => {
		const transitioned = prevStatusRef.current !== "ready" && status === "ready";
		// Every path (the old early-return skipped this on the transition
		// branch — the re-fire-on-dep-churn wart, fixed S3).
		prevStatusRef.current = status;
		if (!transitioned) return;
		// The coverage ring re-reads at turn settle too (extraction-UX
		// redesign, 2026-09-24); the ring's own running-poll handles runs.
		setCoverageTick((t) => t + 1);
		if (settleAnnouncedRef.current) {
			settleAnnouncedRef.current = false;
			void syncFromServer();
		} else {
			void syncTurns();
		}
		// (The extraction-discovery nudges that lived here died at S5: the
		// pipeline announces every phase on the events channel.)
	}, [status, syncTurns, syncFromServer]);

	// A stream that died MID-FLIGHT (network): the runner decoupled the turn
	// from its view, so the server turn runs ON behind the error banner —
	// re-enter the in-flight watch (the 1500ms fallback poll adopts at
	// settle) instead of leaving the session blind until the next send's
	// 409 merge-retry heals it. One record check per error transition.
	const prevErrorStatusRef = useRef(status);
	useEffect(() => {
		const was = prevErrorStatusRef.current;
		prevErrorStatusRef.current = status;
		if (was === "error" || status !== "error") return;
		let cancelled = false;
		void (async () => {
			try {
				const res = await fetch(`/api/chats/${chatId}`);
				if (!res.ok || cancelled) return;
				const record = (await res.json()) as { turnInFlight?: boolean };
				if (cancelled) return;
				if (record.turnInFlight === true) setTurnInFlight(true);
				else void syncFromServer();
			} catch {
				/* transient — the banner stands; the next send's merge-retry heals */
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [status, chatId, syncFromServer]);

	// ── Central job observability (contracts.ts "THE ASYNC PROTOCOL" §4) ──
	// ONE fetch of /api/jobs drives every job surface (transcript dispatch
	// cards, the sub-agents panel) and re-syncs the transcript exactly once
	// when a job settles. PUSH (architecture S4, 2026-10-02): the store
	// announces every job write on the events channel; the interval poll and
	// its pollMs/jobPartCount gating are RETIRED. The view fetches once on
	// mount, once per jobs-changed announcement (trailing-debounced — a
	// sub-agent run writes activity-line bursts; 250ms coalesces them at or
	// below the old 1s poll cadence), and once on channel resync.
	//
	// A settle no longer implies the record is complete: CONTINUATION
	// COALESCING flips the job done at claim time — while the learner's own
	// answer turn is still streaming (and a settle can race a second job's
	// wake turn). Syncing mid-turn would swap in a stale snapshot
	// mid-stream, which breaks the SDK's in-place continuation merge
	// (duplicate message ids). So: a settle during a busy turn defers the
	// sync; the next idle fetch adopts the finished record.
	const [jobs, setJobs] = useState<JobRecord[]>([]);
	const localStreamRef = useRef(false);
	localStreamRef.current = localStream;
	const jobStatusRef = useRef<Map<string, string>>(new Map());
	// A settle seen during a busy turn — the sync is owed, not dropped.
	const pendingSyncRef = useRef(false);
	// (The dispatch nudge effect that lived here — refreshActivity per new
	// dispatch tool part — died at S5: the store announces jobs-changed at
	// the dispatch write; the dock subscribes.)
	// First-fetch guard (the old first-tick guard): the initial read adopts
	// existing history (jobs recorded before mount) without nudging — a
	// nudge is only owed for a running job the feed hasn't seen THIS session.
	const firstFetchRef = useRef(true);
	// The trailing debounce for jobs-changed announcements (one timer), and
	// the ref the timer fires through (a stale closure must never fetch an
	// old chatId).
	const fetchDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const fetchJobsRef = useRef<() => void>(() => {});
	const fetchJobs = useCallback(async () => {
		try {
			const res = await fetch(`/api/jobs?chatId=${encodeURIComponent(chatId)}`);
			if (!res.ok) return;
			const data = (await res.json()) as { jobs?: JobRecord[]; turnInFlight?: boolean };
			const list = data.jobs ?? [];
			for (const j of list) {
				const prev = jobStatusRef.current.get(j.id);
				if (prev === "running" && j.status !== "running") {
					// A settle — the blob leaves the dock via the store's jobs-changed
					// announce at this very write (S5); this handler owns the RECORD.
					// The record is only guaranteed complete when no turn is in
					// flight — locally or server-side (a coalesced settle fires
					// mid-turn by design), so the FULL sync waits for idle.
					// Ground rule (2026-09-15): delivered content shows
					// immediately anyway — adopt append-only NOW; the idle
					// sync still settles the record properly.
					if (localStreamRef.current || data.turnInFlight === true) {
						pendingSyncRef.current = true;
						void adoptAppendOnly();
					} else {
						void syncFromServer();
					}
				}
				jobStatusRef.current.set(j.id, j.status);
			}
			firstFetchRef.current = false;
			if (
				pendingSyncRef.current &&
				!localStreamRef.current &&
				data.turnInFlight !== true
			) {
				pendingSyncRef.current = false;
				void syncFromServer();
			}
			setJobs(list);
			// (Wake-turn adoption that lived here — the turnInFlight attach
			// line — died at S3: turn-started on the events channel owns
			// discovery now. turnInFlight is STILL READ above: the settle
			// logic's idle check needs it.)
		} catch {
			/* transient fetch failure — the next jobs-changed announcement re-fetches */
		}
	}, [chatId, syncFromServer, adoptAppendOnly]);
	fetchJobsRef.current = () => void fetchJobs();
	// Mount + chat switch: the IMMEDIATE (non-debounced) initial read. The
	// firstFetch guard resets with the old rule — true only when this
	// session has never seen a job (a chat switch keeps the map: job ids
	// are unique per chat, and a newly-seen running job may still nudge).
	useEffect(() => {
		firstFetchRef.current = jobStatusRef.current.size === 0;
		void fetchJobs();
	}, [fetchJobs]); // identity changes exactly on chatId
	useServerEvent("jobs-changed", (p) => {
		if (p.chatId != null && p.chatId !== chatId) return; // ours or unattributed
		if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		fetchDebounceRef.current = setTimeout(() => {
			fetchDebounceRef.current = undefined;
			fetchJobsRef.current();
		}, 250);
	});
	// Reconnect catch-up: events missed while the channel was down.
	useServerResync(() => fetchJobsRef.current());
	useEffect(
		() => () => {
			if (fetchDebounceRef.current) clearTimeout(fetchDebounceRef.current);
		},
		[],
	);

	// ── Server-initiated turn discovery (push-architecture S3, 2026-10-02) ──
	// Every turn THIS chat runs is announced on the events channel — the
	// probe→teach handoff, a job wake, another tab's send, the
	// missed-on-mount case. This replaces the retired watch loop and the
	// 1500ms fallback record poll: discovery is no longer a polling window
	// that can expire. Handlers read REFS, not closure state — events fire
	// between renders, and a ref holds the live value at event time.
	const statusRef = useRef(status);
	statusRef.current = status;
	/** Fix B (2026-10-02): turn-settled arrived for OUR OWN turn — the
	 * record is durable (endTurn fires only after persistTurn); the ready
	 * flip consumes this flag to canonize the view onto the record. See the
	 * settle effect and the turn-settled handler below. */
	const settleAnnouncedRef = useRef(false);
	useServerEvent("turn-started", (p) => {
		// Known non-issue: beginTurn emits before registerTurn in the same
		// synchronous request flow; a GET /stream inside that sub-ms window
		// gets a settled response — unwinnable by a network round-trip,
		// self-healing via the eventual turn-settled. Do not engineer around.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) return; // our OWN turn — the 409-race guard
		if (turnInFlightRef.current) return; // already attached
		attachToRunningTurn();
	});
	useServerEvent("turn-settled", (p) => {
		if (p.chatId !== chatId) return;
		if (localStreamRef.current) {
			// Our own [DONE] path owns the BUSY settle — but not a no-op (fix B,
			// 2026-10-02): the event is the record-durable guarantee (endTurn
			// fires only after persistTurn), and it reliably beats [DONE] here
			// (endTurn emits from onFinish before the response terminates). Flag
			// it; the ready flip consumes the flag and canonizes the view onto
			// the record. (If [DONE] somehow won this race instead, this branch
			// didn't run and the fully-idle branch below already synced.)
			settleAnnouncedRef.current = true;
			return;
		}
		if (turnInFlightRef.current) {
			// The attached stream's terminal frame owns the normal settle —
			// syncing HERE would swap a stale snapshot mid-stream (the
			// continuation-coalescing law, see the jobs poll above). Only
			// the error case heals: the attached stream died, and the settle
			// says persistTurn has made the record durable truth.
			if (statusRef.current === "error") {
				setTurnInFlight(false);
				clearError();
				void syncFromServer();
			}
			return;
		}
		// Fully idle — a turn we never saw (every window missed): adopt now.
		void syncFromServer();
	});
	useServerEvent("compaction-changed", (p) => {
		// The settle-kick's background summary: while it runs, sends gate
		// (the next turn's server-side ensureCompacted awaits it anyway —
		// this only keeps the affordance honest). On finish, record-changed
		// (emitted by the compaction write itself) carries the marker in.
		if (p.chatId !== chatId) return;
		setCompacting(p.running);
	});
	useServerEvent("record-changed", (p) => {
		// The silent dismissal write (A2, 2026-10-03): no turn ever ran, so
		// only the record moved. Other tabs and post-error windows adopt;
		// our OWN dismissal already rendered its optimistic append — syncing
		// here too is harmless (the adoption law swaps local ids for the
		// server's). Busy states ignore it: a running turn owns the view,
		// and the write is 409-guarded against exactly that anyway.
		if (p.chatId !== chatId) return;
		if (localStreamRef.current || turnInFlightRef.current) return;
		void syncFromServer();
	});

	const onSend = () => {
		if (pending || compacting) return;
		/* FINISH DICTATION FIRST (owner, 2026-10-01): a learner who keeps
		 * talking right through Enter must not lose the tail — stop the run,
		 * let the last finals land in the composer, then send the REF value
		 * (the flush lands via setState, invisible to this closure). */
		if (!dictation.active) {
			doSteerOrSend();
			return;
		}
		void dictation.finish().then(doSteerOrSend);
	};
	const doSend = () => {
		if (busy || pending || compacting) return;
		const t = textRef.current.trim();
		if (!t) return;
		draftRef.current = t; // the refusal flow's preserve-and-replay seam
		applyText("");
		void send({ type: "text", text: t });
	};

	/* STEER VS SEND (owner arc 2026-10-03): a send while a turn runs steers
	 * it — the quiet queue + the live agent's steering rail; the turn's own
	 * stream lands the card when pi drains it. The branch is BUSY, not
	 * turnInFlight: the own-stream case CLEARS turnInFlight (the local
	 * dedup, chat.tsx ~370), so branching there swallowed Enter entirely
	 * during our own turn (owner live report, fixed same day). busy covers
	 * own stream AND foreign/wake turns — both have a live agent by the
	 * time the send's POST resolved, so the steer lands. Idle takes the
	 * plain send; a raced settle 409s and falls back to exactly that. */
	const doSteerOrSend = () => {
		if (pending || compacting) return;
		const t = textRef.current.trim();
		if (!t) return;
		if (busy) {
			applyText("");
			void steer(t);
			return;
		}
		doSend();
	};

	const streamingDiagram = useMemo(
		() => activeStreamingDiagram(nativeMessages, busy),
		[nativeMessages, busy],
	);
	const activeProblemDiagram = useMemo(() => {
		if (!activeProblem) return undefined;
		for (let mi = messages.length - 1; mi >= 0; mi--) {
			for (const part of messages[mi]!.parts) {
				if (
					part.type === "tool-problem" &&
					part.toolCallId === activeProblem.toolCallId &&
					typeof part.diagram === "string"
				) {
					return part.diagram;
				}
			}
		}
		return undefined;
	}, [messages, activeProblem]);

	const chatActionsValue = useMemo(
		() => ({
			chatId,
			syncFromServer,
			sendText: (t: string) => {
				void send({ type: "text", text: t });
			},
			openSetup: () => setSetupOpen(true),
		}),
		[chatId, syncFromServer, send],
	);
	const sessionMermaidValue = useMemo(
		() => ({
			openMermaid: setMermaidFocus,
			openFigure: (svg: string, inverted: boolean, opts?: { themed?: boolean }) =>
				setFigureFocus({ svg, inverted, themed: opts?.themed }),
		}),
		[],
	);

	return (
		<ChatActionsContext.Provider value={chatActionsValue}>
		<SessionMermaidContext.Provider value={sessionMermaidValue}>
		<JobsContext.Provider value={jobs}>
		{/* The session surface: the transcript column (header + scroller) and
		    the plan-tree panel as full-height SIBLINGS — the panel spans top to
		    bottom exactly like the left sidebar, and the header (name + phase
		    chip) spans from the left sidebar's edge to the panel's edge. The
		    dock overlays the column bottom (outside the scroller); a spacer in
		    the transcript reserves its height. */}
		<div className="flex h-dvh">
			<div className="flex min-w-0 flex-1 flex-col">
				{/* The top bar is its own block (owner, top-fade round 4): in flow
				    above the scroller on the plain page background — no gradient. Its
				    bottom outline (border-b border-border) matches the one that
				    separates the left sidebar — same width, same color (owner, r5).
				    h-15 (60px), not py-2: the toggle (a size-9 icon button) renders
				    only while the sidebar is CLOSED — an auto-height row would
				    collapse when it disappears and slide the title + chip up.
				    60px is an ALIGNMENT, not just a size: it equals the sidebar's
				    LH wordmark band, so the header's border-b continues that
				    band's bottom edge as one line across the app (owner, round 6). */}
				<TopBar
					// While renaming the bar is NOT a drag surface: app-region:drag
					// would eat the mousedown, so click-to-escape (below) could
					// never fire. Rename mode is interactive mode (owner ask) —
					// TopBar's one escape hatch.
					drag={!renaming}
					railed={planSteps !== null}
					onMouseDown={(e) => {
						// Escape hitbox: any mousedown outside the input itself blurs
						// it, running the existing onBlur commit path. The input is
						// shrink-to-fit (field-sizing), so the rest of the bar is
						// this spacer + inert chips — all click-to-exit (owner ask).
						if (renaming && e.target !== titleInputRef.current) titleInputRef.current?.blur();
					}}
				>
					{renaming ? (
						<>
							<input
								ref={titleInputRef}
								value={titleDraft}
								onChange={(e) => setTitleDraft(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") void commitRename(titleDraft);
									// stopPropagation claims the Esc (keyboard wave A):
									// closing rename must not also abort a turn.
									else if (e.key === "Escape") {
										e.stopPropagation();
										setRenaming(false);
									}
								}}
								onBlur={() => void commitRename(titleDraft)}
								spellCheck={false}
								aria-label="Session title"
								title="Rename this session"
								className="lh-no-drag min-w-[8ch] max-w-[70%] shrink-0 bg-transparent rounded-md px-1.5 py-1 font-ui text-[15px] font-medium caret-current outline-none [field-sizing:content]"
							/>
							{/* flex-1 spacer during rename too, so the chips stay at
							    the right edge; clicks here commit via the header
							    mousedown handler. */}
							<div className="min-w-4 flex-1" aria-hidden="true" />
						</>
					) : (
					<>
						<SessionClassKindTile chatId={chatId} variant={sessionDisplay({ title: titleText, kind }).variant} className="ml-1 size-6" />
						<Hint
							// F2 renames (registry) — surfaced on the hover.
							label="Rename session"
							action="rename-session"
							side="bottom"
						>
<button
							type="button"
														onClick={() => {
								setTitleDraft(titleText);
								setRenaming(true);
							}}
							title={titleText}
							className="lh-no-drag min-w-4 shrink cursor-text truncate rounded-md px-1.5 py-1 text-left font-ui text-base font-bold transition-colors hover:bg-accent"
						>
							{sessionDisplay({ title: titleText, kind }).name}
							</button>
						</Hint>
					{warmingUp ? (
						<span
							data-testid="phase-chip"
							data-phase="warmup"
							className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-[13px] text-muted-foreground"
						>
							<RepeatIcon aria-hidden="true" className="size-3" />
							Warm-up {reviewProgress.done}/{reviewProgress.total}
						</span>
					) : kind === "study" ? (
						<span
							data-testid="phase-chip"
							data-phase="study"
							aria-hidden="true"
							className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-[13px] text-muted-foreground"
						>
							<DumbbellIcon className="size-3" />
							Study
						</span>
					) : kind === "practice" ? (
						<span
							data-testid="phase-chip"
							data-phase="practice"
							aria-hidden="true"
							className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-[13px] text-muted-foreground"
						>
							<DumbbellIcon className="size-3" />
							Practice
						</span>
					) : kind === "review" ? (
						<span
							data-testid="phase-chip"
							data-phase="review"
							className="pointer-events-none flex shrink-0 select-none items-center gap-1.5 text-[13px] text-muted-foreground"
						>
							<RepeatIcon aria-hidden="true" className="size-3" />
							Review {reviewProgress.done}/{reviewProgress.total}
						</span>
					) : (
						<PhaseChip phase={phases.at(-1) ?? "probe"} step={planStepOf(planSteps)} />
					)}
							{/* flex-1 spacer: keeps the chips at the right edge AND stays a
							    drag surface (no carve-out) — the freed bar is grippable. */}
							<div className="min-w-4 flex-1" aria-hidden="true" />
					</>
					)}
					{sessionTimer && kind !== "study" && <SessionTimerChip budget={sessionTimer.budget} spent={sessionTimer.spent} />}
					{/* Finish and recap (redesign wave): one click asks the tutor to
					    close the session well, so stopping is an ending. */}
					{/* The plan chip (owner, plan-placement round): session-level
					    structure beside the phase chip — access to the full-DAG popup
					    at every width; the marginalia is the wide-screen glance view. */}
					{/* The extraction ring (owner-locked redesign, 2026-09-24): fills
					    with uncovered vs the chunk threshold, pulses while a run is in
					    flight, vanishes when the graph is off. Click → the exact
					    numbers. Before the phase label — the chips cluster right. */}
					{/* Practice (owner, 2026-10-04): the coverage ring hides —
				    practice never extracts, so an ever-filling ring with no
				    run behind it would lie. */}
					{kind === "teach" && <CoverageRing chatId={chatId} refreshKey={coverageTick} />}
					<Hint label="Open a saved PDF or note side-by-side" side="bottom">
						<button
							type="button"
							data-testid="source-toggle"
							aria-pressed={sourceOpen}
							onClick={(e) => {
								blurAfterPointerClick(e);
								setSourceOpen((v) => !v);
							}}
							className={`lh-no-drag flex h-7.5 shrink-0 cursor-pointer items-center gap-1.75 rounded-lg px-2.75 text-[13.5px] font-semibold transition-colors ${
								sourceOpen
									? "bg-accent text-foreground"
									: "text-foreground/82 hover:bg-ink-soft hover:text-foreground"
							}`}
						>
							<BookOpenIcon className="size-3.5 text-muted-foreground" aria-hidden />
							Source
						</button>
					</Hint>
					{planTree && (
						<Hint label="Open the full plan" side="bottom">
<button
							type="button"
							data-testid="plan-chip"
							onClick={(e) => {
								blurAfterPointerClick(e);
								setPlanOpen(true);
							}}
							className="lh-no-drag flex h-7.5 shrink-0 cursor-pointer items-center gap-1.75 rounded-lg px-2.75 text-[13.5px] font-semibold text-foreground/82 transition-colors hover:bg-ink-soft hover:text-foreground"
						>
							<WaypointsIcon className="size-3.5 text-muted-foreground" aria-hidden />
							Plan
						</button>
</Hint>
					)}
					{kind !== "review" && kind !== "study" && messages.length > 0 && (
						<button
							type="button"
							data-testid="finish-recap"
							disabled={busy}
							onClick={(e) => {
								blurAfterPointerClick(e);
								void send({ type: "text", text: RECAP_PROMPT });
							}}
							className="flex h-7.5 shrink-0 items-center gap-1.75 rounded-lg border border-border bg-card px-2.75 text-[13.5px] font-semibold text-foreground transition-colors hover:bg-ink-soft disabled:opacity-40"
						>
							<FlagIcon className="size-3.5 text-muted-foreground" aria-hidden />
							Finish and recap
						</button>
					)}
					{/* Practice sessions: no phase arc — a quiet Practice tag
					    instead of the phase chip. */}
				</TopBar>
				<StudyFlowStrip chatId={chatId} kind={kind} warmingUp={warmingUp} />
				{lessonSections.length > 0 && (
					<LessonStateStrip
						sections={lessonSections}
						totalPlanNodes={planTree?.nodes.length ?? lessonSections.length}
						viewMode={lessonViewMode}
						onViewModeChange={setLessonViewMode}
						collapsed={collapsedSections}
						onCollapseCovered={collapseCoveredSections}
						onExpandAll={expandAllSections}
						onJumpToSection={jumpToSection}
					/>
				)}
				{planSteps && <PlanProgressLine value={railProgress(planSteps)} />}

				<SessionFind scopeRef={sessionFindScopeRef} scrollContextRef={scrollContextRef} />
				<div ref={sessionFindScopeRef} className="relative flex min-h-0 flex-1">
				<Conversation className="h-full min-w-0 flex-1" initial="instant" contextRef={scrollContextRef}>
					<SessionMessageNavigation />
					<ConversationContent className="min-h-full gap-0 p-0">
						<div ref={transcriptRootRef} data-session-find-root="" className={`${COLUMN} flex flex-1 flex-col gap-4 pt-4`}>
							<SectionQuotePopover
								containerRef={transcriptRootRef}
								sections={lessonSections}
								enabled={isTextbookActive}
								onQuote={insertSourceQuote}
							/>
							{messages.length === 0 && !busy && (
								<ConversationEmptyState
									title="New session"
									description="The teacher will open by probing what you already know."
								/>
							)}

							{messages.map((m, mi) => {
								const startSection = sectionStartByIndex.get(mi);
								const enclosingSection = sectionByMessageIndex.get(mi);
								const isSectionEnd = enclosingSection ? mi === enclosingSection.endIndex : false;
								const distilled = enclosingSection ? distilledByNode.get(enclosingSection.nodeId) : undefined;
								const isMasteredTextbook = isTextbookActive && enclosingSection?.status === "visited";
								const archiveOpen = enclosingSection ? expandedArchives.has(enclosingSection.nodeId) : false;
								const isDiagnosticCard = m.parts.some((p) => p.type === "data-diagnostic-context");
								const isProbeRow = Boolean(
									isTextbookActive && probeSpan && mi >= probeSpan.startIndex && mi <= probeSpan.endIndex,
								);
								const hideInProbe = isProbeRow && !probeOpen && !isDiagnosticCard;

								if (!isTextbookActive && enclosingSection && collapsedSections.has(enclosingSection.nodeId)) {
									return startSection ? (
										<SectionHeader
											key={`sec-${startSection.nodeId}`}
											section={startSection}
											viewMode="transcript"
											collapsed={true}
											onToggle={() => toggleSection(startSection.nodeId)}
										/>
									) : null;
								}

								const isStructuralMarker =
									m.role === "user" &&
									(isSubagentSteer(m) ||
										m.parts.some(
											(p) =>
												p.type === "data-diagnostic-context" ||
												p.type === "data-graph-context" ||
												p.type === "data-phase-divider",
										));
								const hideBodyInTextbook =
									hideInProbe ||
									(isMasteredTextbook &&
										!archiveOpen &&
										((m.role === "user" && !isStructuralMarker) ||
											(m.role === "assistant" && !m.parts.some(isExpositionPart))));

								return (
									<Fragment key={m.id || `m-${mi}`}>
										{isTextbookActive && probeSpan && mi === probeSpan.startIndex && (
											<OpeningProbeDisclosure
												count={probeSpan.count}
												open={probeOpen}
												onToggle={() => setProbeOpen((o) => !o)}
											/>
										)}
										{startSection && (
											<>
												<SectionHeader
													section={startSection}
													viewMode={isTextbookActive ? "textbook" : "transcript"}
													collapsed={false}
													hasNote={Boolean(sectionNotes[startSection.nodeId]?.trim())}
													noteOpen={editingNoteNodeId === startSection.nodeId}
													onToggle={() => toggleSection(startSection.nodeId)}
													onToggleNote={
														isTextbookActive
															? () =>
																	setEditingNoteNodeId((cur) =>
																		cur === startSection.nodeId ? null : startSection.nodeId,
																	)
															: undefined
													}
												/>
												{isTextbookActive && (
													<SectionMarginNote
														nodeId={startSection.nodeId}
														value={sectionNotes[startSection.nodeId] ?? ""}
														editing={editingNoteNodeId === startSection.nodeId}
														onStartEdit={() => setEditingNoteNodeId(startSection.nodeId)}
														onSave={(next) => void saveSectionNote(startSection.nodeId, next)}
														onCancel={() => setEditingNoteNodeId(null)}
													/>
												)}
											</>
										)}
										{hideBodyInTextbook ? null : (
										<div data-textbook-section={isTextbookActive && enclosingSection ? enclosingSection.nodeId : undefined}>
										{m.role === "user" && isSubagentSteer(m) ? (
									// Sub-agent delivery (wake-pipeline steer): NO message bubble — the
									// artifact card sits in the transcript column directly, full width
									// and centered like the teacher's artifacts (contracts.ts "THE ASYNC
									// PROTOCOL" §4). Key fallback: legacy transcripts (pre id-hygiene)
									// can still hold empty ids — the index keeps keys unique for them.
									<SubagentSteerCard key={m.id || `m-${mi}`} message={m} />
								) : m.role === "user" && m.parts.some((p) => p.type === "data-probe-handoff") ? (
								// The probe→teach handoff wake (custom-message scheme): the
								// PLANNING DIVIDER IS the seam (owner ruling 2026-09-26 — it
								// replaced the "Preparing your plan…" system line; the marker
								// renders in the right spot by record construction, so the old
								// fold-based divider — which floated to the transcript top once
								// Wave D grouping merged the whole probe into one giant
								// assistant group — is gone). Never a user bubble: the wake is
								// scaffolding; the model-facing instruction lives in the adapter.
								<PhaseDivider key={m.id || `m-${mi}`} phase="plan" />
							) : m.role === "user" && m.parts.length > 0 && m.parts.every((p) => p.type.startsWith("data-")) ? (
								// Marker cards (custom messages, 2026-10-04): user-side
								// scaffolding — the graph-context pick, the practice
								// thinking trace — render as cards in the transcript
								// column directly, NO chat bubble (the subagent-steer
								// precedent). The user branch below renders text only;
								// without this hoist a data-only message read as an
								// EMPTY bubble (owner report, 2026-10-04).
								<Fragment key={m.id || `m-${mi}`}>
									{m.parts.map((part, pi) => {
										switch (part.type) {
											case "data-graph-context":
												return <GraphContextCard key={pi} data={part.data as GraphContextData} />;
											case "data-diagnostic-context":
												return <DiagnosticContextCard key={pi} data={part.data as DiagnosticContextData} />;
											case "data-review-context":
												return <ReviewContextCard key={pi} data={part.data as ReviewContextData} outcomes={reviewProgress.outcomes} />;
											case "data-warmup-done":
												return <WarmupDoneDivider key={pi} data={part.data as WarmupDoneData} />;
											case "data-compaction":
												return <CompactionMomentDivider key={pi} data={part.data as CompactionDividerData} />;
											case "data-compaction-cut":
												return <CompactionCutDivider key={pi} data={part.data as CompactionDividerData} />;
											case "data-practice-thinking":
												return <ThinkingCard key={pi} data={part.data as PracticeThinkingData} />;
											case "data-study-problem": {
												const pid = (part.data as { problemId?: string } | null)?.problemId;
												const entry = pid ? studyView?.problems.find((p) => p.id === pid) : undefined;
												if (!entry) return null;
												const isLatest = studyView?.problems.at(-1)?.id === entry.id;
												return (
													<div key={pi} className="my-2">
														<StudyProblemCard
															entry={entry}
															isLatest={isLatest}
															busyAction={studyBusy}
															onSaveAnswers={handleSaveStudyAnswers}
															onSolve={handleSolveStudy}
															onNext={handleNextStudy}
															onRetry={handleRetryStudy}
														/>
													</div>
												);
											}
											case "data-practice-next":
												// The learner's move-on signal (owner round 16): a compact
												// centered mono-caps line — chrome, the dismissal register.
												return (
													<div
														key={pi}
														data-testid="practice-next-line"
														className="my-4 flex items-center justify-center gap-1.5 font-ui text-xs font-medium text-muted-foreground"
													>
														<ArrowRightIcon className="size-3" />
														Next problem
													</div>
												);
											default:
												return null;
										}
									})}
								</Fragment>
							) : (
									<div key={m.id || `m-${mi}`} data-role={m.role} className="lh-msg group flex flex-col gap-4">
									{/* THE INFERRED TEACH SEAM (owner ruling 2026-09-26, the verdict
									death): teaching begins where the FIRST nodeId-tagged quiz is
									posed — the fold (phaseTimeline, the same derivation the phase chip
									reads) flips to teach exactly AT this assistant group. STEP-LEVEL
									since owner round 8 (2026-10-05 — the stacked-dividers bug): the
									plan presentation often lives in the SAME message, an earlier
									provider step than the quiz call, and the old message-level seam
									drew this divider before the plan too (Planning and Teaching
									stacked back-to-back, nothing between). teachStepIndex finds the
									step boundary governing the flip call: -1 = the message's first
									step → prepend before the whole block (this branch); a later
									index → the divider renders AT that part boundary in the loop
									below (replacing the plain step hairline — a labeled phase rule
									supersedes it). The boundary check (this index flips, the
									previous didn't) still guarantees exactly ONE divider per session.
									PREPENDED, never a replacement branch: the teach group is a real
									message with content — a replacement ternary swallowed the entire
									first lesson block (the Lacan session, 2026-09-27). */}
									{m.role === "assistant" &&
									mi > 0 &&
									phases[mi] === "teach" &&
									phases[mi - 1] !== "teach" &&
									teachStepIndex(m.parts) === -1 ? (
										<PhaseDivider key={`teach-${m.id || `m-${mi}`}`} phase="teach" />
									) : null}
									{m.role === "user" ? (
										/* THE DOCUMENT ROW (owner round, 2026-10-05): no right-aligned
										    bubble — the transcript reads as a document. User text is a
										    full-width quote block: muted "You" label, muted rail,
										    FULL-opacity text (learner words are content, not whisper).
										    Distinguished from user thinking at a glance: thinking is
										    collapsed + 50% italic; this is upright and present.
										    User text renders plain — the model's LaTeX pipeline is not
										    applied to learner-authored text ($ stays $, no surprises).
										    Rendered WITHOUT the Message wrapper — that is the bubble. */
											<div
										data-testid="user-message"
										/* THE LEARNER'S BUBBLE (redesign follow-up, owner 2026-10-27):
										    the old full-width grey band with a rail and a tiny "You"
										    label read as a log line. The learner's words now sit in a
										    rounded bubble on the right, in the prose font, so the
										    transcript reads as a conversation: tutor on the left as
										    open prose, learner on the right. User text renders plain —
										    the model's LaTeX pipeline is not applied to learner text. */
										className="my-1.5 ml-auto w-fit max-w-[80%] rounded-lg bg-accent/80 px-3 py-1.5"
									>
												<span className="sr-only">You: </span>
												<div className="whitespace-pre-wrap font-ui text-[15px] leading-relaxed text-foreground">
													{m.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n")}
												</div>
											</div>
									) : (
									<Message from="assistant" className="max-w-full">
									<MessageContent className="w-full">
											{m.parts.map((part, pi) => {
												if (isMasteredTextbook && !archiveOpen && !isExpositionPart(part)) return null;
												const isLastPart = mi === messages.length - 1 && pi === m.parts.length - 1;
												const thinking = cachedThinkingGroup(m.parts);
												// The step boundary where teaching begins (round 8): when
												// the teach flip happens in a LATER step, its PhaseDivider
												// replaces this boundary's plain hairline.
												const teachBoundary =
													m.role === "assistant" &&
													mi > 0 &&
													phases[mi] === "teach" &&
													phases[mi - 1] !== "teach" &&
													teachStepIndex(m.parts) === pi;
												// A tool call that errored BACK TO THE AGENT (validation
												// failure, malformed args) is invisible work — the agent
												// reads the error and retries. Owner ruling 2026-09-26:
												// surface the retry loop as one quiet line, any tool,
												// instead of silence (question tools used to render null,
												// so a flailing quiz loop read as a stall). Aborts are
												// terminal — nothing retries — so they stay silent.
												if (
													part.state === "output-error" &&
													part.type.startsWith("tool-") &&
													part.errorText !== "Operation aborted"
												) {
													return (
														<SystemLine key={`retry-${pi}`} testId="tool-retry">
															Retrying…
														</SystemLine>
													);
												}
												switch (part.type) {
													case "text": {
														const sourceId = textPartMessageId(part.id);
														const anchor = sourceId && sourceTextParts.get(sourceId) === part.id ? messageAnchorId(sourceId) : undefined;
														return (
															<div key={part.id || pi} id={anchor} data-source-message-id={sourceId ?? undefined} className="lh-source-passage">
																<MessageResponse>{(part.id ? citedTexts.get(part.id) : undefined) ?? part.text}</MessageResponse>
															</div>
														);
													}
													case "reasoning":
														// One block per reply (owner, feed redesign 2026-11-01):
														// the FIRST reasoning part renders every thought of the
														// reply; the later ones fold into it.
														if (pi !== thinking.first) return null;
														return (
															<ThinkingGroup
																key={pi}
																texts={thinking.texts}
																isStreaming={status === "streaming" && mi === messages.length - 1 && m.parts.at(-1)?.type === "reasoning"}
															/>
														);
													case "step-start":
														if (teachBoundary)
															return <PhaseDivider key={`teach-step-${pi}`} phase="teach" />;
														// No hairline between steps any more: with the thinking
														// grouped, a reply reads as one continuous answer.
														return null;
													case "data-plan-block":
														// The plan in the chat (wave 4): a frozen snapshot
														// block — rendered as carried, never re-derived.
														return (
															<PlanBlock
																key={pi}
																data={part.data as PlanBlockData}
																onOpen={() => setPlanOpen(true)}
															/>
														);
													case "data-diagram":
														return (
															<DiagramFigure
																key={part.id || pi}
																svg={(part.data as { svg: string }).svg}
															/>
														);
													case "tool-quiz":
													case "tool-probe":
													case "tool-review":
													case "tool-review_recall":
													case "tool-ask_user_question":
													case "tool-explain":
													case "tool-recall": {
														// Pending/streaming questions live in the dock, not the
														// transcript; answered ones render as graded records.
														// Side threads (2026-11-15): the link sits BEFORE
														// the answered card. The learner asked while the
														// question was open, so the exchange came first.
														const callId = part.toolCallId ?? "";
														const sideTalk = (
															<SideThreadLink
																key={`aside-${pi}`}
																asides={asides.filter((a) => a.questionCallId === callId)}
																pending={asideInFlight && asideInFlight.questionCallId === callId ? asideInFlight : null}
																open={threadFor === callId}
																onOpen={() => setThreadFor((cur) => (cur === callId ? null : callId))}
															/>
														);
														if (part.state === "output-available") {
															return (
																<Fragment key={pi}>
																	{sideTalk}
																	<AnsweredCard
																		answer={part.output as QuestionAnswerData}
																		input={part.input}
																		label={kind !== "review" && part.type === "tool-review" ? "Warm-up" : undefined}
																		diagram={typeof part.diagram === "string" ? part.diagram : undefined}
																	/>
																</Fragment>
															);
														}
														return sideTalk;
													}
													default: {
														// A tool call being WRITTEN (owner, streaming round 2026-10-01):
														// input-streaming spans the whole execution, and the live card —
														// spinner + shimmered activity label, the input watchable on expand
														// — replaces the retired transcript bottom line. On settling, the
														// registry's card takes over below.
														if (part.type.startsWith("tool-") && part.state === "input-streaming") {
															return <LiveToolCard key={pi} part={part as ArtifactPartProps["part"]} />;
														}
														// Artifact extension point (contracts.ts): job
														// parts and future artifacts render via the
														// registry — add renderers there, not here.
														if (part.type.startsWith("tool-")) {
															const Renderer = artifactRenderers[part.type.slice("tool-".length)];
															if (Renderer) return <Renderer key={pi} part={part as ArtifactPartProps["part"]} />;
														}
														return null;
													}
												}
											})}
										</MessageContent>
										{!(busy && mi === messages.length - 1) && !(isMasteredTextbook && !archiveOpen) && (
											<ReplyActions
												parts={m.parts}
												onRetry={canRetry && mi === messages.length - 1 ? retryLast : undefined}
												onRegenerate={!busy && !compacting && m.id ? () => requestRegenerate(m.id, mi) : undefined}
											/>
										)}
									</Message>
									)}
								</div>
									)}
										</div>
										)}
										{isMasteredTextbook && isSectionEnd && distilled && enclosingSection && (
											<div className="space-y-2 pb-1">
												<SectionTrapCallout traps={distilled.traps} />
												<DialogueArchiveToggle
													nodeId={enclosingSection.nodeId}
													distilled={distilled}
													open={archiveOpen}
													onToggle={() => toggleArchive(enclosingSection.nodeId)}
												/>
											</div>
										)}
									</Fragment>
								);
							})}

							{/* THE placeholder, ACTION-gated (owner, optimistic round
							    3, 2026-10-02): spinner + shimmered Thinking… from the
							    instant of any action that produces tokens — send,
							    answer, session start, reattach (status flips to
							    submitted SYNCHRONOUSLY with the action) — until the
							    turn's first APPLIED event, where the stream takes over
							    with the same look: an arrived-but-empty message renders
							    the thinking ROW (view.ts projects one empty reasoning
							    part), so submitted ⟺ placeholder and streaming ⟺ a
							    rendered row, mutually exclusive by construction.
							    Protocol events (agent_start) apply nothing and release
							    nothing — the placeholder covers the whole
							    provider-connect gap. turnInFlight: the same state
							    entered by external discovery (wake) / the poll
							    fallback. Never collapsible itself. */}
							{/* Compaction (owner round 15): the same register as the
						    thinking placeholder — a visible session-wide state while
						    the summarizer holds the model gate. Mutually exclusive with
						    the THINKING placeholder by construction (the gate sits
						    BEFORE beginTurn; the settle kick runs after endTurn). */}
							{compacting && (
								<span className="flex items-center gap-2 font-ui text-xs font-medium text-muted-foreground">
									<BrailleSpinner label="Compacting context" />
									<Shimmer duration={1}>Compacting context…</Shimmer>
								</span>
							)}
							{(status === "submitted" || turnInFlight) && <ThinkingIndicator className="py-1" />}
							{error && (
								<div className="flex items-center gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2 text-sm">
									<span className="min-w-0 flex-1">Something went wrong: {error.message}</span>
									{canRetry && (
										<button
											type="button"
											data-testid="chat-error-retry"
											onClick={retryLast}
											className="shrink-0 rounded-md px-2 py-1 font-medium underline-offset-2 hover:underline"
										>
											Try again
										</button>
									)}
								</div>
							)}
						</div>

						{/* The dock's reserved tail (DockOverlay reports its height):
						    keeps at-rest transcript content scrolling fully clear of
						    the overlay — the flow-space replacement for the old
						    sticky dock. Zero only pre-measurement (the first layout
						    effect reports before paint). */}
						<div ref={dockSpacerRef} aria-hidden data-testid="dock-spacer" style={{ height: 208 }} />
				</ConversationContent>
				{/* The dock: an overlay sibling of the scroller (the
				    use-stick-to-bottom pattern). The scroll-down button lives
				    INSIDE the overlay now (owner refinement round, 2026-09-24):
				    anchored to the dock block's top edge, so it rides every
				    height morph (typing, a question growing the band, the
				    fold) and NEVER overlaps the composer. */}
				<DockOverlay
					pending={pending}
					practice={activeProblem}
					streamingDiagram={streamingDiagram}
					practiceDiagram={activeProblemDiagram}
					compactionRunning={compacting}
					onSubmitThinking={submitThinking}
					chatId={chatId}
					plan={hasPlan ? <PlanMarginalia messages={messages} /> : undefined}
					onOpenPlan={() => setPlanOpen(true)}
					requiresReveal={requiresReveal}
					onReadingThinking={applyReadingThinking}
					phase={phases.at(-1) ?? "probe"}
					turns={turns}
					contextTokens={contextTokens}
					pricing={pricing}
					onReserve={setDockReserve}
					dictationSlot={<DictationBar dictation={dictation} flat />}
					dictationCancel={dictation.cancel}
					queuedSteers={visibleQueuedSteers(steerQueue, nativeMessages)}
					asideSlot={
						pending && threadFor !== pending.toolCallId ? (
							<AsideBar
								onAsk={(t) => void askAside(t)}
								disabled={compacting}
								busy={asideInFlight !== null && !asideInFlight.error}
							/>
						) : undefined
					}
					warmup={
						warmingUp
							? {
									step: Math.min(reviewProgress.done + 1, reviewProgress.total),
									total: reviewProgress.total,
									onSkip: () => confirmAbort("question"),
								}
							: undefined
					}
					setupCta={
						zeroKeys ? (
							<ZeroKeysPill onOpen={() => setSetupOpen(true)} />
						) : (
							!configured && (
								<div className="pointer-events-auto mb-2 flex justify-center">
									<button
										type="button"
										data-testid="setup-cta"
										onClick={() => setSetupOpen(true)}
										className="rounded-sm border border-border bg-card px-3 py-1.5 font-ui text-xs text-foreground transition-colors hover:border-muted-foreground/50 hover:bg-accent cursor-pointer"
									>
										Set up your models
									</button>
								</div>
							)
						)
					}
					composer={
						<ComposerHost
							textRef={textRef}
							setterRef={composerSetRef}
							// Stop aborts ANY in-flight turn (stream-reattach wave): the
							// square renders while a reattached/wake turn runs too — the
							// abort channel kills it server-side; stop() alone would
							// only detach our view.
							busy={busy}
							onChange={applyText}
							inputRef={composerInputRef}
							onSend={onSend}
							onStop={abortInFlightTurn}
							canSend={canSend}
							onEscape={dictation.active ? dictation.cancel : undefined}
							// The pause affordance (owner round 16): the placeholder
							// IS the hint — empty state, exactly where Enter-on-empty
							// applies.
							nextProblem={nextReady}
							onNext={sendNext}
							placeholder={nextReady ? "Ask anything, or press Enter for the next one." : undefined}
						/>
					}
					onSubmitAnswer={(output) => {
						if (!pending) return;
						// THE ANSWER IS THE QUESTION CALL'S TOOL RESULT (fork 1, owner
						// 2026-09-26): one input event, one turn — the hook appends
						// the optimistic graded result (the AnsweredCard shows at
						// once) and the server's write-ahead persists it before the
						// turn; the teacher's reaction streams below it. Dismissals
						// ride the same callback (QuestionAnswerData.dismissed). The
						// reading-thinking draft rides along (owner 2026-10-03) — the
						// check answer is its only carrier.
						const reading = readingThinkingRef.current.trim() || undefined;
						clearReadingThinking();
						submitAnswer(pending.tool, pending.toolCallId, reading ? { ...output, readingThinking: reading } : output);
					}}
				/>
				</Conversation>
				{/* The source reader docks on the RIGHT of the chat (owner,
				    2026-11-20), easing in/out; a side thread stays outermost. */}
				<SourceSplit
					open={sourceOpen}
					initialNoteId={sourceNoteId}
					onQuote={insertSourceQuote}
					onClose={() => setSourceOpen(false)}
				/>
				{threadFor && (
					<SideThreadPanel
						key={threadFor}
						question={questionTextOf(
							pending?.toolCallId === threadFor
								? pending.input
								: messages
										.flatMap((m) => m.parts)
										.find((p) => (p as { toolCallId?: string }).toolCallId === threadFor)?.input,
						)}
						open={pending?.toolCallId === threadFor}
						asides={asides.filter((a) => a.questionCallId === threadFor)}
						pending={asideInFlight && asideInFlight.questionCallId === threadFor ? asideInFlight : null}
						onRetry={asideInFlight?.error ? () => void askAside(asideInFlight.text, asideInFlight.id) : undefined}
						onAsk={(t) => void askAside(t)}
						onClose={() => setThreadFor(null)}
						disabled={compacting}
					/>
				)}

				{/* The session-scoped focuses (chrome-melt wave, 2026-09-19): mounted
				    INSIDE the session area — absolute inset-0 siblings of the scroller,
				    so they own the area below the drag bar, right of the sidebar, and
				    the top bar stays sharp + draggable while a focus is open. */}
				{mermaidFocus !== null && (
					<MermaidOverlay chart={mermaidFocus} onClose={() => setMermaidFocus(null)} />
				)}
				{figureFocus !== null && (
					<MermaidOverlay
						svg={figureFocus.svg}
						inverted={figureFocus.inverted}
						themed={figureFocus.themed}
						onClose={() => setFigureFocus(null)}
					/>
				)}
				{planOpen && <PlanPopup messages={messages} onClose={() => setPlanOpen(false)} />}
				<AbortTurnDialog mode={abortAsk} onClose={() => setAbortAsk(null)} onConfirm={confirmAbort} busy={busy} />
				<RegenerateDialog
					open={regenerateTarget !== null}
					onClose={() => setRegenerateTarget(null)}
					onConfirm={() => {
						const t = regenerateTarget;
						setRegenerateTarget(null);
						if (t) runRegenerate(t.messageId);
					}}
				/>
				</div>
			</div>
			{planSteps && <PlanRail steps={planSteps} onOpenPlan={() => setPlanOpen(true)} onSelectStep={jumpToSection} />}
		</div>
		</JobsContext.Provider>
		</SessionMermaidContext.Provider>
		{/* The BYOK setup flow (owner, 2026-09-22): one mount serves the
		    persistent CTA, the refused-send interception, and the job cards'
		    deep-link. Save keeps the draft in the composer — it never sends
		    (owner ruling 2026-10-09); Esc also keeps it (the dialog is
		    closable by design — the gate is the server, not this modal). */}
		<SetupDialog
			open={setupOpen}
			onClose={() => setSetupOpen(false)}
			onDone={() => {
				setSetupOpen(false);
				setConfigured(true);
				// Save only saves (owner ruling 2026-10-09): the draft went
				// home into the composer at refusal time and STAYS there —
				// the learner sends it themselves.
			}}
		/>
		</ChatActionsContext.Provider>
	);
}

/**
 * The floating blob: ONE persistent shell, OVERLAID at the bottom of the
 * column (absolute — a sibling of the scroller, the use-stick-to-bottom
 * pattern; it replaced the old in-flow sticky dock, which died of the
 * fold-latency problem below). Contents swap between the chat composer and
 * the question dock; shell height morphs between variants (WAAPI, quick). A
 * spacer at the end of the transcript (rendered by ChatView from onReserve
 * reports) holds the dock's flow-space, so at-rest content scrolls fully
 * clear of the overlay.
 *
 * Why an overlay (owner, scroll round 1): an in-flow dock IS scroll geometry
 * — folding it shrinks the scroll content, so the fold had to wait until the
 * learner was a full dock-height past the bottom (any closer and the browser
 * clamp pinned them back, re-expanding the box: the oscillation). Decoupled
 * from the flow, the fold is VISUAL ONLY: it fires as soon as the learner
 * leaves the bottom, and the reserved tail only ever GROWS while a question
 * is open (a shrinking tail would reintroduce the clamp).
 *
 * Collapse: scroll up past COLLAPSE_DIST and the dock folds into a slim bar;
 * click it (or scroll back to the bottom) to re-expand. The question form
 * stays MOUNTED while collapsed (hidden, not unmounted) so a half-made
 * selection survives.
 */
/**
 * How a teach-phase question arrives (owner ruling, 2026-09-25): collapsed
 * behind the reveal button when it follows the composer — the learner
 * reads the teaching first — but OPEN when it follows another question
 * (a queued parallel check): the reading already happened, so there is
 * nothing left to wait for and the scroll height it already had is the
 * honest height.
 */
/** The layered-Esc ruling (owner, 2026-10-04): an open overlay claims Esc —
 *  closing itself — before the abort chain may open its confirm. A mermaid
 *  focus, the plan popup, or the setup dialog over a pending question must
 *  close the OVERLAY, never dismiss the question underneath. Priority is
 *  stacking order: the abort confirm (topmost, claims via its own dialog),
 *  then the session overlays (mermaid paints above plan — later in DOM),
 *  then setup (self-closing — the gate only must not fire), then the
 *  2026-10-02 abort chain proper (question before turn). */
export type EscAbortTarget = "mermaid" | "plan" | "setup" | "question" | "problem" | "turn" | null;
	/**
 * Does the ?prompt topic still owe its first send? The gate is "no real
 * conversation yet" (no user/assistant message) — NOT emptiness: a
 * session started with map picks carries a graph-context MARKER as
 * message[0], and that scaffolding must never swallow the first send
 * (owner report, 2026-10-04: the turn went dead behind it — the old
 * `length === 0` check saw the marker and refused to fire).
 */
export function initialPromptOwed(messages: readonly { role: string }[], prompt: string | undefined): boolean {
	if (!prompt) return false;
	return !messages.some((m) => m.role === "user" || m.role === "assistant");
}

export function escAbortTarget(s: {
	abortAsk: boolean;
	mermaidFocus: boolean;
	planOpen: boolean;
	setupOpen: boolean;
	pending: boolean;
	/** An active practice problem (practice sessions, 2026-10-04): Esc
	 *  opens the discard confirm — below a pending question (the two
	 *  never coexist, but the layering stays strict), above the turn
	 *  abort (a live turn can be running BEHIND an idle problem only in
	 *  teaching sessions — practice problems end their pose turns). */
	problem: boolean;
	busy: boolean;
}): EscAbortTarget {
	if (s.abortAsk) return null; // the popup's own Esc — claimed by the dialog
	if (s.mermaidFocus) return "mermaid";
	if (s.planOpen) return "plan";
	if (s.setupOpen) return "setup";
	if (s.pending) return "question";
	if (s.problem) return "problem";
	if (s.busy) return "turn";
	return null;
}

export function revealArrival(wasQuestion: boolean): { expanded: boolean; revealed: boolean } {
	return wasQuestion ? { expanded: true, revealed: true } : { expanded: false, revealed: false };
}

/**
 * A PROBE question's arrival state (flicker round, 2026-09-26): open iff
 * the learner is at the bottom following along; scrolled up in history →
 * arrive as the collapsed bar (owner ruling: "it should just remain
 * closed"). Decided DURING RENDER like the teach seam above — the old
 * after-paint effect painted one stale-open frame first (the box "opened
 * and immediately closed" when scrolled up). Pure for tests.
 */
export function probeArrivalExpanded(isAtBottom: boolean): boolean {
	return isAtBottom;
}

/**
 * The geometry-mute's growth rule (flicker round, 2026-09-26): a reserve
 * GROWTH while a question is pending is the dock stretching (the dictation
 * flush landing many lines at once) — the spacer lands in that commit, the
 * smooth catch-up lags by exactly the growth, and that lag is our own
 * motion, not the learner leaving, so the fold machine ignores scroll
 * events for the mute window after (reproduced d≈152 > COLLAPSE_DIST).
 * Shrinks never stamp — that path self-muted the at-bottom re-expand and
 * left the box stuck collapsed (resize round, verified live). Pure for
 * tests.
 */
export function shouldStampGeometryMute(nextH: number, prevH: number, pending: boolean): boolean {
	return pending && nextH > prevH + 1;
}

function DockOverlay({
	pending,
	practice,
	streamingDiagram,
	practiceDiagram,
	compactionRunning,
	onSubmitThinking,
	requiresReveal,
	onReadingThinking,
	phase,
	turns,
	contextTokens,
	pricing,
	composer,
	onSubmitAnswer,
	chatId,
	onReserve,
	plan,
	onOpenPlan,
	dictationSlot,
	dictationCancel,
	setupCta,
	queuedSteers,
	asideSlot,
	warmup,
}: {
	pending: ReturnType<typeof findPendingToolCall>;
	/** The pending question's warm-up step, when it is one (warm-up recall). */
	warmup?: WarmupStep;
	/** Live diagram currently streaming (or just closed) ahead of a pending question/problem. */
	streamingDiagram: { svg: string; streaming: boolean } | null;
	/** Optional SVG diagram attached to the active practice problem. */
	practiceDiagram?: string;
	/** Compaction running for this chat (round 14) — the docks' submit
	 *  affordance gate (the server's registry is the real one). */
	compactionRunning: boolean;
	/** The ACTIVE practice problem (practice sessions, 2026-10-04):
	 *  {toolCallId, input} — dock ownership exactly like a pending
	 *  question (the composer is replaced); null in teaching sessions. */
	practice: { toolCallId: string; input: unknown } | null;
	/** (commit, text) — the practice dock's two submit lanes. */
	onSubmitThinking: (text: string) => void;
	/** Teach-phase pending question: arrives collapsed behind the reveal button (W5). */
	requiresReveal: boolean;
	/** Syncs reading-thinking draft to ChatView's ref mirror without re-rendering Chat. */
	onReadingThinking: (v: string) => void;
	/** Session phase at the pending question — scales the thinking field. */
	phase: Phase3;
	/** The session's usage log — the stats bar beneath the composer folds it. */
	turns: TurnUsage[];
	contextTokens: number | null;
	pricing?: SessionPricing;
	composer: React.ReactNode;
	onSubmitAnswer: (output: QuestionAnswerData) => void;
	/** The model control's pass-through (the stats bar hosts it). */
	chatId: string;
	/** Reports the dock's settled height (block + gradient) — ChatView's
	 *  dockReserve writes the transcript's spacer height from it. */
	onReserve: (h: number) => void;
	/** The plan marginalia's content (the bare diagram) — rendered only
	 *  while a question owns the band. Null until a plan exists. */
	plan?: React.ReactNode;
	/** Opens the full-DAG popup (the marginalia + chip share it). */
	onOpenPlan: () => void;
	/** The dictation strip (STT wave): rendered in the stats bar's middle
	 *  slot — the mic button + live meter (components/dictation.tsx). */
	dictationSlot?: React.ReactNode;
	/** Esc in a pending question's field stops dictation (the strip is the
	 *  stats bar's; the stop belongs to the page-owned hook, threaded down). */
	dictationCancel?: () => void;
	/** The queued-steer indicator's lines (composer steering, 2026-10-03):
	 *  already filtered by visibleQueuedSteers — only undrained steers. */
	queuedSteers: QueuedSteerLine[];
	/** The ask-the-tutor bar above a pending question (asides, 2026-11-04). */
	asideSlot?: React.ReactNode;
	/** The persistent setup CTA (BYOK, owner 2026-09-22): the same pill
	 *  home and /chat/new carry, above the composer while slots are unset. */
	setupCta?: React.ReactNode;
}) {
	const { isAtBottom, scrollToBottom, scrollRef } = useStickToBottomContext();
	// Render-fresh bottom state (flicker round): the arrival block below reads
	// it DURING RENDER — the same value the after-paint effect used to read a
	// frame too late. Assigned per render like the other refs below.
	const atBottomRef = useRef(isAtBottom);
	atBottomRef.current = isAtBottom;
	const showStreamingDiagram = !pending && !practice && streamingDiagram !== null;
	// Teach-phase mount (session reload with a pending check): the dock starts
	// as the collapsed invitation too — unless the check carries a diagram, in
	// which case it opens immediately so the figure is visible in the dock.
	const [expanded, setExpanded] = useState(!requiresReveal || Boolean(pending?.diagram));
	// Reveal state (W5): false until the learner clicks the invitation. While
	// false, the scroll machine must NOT auto-expand at the bottom — the
	// learner reads the teaching first and opens the check when ready. Once
	// revealed, the normal collapse machine rules apply untouched.
	const [revealed, setRevealed] = useState(Boolean(pending?.diagram));
	const revealPending = requiresReveal && !revealed;
	const toolsInQuestion = Boolean(pending && expanded && !revealPending);
	const toolsRow = (
		<StatsBar
			turns={turns}
			contextTokens={contextTokens}
			pricing={pricing}
			dictationSlot={dictationSlot}
			chatId={chatId}
			flat
			summaryBelow={!toolsInQuestion}
		/>
	);

	const pendingId = pending?.toolCallId ?? null;
	const initialPendingRef = useRef(pendingId);
	const [readingThinking, setReadingThinking] = useState("");
	useEffect(() => {
		setReadingThinking("");
		onReadingThinking("");
	}, [pendingId, onReadingThinking]);
	const handleReadingThinking = useCallback(
		(v: string) => {
			setReadingThinking(v);
			onReadingThinking(v);
		},
		[onReadingThinking],
	);

	// Teach-question ARRIVAL state, applied during render — BEFORE the
	// first paint (owner, scroll-honesty round 2026-09-25). Until now the
	// stale expanded=true left by the previous question painted one frame
	// of the OPEN question: the dock measured itself tall, permanently
	// reserved that height, and the collapse after the paint could never
	// give it back (fold immunity) — so a collapsed teach question scrolled
	// the transcript as if it had opened. Resetting here means the paint
	// measures the bar, the reserve keeps the composer's height, and the
	// only motion is the teaching text itself.
	const prevStreamingDiagramRef = useRef(Boolean(streamingDiagram));
	const prevPendingIdRef = useRef(pendingId);
	useIsoLayoutEffect(() => {
		const hasDiagramStream = Boolean(streamingDiagram);
		if (showStreamingDiagram && !prevStreamingDiagramRef.current && !expandedRef.current) {
			setExpanded(true);
		}
		if (pendingId !== prevPendingIdRef.current) {
			const wasQuestion = prevPendingIdRef.current !== null;
			prevPendingIdRef.current = pendingId;
			if (pendingId && requiresReveal) {
				if (Boolean(pending?.diagram) || prevStreamingDiagramRef.current) {
					setExpanded(true);
					setRevealed(true);
				} else {
					const arrival = revealArrival(wasQuestion);
					setExpanded(arrival.expanded);
					setRevealed(arrival.revealed);
				}
			} else if (pendingId) {
				setExpanded(probeArrivalExpanded(atBottomRef.current));
			}
		}
		prevStreamingDiagramRef.current = hasDiagramStream;
	}, [pendingId, pending?.diagram, requiresReveal, showStreamingDiagram, streamingDiagram]);

	useEffect(() => {
		if (!pendingId || pendingId === initialPendingRef.current) return;
		if ((!requiresReveal || Boolean(pending?.diagram)) && atBottomRef.current) void scrollToBottom();
		// fire only when a NEW question lands
	}, [pendingId, pending?.diagram, requiresReveal, scrollToBottom]);

	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;
	const docked = Boolean(pending) || Boolean(practice) || showStreamingDiagram;
	// Dock ownership (the reserve immunity, the arrival states): a pending
	// question, active practice problem, or streaming diagram owns the band.
	const pendingRef = useRef(docked);
	pendingRef.current = docked;

	// The plan marginalia's flank width (owner, plan-placement round): from
	// the DOCK container's right edge to the block's right edge — the bare
	// diagram's canvas. Tracked LIVE by a ResizeObserver on the block
	// (owner, resize round): every geometry change — window resize, sidebar
	// toggle, scrollbar appearance, the box's own rewrap — reports the real
	// width instantly, so the fade floor never lags behind reality (the old
	// render-time measurement went stale during drag-resizes and the mount
	// decision popped late).
	const [flankW, setFlankW] = useState(0);
	const flankWRef = useRef(0);

	// The overlay must not paint over the scroller's scrollbar (owner, scroll
	// round 2): the scroller reserves symmetric gutters (scrollbar-gutter:
	// stable both-edges), so inset the overlay's right edge by the gutter —
	// zero on macOS overlay scrollbars, the real width on classic platforms.
	// The same measure owns the QUESTION/PROBLEM HEIGHT CAP: never more than
	// 75% of the application window's current height (and never overflowing
	// the available column), carried as --dock-max-h for the docks.
	const [sbInset, setSbInset] = useState(0);
	const [dockMaxH, setDockMaxH] = useState<number | null>(null);
	useEffect(() => {
		const el = scrollRef.current;
		if (!el) return;
		const measure = () => {
			setSbInset(Math.round((el.offsetWidth - el.clientWidth) / 2));
			const windowCap = Math.round(window.innerHeight * 0.75);
			setDockMaxH(Math.max(Math.min(windowCap, el.clientHeight - 32), 160));
		};
		measure();
		window.addEventListener("resize", measure);
		return () => window.removeEventListener("resize", measure);
	}, [scrollRef]);

	// Wheel over the collapsed dock or composer must still scroll the
	// transcript (owner, scroll round 2): the overlay is a SIBLING of the
	// scroller, so the browser's native scroll chaining stops at the overlay.
	// While a question or practice dock is EXPANDED, skip this non-passive
	// wheel listener so the browser scrolls the quiz's inner scroll container
	// directly on the compositor thread without main-thread lag or accidental
	// scroll-chaining into the transcript.
	const dockExpanded = docked && expanded;
	useEffect(() => {
		if (dockExpanded) return;
		const root = blockRef.current;
		const el = scrollRef.current;
		if (!root || !el) return;
		const canScroll = (n: HTMLElement, dir: number) => {
			if (n.scrollHeight - n.clientHeight < 2) return false; // not scrollable
			return dir < 0 ? n.scrollTop > 0 : n.scrollTop < n.scrollHeight - n.clientHeight - 0.5;
		};
		const onWheel = (e: WheelEvent) => {
			if (e.deltaY === 0) return;
			for (let n = e.target as HTMLElement | null; n && n !== root; n = n.parentElement) {
				if (!(n instanceof HTMLElement)) continue;
				if (canScroll(n, e.deltaY)) return; // native
			}
			e.preventDefault();
			el.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
		};
		root.addEventListener("wheel", onWheel, { passive: false });
		return () => root.removeEventListener("wheel", onWheel);
	}, [scrollRef, dockExpanded]);

	// ── The reserve: the spacer's height, reported upward ──
	// Grows immediately (typing, new variants). NEVER drops while a question
	// is open — a shrinking reserved tail is scroll geometry and the browser
	// clamp would pin a nearby learner to the bottom (the old oscillation).
	// In chat mode drops apply (the composer's typing shrink is today's
	// harmless in-flow behavior; nothing auto-expands there).
	const reserveRef = useRef(0);
	const blockRef = useRef<HTMLDivElement>(null);
	const offer = (blockH: number) => {
		const next = blockH + GRADIENT_H;
		// Fold immunity applies only while the question is OPEN. Once it is
		// folded to the bar the tail shrinks with it, otherwise a learner who
		// scrolled up to read is left with a huge empty gap above the bar.
		if (next <= reserveRef.current + 0.5 && pendingRef.current && expandedRef.current) return;
		reserveRef.current = next;
		onReserve(next);
	};

	const expandAndReveal = () => {
		setRevealed(true); // the teach-check invitation was accepted (W5)
		setExpanded(true);
		void scrollToBottom();
	};
	const expandAndRevealRef = useRef(expandAndReveal);
	expandAndRevealRef.current = expandAndReveal;
	// ENTER OPENS THE WAITING CHECK (owner, keyboard round 2026-10-06):
	// while a question waits with the dock CLOSED — behind its reveal
	// invitation or collapsed to the bar — Enter is never dead. Any live
	// dictation FINISHES FIRST (the flush lands in the reading-thinking
	// field, its live claim — the nothing-gets-lost law), then the check
	// opens. A typing surface or a focused button owns its own Enter (the
	// reading-thinking field opens from INSIDE when the check is closed;
	// a focused button activates natively) — this listener claims only
	// the dead case: plain focus with Enter doing nothing.
	useEffect(() => {
		if (!pending || expanded) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Enter" || e.altKey) return;
			if (e.shiftKey && !e.metaKey && !e.ctrlKey) return;
			const t = e.target as HTMLElement | null;
			if (
				t &&
				((t.tagName === "INPUT" && (t as HTMLInputElement).type !== "range") ||
				t.tagName === "TEXTAREA" ||
				t.isContentEditable ||
				t.closest("button"))
			)
				return;
			e.preventDefault();
			void finishDictation().then(() => {
				expandAndRevealRef.current();
			});
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [pending, expanded]);

	// The settled block height (gradient excluded), offered to the spacer.
	// Only ever called with NATURAL heights — never the animated mid-morph
	// value (the iso effect's getAnimations guard wraps every call).
	const measureBlock = () => {
		const b = blockRef.current;
		if (b) offer(b.getBoundingClientRect().height);
	};

	const mode = pending
		? `question:${pending.toolCallId}`
		: practice
			? `practice:${practice.toolCallId}`
			: showStreamingDiagram
				? "streaming-diagram"
				: "chat";
	// The opening variant of a session appears instantly — the fade/rise is
	// reserved for mid-session transitions.
	const initialModeRef = useRef(mode);

	const stateKey = dockStateKey(mode, docked, expanded);
	useIsoLayoutEffect(() => {
		const block = blockRef.current;
		if (!block) return;
		const measure = () => {
			const next = Math.round(block.offsetWidth / 2 - DOCK_W / 2 - 2 * MARGIN_GAP);
			if (Math.abs(next - flankWRef.current) > 1) {
				flankWRef.current = next;
				setFlankW(next);
			}
			measureBlock();
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(block);
		return () => ro.disconnect();
	}, []);
	useIsoLayoutEffect(() => {
		measureBlock();
	}, [stateKey]);

	return (
		<div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ right: sbInset }}>
			<div className="h-24 bg-gradient-to-t from-background via-background/85 to-transparent" />
			<div ref={blockRef} className="relative bg-background pb-7" style={{ "--dock-max-h": dockMaxH ? `${dockMaxH}px` : undefined } as React.CSSProperties}>
				<div className={DOCK}>
					{setupCta}
					{/* The queued-steer indicator (owner spec 2026-10-03): quiet
					    one-liners above the shell - right-aligned to where its corner
					    rounding starts, truncated, no background, no container. A
					    line dies when its card lands (visibleQueuedSteers). */}
					<QueuedSteersBody steers={queuedSteers} />
					{asideSlot}
					{/* ONE BOX (owner, feed redesign 2026-11-01): the composer/question
					    shell and its tools row (dictate, usage, model) share a single
					    card, Claude's composer shape. The inner shell keeps its own
					    overflow clip; the outer card does not clip, so the tools'
					    popovers can open above it. */}
					{/* The tools row is built once: an expanded question carries it
					    inside its answer box (question card redesign, 2026-11-01);
					    everything else keeps it under the shell. */}
					{/* The input box (chat redesign, 2026-11-15, tightened same day:
					    "too bubbly"): a crisp 12px card, thin border that darkens on
					    focus, barely-there shadow. */}
					<div className="pointer-events-auto rounded-xl border border-border bg-card shadow-[0_1px_3px_rgb(0_0_0/0.05)] transition-colors focus-within:border-foreground/30 dark:shadow-none" data-testid="dock-card">
					<div className="overflow-hidden rounded-t-xl">
						<div
						key={mode}
						className={mode === initialModeRef.current ? undefined : "dock-variant"}
					>
							{pending ? (
								<QuestionDock
									toolName={pending.tool as "quiz" | "probe" | "ask_user_question" | "explain" | "recall" | "review" | "review_recall"}
									toolCallId={pending.toolCallId}
									input={pending.input as never}
									diagram={pending.diagram}
									expanded={expanded}
									reveal={revealPending}
									phase={phase}
									onExpand={expandAndReveal}
									onCollapse={() => setExpanded(false)}
									onSubmit={onSubmitAnswer}
									onEscape={dictationCancel}
									dictationClaim={!revealPending && expanded}
									compactionRunning={compactionRunning}
									warmup={pending.tool === "review" ? warmup : undefined}
									tools={expanded && !revealPending ? toolsRow : undefined}
								/>
							) : practice ? (
								<PracticeDock
									problemCallId={practice.toolCallId}
									input={practice.input as { statement: string }}
									diagram={practiceDiagram}
									expanded={expanded}
									onExpand={() => {
										setExpanded(true);
										void scrollToBottom();
									}}
									onCollapse={() => setExpanded(false)}
									onSubmit={onSubmitThinking}
									onEscape={dictationCancel}
									compactionRunning={compactionRunning}
								/>
							) : showStreamingDiagram && streamingDiagram ? (
								<div data-testid="streaming-diagram-dock" className="flex max-h-[var(--dock-max-h,75dvh)] flex-col">
									{!streamingDiagram.streaming && (
										<div className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2 text-[0.8rem] font-medium text-muted-foreground">
											<span aria-hidden className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
											<span>Writing question…</span>
										</div>
									)}
									<div className={`min-h-0 overflow-y-auto overscroll-contain px-4 pb-3 ${streamingDiagram.streaming ? "pt-3" : ""}`}>
										<DiagramFigure svg={streamingDiagram.svg} streaming={streamingDiagram.streaming} />
									</div>
								</div>
							) : (
								composer
							)}
						</div>
					</div>
					{/* The stats row: beneath the composer/question shell, not
					    flush to the screen bottom — static height, outside the
					    morphing shell so it never joins a height animation. */}
					{/* The reading-thinking field (owner 2026-10-03): mounted while a
					    teach-phase check waits, INSIDE the one box under the check
					    strip (sidebar refine, 2026-11-03). It claims dictated speech
					    until the learner reveals the check (the dock reclaims then)
					    and rides the check answer on submit. */}
					{pending && requiresReveal && (
						<ReadingThinkingField
							value={readingThinking}
							onChange={handleReadingThinking}
							onEscape={dictationCancel}
							onOpen={
								!expanded
									? () => {
											void finishDictation().then(() => {
												expandAndRevealRef.current();
											});
										}
									: undefined
							}
							claim={revealPending}
						/>
					)}
					{!(pending && expanded && !revealPending) && toolsRow}
					</div>
					{/* The scroll-down disc (moved here from the Conversation,
					    owner refinement round 2026-09-24): anchored to the BLOCK's
					    top edge — above the composer shell AND the stats row, in
					    the gradient's transparent band — so it never overlaps
					    any dock element. Because the anchor is the block itself
					    (not the scroller's bottom), it rides every height change
					    LIVE: typing growth, a pending question expanding the
					    band, the 180ms fold morph. pointer-events-auto: the
					    overlay is none by default. The isAtBottom/scrollToBottom
					    context still reaches it — DockOverlay is a Conversation
					    child. */}
					<ConversationScrollButton className="pointer-events-auto bottom-full mb-2" />
				</div>
				{/* The plan marginalia (owner, plan-placement round): the bare
				    diagram in the band's right flank — boundaless, meet-fitted, part
				    of the lesson's page rather than a floating widget. Mounted only
				    while a question owns the band (its reserved height is the canvas);
				    folding the dock fades + blurs it out of existence, so reading
				    the transcript in full wipes the margin clean. Click → popup.
				    Width (owner, resize round): the box shrinks continuously with
				    the flank; below MARGIN_MIN_W it FADES (never pops away — no
				    mid-question unmount), and widening past the floor fades it
				    back in. */}
				{pending && plan && (
					<Hint label="Open the full plan" side="bottom">
<button
						type="button"
						data-testid="plan-marginalia"
						onClick={onOpenPlan}
						style={{ left: `calc(50% + ${DOCK_W / 2 + MARGIN_GAP}px)` }}
						className={`absolute bottom-5 right-4 top-0 cursor-pointer transition-opacity duration-200 ease-out ${
							expanded && flankW >= MARGIN_MIN_W
								? "pointer-events-auto opacity-100"
								: "pointer-events-none opacity-0"
						}`}
					>
						{plan}
					</button>
</Hint>
				)}
			</div>
		</div>
	);
}
