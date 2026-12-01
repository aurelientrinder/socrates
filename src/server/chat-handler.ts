import type { Usage } from "../llm/index.ts";
import {
	createPracticeAgent,
	createReviewAgent,
	createProberAgent,
	createStudyAgent,
	createTeacherAgent,
	type AgentBuildOptions,
	type TeachingAgent,
} from "../agent/teacher-agent.ts";
import { formatStudyProblemForTutor, latestStudyProblem } from "../core/study.ts";
import { prepareAnswersForGrading } from "./exams.ts";
import { requestNextStudyProblem, setStudyFollowUpRunner } from "./study.ts";
import { piEngineForSpec, type PiEngine } from "../agent/models.ts";
import { reconstructRequestCause } from "../core/native-messages.ts";
import { createJobRunner } from "../agent/subagents/runner.ts";
import { abortExtraction, createExtractionPipeline, extractionStatuses } from "../agent/subagents/extraction.ts";
import type { ModelRole } from "../../config.ts";
import {
	deliverJobResult,
	noteSteerVisible,
	purgeRewindState,
	reconcileUserSteers,
	registerLiveAgent,
	setJobRespawn,
	setTurnRunner,
	settleSteers,
	steerLiveChat,
	unregisterLiveAgent,
} from "./jobs.ts";
import { runPiTurn } from "./pi/ui-stream.ts";
import { collectToolCallIds } from "./pi/call-ids.ts";
import { providerEventNote } from "../agent/provider-events.ts";
import { effectiveSettings, stores } from "./stores.ts";
import { recallEventsAcrossSessions } from "./chats.ts";
import { answerForModel } from "./sketch.ts";
import { searchAvailable, searchProvider } from "./search.ts";
import { providerKeyPresent } from "./keys.ts";
import {
	extractionEnabled,
	graphToolsEnabled,
	resolveConversationSpec,
	resolveRoleSpec,
} from "../core/settings-resolution.ts";
import { modelsNotConfigured, providerKeyMissing as providerKeyMissingEnvelope, type ProviderKeyMissing } from "../core/settings.ts";
import { beginTurn, endTurn } from "./turn-liveness.ts";
import { applyParkedDismissal, takeParkedDismissal } from "./dismissal-park.ts";
import { registerTurn, unregisterTurn } from "./turn-runs.ts";
import { persistTurn, triggerExtraction } from "./turn-service.ts";
import {
	hasProbeDone,
	danglingQuestionOf,
	regenerateSplit,
	retryBase,
	type LhMessage,
} from "../core/native-messages.ts";
import { deleteMessageTraces } from "../core/graph-deletion.ts";
import { coverageSlots } from "../core/coverage.ts";
import { warmupActive } from "../core/review.ts";
import { composeInstructions } from "../agent/teacher-agent.ts";
import { awaitCompaction, ensureCompacted, kickCompaction, effectiveThresholdTokens } from "./compaction.ts";
import {
	catalogContextLimits,
	clampChatLevel,
	hydrateServerModelCatalog,
	validateChatSettingsLive,
} from "./model-catalog.ts";
import { emit } from "../core/events.ts";
import { settledTurnResponse } from "./turn-runs.ts";
import { asAgentMessages } from "../core/native-messages.ts";
import {
	ChatInputError,
	inputAppends,
	parseChatInput,
	type TurnInput,
} from "../core/input-events.ts";
import { steerDelivered } from "../core/contracts.ts";
import type { CallUsage, ChatSettings, PlanToolResult, PlanTree, SteerMessage } from "../core/contracts.ts";

/**
 * One chat turn over the server-owned native record. Framework-free (plain
 * Request/Response) so tests can drive it directly with a scripted faux
 * engine — the Next route handler in app/api/chat is a one-line wrapper.
 *
 * THE INPUT-EVENTS CONTRACT (Wave B, owner ruling 2026-09-26): POST /api/chat
 * carries {chatId, input} — one explicit event (text / answer / verdict /
 * continue), never a client transcript. The server owns the record; this
 * module is the TURN COMPOSITION ROOT: it turns the event into native
 * record appends (core/input-events.ts), builds the agent from the record
 * (the record IS the agent state — state.messages = record.messages,
 * continue()), and runs the turn as a background object (pi/ui-stream.ts).
 * Wake-pipeline steers ride the same composition (TurnInput's steer kind).
 *
 * THE SAME COMPOSITION serves both entry points: client requests and the
 * wake pipeline's server-side steers (src/server/jobs.ts) — one code path
 * for write-ahead persistence, turn liveness, and the turn services.
 */

const jobRunner = createJobRunner({
	chatStore: stores.chatStore,
	jobStore: stores.jobStore,
	deliver: deliverJobResult,
	// BYOK (owner, 2026-09-22): job engines resolve the chain — role
	// override → slot → NOTHING — read FRESH per job (a settings PUT
	// between dispatch and spawn lands); an empty chain flows through as
	// undefined and the runner refuses the spawn honestly.
	engineFor: (role) =>
		resolveEngine(role),
	// Key-presence gate (provider-key interlude, 2026-09-25): the runner
	// reads the resolved engine's provider and asks THIS check (the agent
	// layer may not read the key store); a missing key refuses the spawn
	// with the 503-envelope family instead of dying mid-run.
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
	// Search port wave (2026-09-20): the researcher's web_search runs on the
	// injected port — resolved FRESH per job (key rotations land immediately).
	// null = honestly unavailable; the dispatch-level drop (below) uses the
	// same signal so keyless servers never see the research tool at all.
	searchProvider,
});
/** The app's ONE extraction pipeline instance — both front doors share it:
 *  quiz-triggered session runs (turn-service) and notes imports
 *  (/api/graph/import) hit the same single-flight registry. */
export const extraction = createExtractionPipeline({
	...stores,
	// BYOK (owner, 2026-09-22): the extraction stages resolve the chain —
	// role override → slot → NOTHING — read FRESH per stage call; an empty
	// chain flows through as undefined and the pipeline refuses the run
	// with the typed ModelsNotConfiguredError. Direct test values still win.
	engineFor: (role) =>
		resolveEngine(role),
	// Key-presence gate (provider-key interlude, 2026-09-25): same check
	// the job runner gets — a stage engine whose provider key is gone
	// refuses BEFORE any batch runs (the typed throw), never mid-run.
	providerKeyMissing: (provider, tier) =>
		providerKeyPresent(provider) ? null : providerKeyMissingEnvelope(provider, [tier]),
});


// Wake-pipeline wiring (contracts.ts "THE ASYNC PROTOCOL" §4): the pipeline
// delivers its steers through THIS composition root (one event: the steer
// marker, appended natively under the turn claim), and crash recovery
// re-spawns orphaned sub-agent loops through THIS runner.
setTurnRunner(async (chatId, input) => {
	const res = await handleChatInput(chatId, input);
	// Drive the stream to completion server-side — nobody else will read it,
	// and onFinish (persist, extraction, endTurn) only runs when it drains.
	await res.arrayBuffer().catch(() => undefined);
	return res.status;
});

setStudyFollowUpRunner(async (chatId, marker) => {
	const res = await handleChatInput(chatId, { type: "steers", steers: [marker] });
	await res.arrayBuffer().catch(() => undefined);
});
/** The settings-resolved engine for one role — BYOK (owner, 2026-09-22):
 *  the chain (role override → slot → NOTHING) may end empty, and undefined
 *  flows through to the per-need refusal gates (runner/extraction), read
 *  FRESH so a settings PUT between dispatch and spawn lands. */
function resolveEngine(role: ModelRole): PiEngine | undefined {
	const spec = resolveRoleSpec(role, stores.settingsStore.readSettings());
	return spec ? piEngineForSpec(spec) : undefined;
}

setJobRespawn((jobId) => void jobRunner.runJob(jobId));

/** The route-facing entry: parse {chatId, input} and run one turn. */
export async function handleChatRequest(
	req: Request,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean; warmingUp?: boolean }) => TeachingAgent,
): Promise<Response> {
	let body: { chatId?: unknown; input?: unknown };
	try {
		body = await req.json();
	} catch {
		return Response.json({ error: "Invalid JSON body" }, { status: 400 });
	}
	const chatId = typeof body.chatId === "string" ? body.chatId : "";
	if (!chatId) return Response.json({ error: "Unknown chat" }, { status: 404 });
	let input: TurnInput;
	try {
		input = parseChatInput(body.input);
	} catch (err) {
		if (err instanceof ChatInputError) {
			return Response.json({ error: err.message }, { status: 400 });
		}
		throw err;
	}
	return handleChatInput(chatId, input, buildAgent);
}

const EXTRACTION_WIND_DOWN_TIMEOUT_MS = 10_000;
const EXTRACTION_WIND_DOWN_POLL_MS = 50;

function restoredTreeOf(surviving: readonly LhMessage[]): PlanTree | undefined {
	for (let i = surviving.length - 1; i >= 0; i--) {
		const m = surviving[i];
		if ((m as { role?: string }).role !== "toolResult") continue;
		const r = m as { toolName?: string; isError?: boolean; details?: unknown };
		if (r.toolName !== "plan_init" || r.isError) continue;
		const details = r.details as PlanToolResult | undefined;
		if (details?.ok === true && details.tree) return details.tree;
	}
	return undefined;
}

/**
 * The turn composition: one input event → native record appends → one
 * agent turn as a background object. Also the wake pipeline's entry
 * (TurnInput's steer kind appends the marker under the same claim).
 */
export async function handleChatInput(
	chatId: string,
	input: TurnInput,
	buildAgent?: (opts: AgentBuildOptions & { teaching: boolean; warmingUp?: boolean }) => TeachingAgent,
): Promise<Response> {
	const initialRecord = stores.chatStore.getChat(chatId);
	if (!initialRecord) {
		return Response.json({ error: "Unknown chat" }, { status: 404 });
	}
	let record = initialRecord;

	const effective = effectiveSettings();

	// If retry or regenerate carries updated picker settings, validate and clamp
	// against the live catalog before resolving the conversation model.
	let validatedSettings: ChatSettings | undefined;
	if ((input.type === "retry" || input.type === "regenerate") && input.settings !== undefined) {
		const verdict = await validateChatSettingsLive(input.settings);
		if (!verdict.ok) {
			return Response.json(
				{ error: verdict.error, ...(verdict.supported ? { supported: verdict.supported } : {}) },
				{ status: 400 },
			);
		}
		validatedSettings = clampChatLevel(input.settings, effective.models.strong);
	}
	const effectiveRecordSettings = validatedSettings ?? record.settings;

	// THE UNIVERSAL TURN GATE (BYOK, owner, 2026-09-22): a turn needs the
	// CONVERSATION chain — the chat's own model override over the strong
	// slot — and there is no factory floor; when both are empty the turn
	// refuses honestly with the machine-readable 503 envelope (new sessions
	// and continuing ones alike — wake-pipeline turns ride this same path).
	// Placement is deliberate: BEFORE beginTurn (no liveness effects), the
	// write-ahead persist (nothing durable changes), and every downstream
	// resolution (jobs/extraction gate per-need on their own tiers).
	const conversation = resolveConversationSpec(effectiveRecordSettings, effective.models.strong);
	if (!conversation) {
		const envelope = modelsNotConfigured(["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	// THE KEY-PRESENCE GATE (provider-key interlude, owner, 2026-09-25): a
	// pinned model is not enough — its PROVIDER's key must be present, or
	// the turn dies mid-stream masked to a generic error. Truth is env-first
	// (providerKeyPresent reads what the Gemini layer would read at request time), so
	// an env-shadowed key passes. Same placement discipline as the models
	// gate: BEFORE beginTurn (no liveness effects) and the write-ahead
	// persist (nothing durable changes); wake-pipeline turns ride the same
	// path. The affected tier is strong — the conversation chain's own tier
	// (a chat.model override still resolves through it).
	if (!providerKeyPresent(conversation.provider)) {
		const envelope = providerKeyMissingEnvelope(conversation.provider, ["strong"]);
		console.info(`[chat ${chatId}] turn refused — ${JSON.stringify(envelope)}`);
		return Response.json(envelope, { status: 503 });
	}

	// THE COMPACTION GATE (owner round 14, 2026-10-05 — the structural
	// ruling: NOTHING model-facing for this chat interleaves with a
	// running compaction): await any in-flight compaction (the settle
	// kick usually finished inside the learner's answer pause), and if
	// the record is STILL over threshold, compact synchronously — this
	// request waits. Skipped under tests (the extraction precedent);
	// placement mirrors the BYOK/key gates — BEFORE appends and
	// beginTurn, no liveness effects — and the record re-reads after
	// because compaction appends the marker.
	const callPurpose = { background: input.type === "steers" || (input.type === "continue" && reconstructRequestCause(record.messages) !== "foreground") };
	let conversationEngine: PiEngine;
	try {
		conversationEngine = piEngineForSpec(conversation, () => callPurpose.background);
	} catch {
		if (conversation.provider === "google" && providerKeyPresent("google")) {
			await hydrateServerModelCatalog(true);
			try {
				conversationEngine = piEngineForSpec(conversation, () => callPurpose.background);
			} catch {
				return Response.json({ error: "The selected model is unavailable." }, { status: 503 });
			}
		} else {
			return Response.json({ error: "The selected model is unavailable." }, { status: 503 });
		}
	}
	const modelIdForCompaction = `${conversationEngine.model.provider}:${conversationEngine.model.id}`;
	const runCompactionGate = async () => {
		const fresh = stores.chatStore.getChat(chatId) ?? record;
		await ensureCompacted(
			{
				chatStore: stores.chatStore,
				engine: piEngineForSpec(conversation, true),
				modelId: modelIdForCompaction,
				kind: fresh.kind === "practice" || fresh.kind === "review" ? fresh.kind : hasProbeDone(fresh.messages) ? "teach" : "probe",
				thresholdTokens: effectiveThresholdTokens(
					effective.compaction?.thresholdTokens,
					catalogContextLimits().get(modelIdForCompaction),
				),
				systemPromptTokens: Math.ceil(composeInstructions(fresh.kind === "practice" || fresh.kind === "review" ? fresh.kind : "teacher").length / 4),
			},
			chatId,
		);
		const after = stores.chatStore.getChat(chatId);
		if (after) record = after;
	};

	let regenerateSplitResult: { surviving: LhMessage[]; discarded: LhMessage[] } | null = null;
	if (input.type === "regenerate") {
		await awaitCompaction(chatId);
		const fresh = stores.chatStore.getChat(chatId);
		if (!fresh) return Response.json({ error: "Unknown chat" }, { status: 404 });
		record = fresh;
		regenerateSplitResult = regenerateSplit(record.messages, input.messageId);
		if (!regenerateSplitResult) {
			return Response.json({ error: "That reply can no longer be regenerated." }, { status: 400 });
		}
	} else {
		await runCompactionGate();
	}

	// RETRY (2026-11-01): the turn re-runs from the learner's last message.
	// The tutor's reply after it is dropped here and the shorter record is
	// what the write-ahead persists below (after beginTurn, so a live turn
	// 409s first and nothing is cut). Usage already spent stays in the
	// turns log. A reply that left a question, plan or job behind is final.
	if (input.type === "retry") {
		const base = retryBase(record.messages);
		if (!base) return Response.json({ error: "This reply can't be retried. Send a new message instead." }, { status: 400 });
		record = { ...record, messages: base };
	}

	// The input's native appends (pure; the honest 400 for an answer with no
	// pending question call). Computed BEFORE beginTurn so a refused input
	// leaves no liveness effects; read against the CURRENT record. Wave C:
	// the idle wake carries EVERY queued marker (steerDelivered filters a
	// re-fire of an already-landed one) - with claimSteers gone, this wake
	// input is the only steer appender; in-run delivery rides pi's own
	// follow-up queue and never builds an input event at all.
	// A handwritten page on an answer: the tutor reads it as an image when the
	// model can see, otherwise it is read into text first (server/sketch.ts).
	if (input.type === "answer" && input.answer.sketch?.data) {
		input = {
			...input,
			answer: await answerForModel(input.answer, { acceptsImages: conversationEngine.model.input.includes("image") }),
		};
	}
	let appends: LhMessage[];
	try {
		appends =
			input.type === "steers"
				? input.steers.filter((s) => !steerDelivered(record.messages, s.id))
				: inputAppends(record, input);
	} catch (err) {
		if (err instanceof ChatInputError) {
			return Response.json({ error: err.message }, { status: 400 });
		}
		throw err;
	}

	// THE PARALLEL-QUESTION GATE (owner, 2026-10-03 — the deepseek parallel
	// batch incident): an answer that leaves a SIBLING question dangling
	// defers its wake. The dock advances to the next question (the client's
	// optimistic result + record-changed carry the view); the LAST answer
	// fires the one reaction turn with every result ADJACENT to its calling
	// assistant message — the provider shape law (a tool result appended
	// after an intervening assistant message is rejected, which stranded
	// the sibling question permanently pre-fix). Nothing else can generate
	// while a question dangles (job wakes wait, continuation folds refuse,
	// the composer gates), so adjacency holds by construction.
	if (input.type === "answer" && danglingQuestionOf([...record.messages, ...appends]) !== null) {
		const merged = [...record.messages, ...appends];
		stores.chatStore.saveMessages(chatId, merged);
		emit("record-changed", { chatId });
		return settledTurnResponse(); // the cheap terminal — no beginTurn, no turn
	}

	// One turn per chat, ever. A second request while a turn runs means a
	// stale/remounted client raced a live one — letting it through would
	// double-run the teacher and clobber the first turn's persist.
	if (!beginTurn(chatId)) {
		console.info(`[chat ${chatId}] turn already in flight — request rejected`);
		return Response.json({ error: "A turn is already running for this session" }, { status: 409 });
	}

	let merged: LhMessage[];
	let persistBaseCount: number;
	try {
		if (input.type === "regenerate" && regenerateSplitResult) {
			// Wind down any in-flight extraction for this chat BEFORE cutting
			// messages/ledgers, so an active run cannot merge stale findings back.
			if (extractionStatuses().some((run) => run.chatId === chatId)) {
				abortExtraction(chatId);
				const deadline = Date.now() + EXTRACTION_WIND_DOWN_TIMEOUT_MS;
				while (extractionStatuses().some((run) => run.chatId === chatId)) {
					if (Date.now() > deadline) {
						endTurn(chatId);
						return Response.json(
							{
								error: "The session's extraction is still winding down — try again in a moment",
								code: "extraction_winding_down",
							},
							{ status: 503 },
						);
					}
					await new Promise((resolve) => setTimeout(resolve, EXTRACTION_WIND_DOWN_POLL_MS));
				}
			}

			// Re-compute split if chat changed while winding down extraction, or reuse cleanly.
			const { surviving, discarded } = regenerateSplitResult;
			const discardedIds = new Set(discarded.map((m) => m.id));
			const survivingFps = new Set(coverageSlots(surviving).map((s) => s.fp));
			const discardedFps = new Set(
				coverageSlots(discarded)
					.map((s) => s.fp)
					.filter((fp) => !survivingFps.has(fp)),
			);

			// Synchronous rewind cleanup block (zero awaits between mutations):
			deleteMessageTraces(stores.graphStore, chatId, discardedIds, discardedFps);
			if (validatedSettings !== undefined) {
				stores.chatStore.saveSettings(chatId, validatedSettings);
			}
			stores.chatStore.saveTree(chatId, restoredTreeOf(surviving));
			const survivingCallIds = new Set(collectToolCallIds(surviving));
			stores.chatStore.saveAsides(
				chatId,
				(record.asides ?? []).filter((a) => survivingCallIds.has(a.questionCallId)),
			);
			purgeRewindState(chatId, survivingCallIds, hasProbeDone(surviving));
			takeParkedDismissal(chatId);
			stores.chatStore.saveMessages(chatId, surviving);
			emit("record-changed", { chatId });

			await runCompactionGate();
			const afterCut = stores.chatStore.getChat(chatId);
			merged = afterCut?.messages ?? surviving;
			if (afterCut) record = afterCut;
			persistBaseCount = merged.length;
		} else {
			// Write-ahead persistence: the input's native appends go on disk BEFORE
			// the turn starts - the learner's answer is durable the instant the
			// request arrives, and any remount, second tab, or server crash reads
			// truth instead of the pre-answer record. (Wave C: the wake's markers
			// ride this same write-ahead - the pump de-queued them at fire, so this
			// is the ONLY copy ever appended.)
			if (input.type === "retry" && validatedSettings !== undefined) {
				stores.chatStore.saveSettings(chatId, validatedSettings);
			}
			merged = [...record.messages, ...appends];
			persistBaseCount = merged.length;
			try {
				stores.chatStore.saveMessages(chatId, merged);
				// Dock fix (owner ruling 2026-09-26): persisted markers are visible
				// in the record — flip their jobs now (the wake's steers ride this
				// write-ahead; the delivering turn may run for minutes).
				for (const appended of appends) {
					if ((appended as { role?: string }).role === "custom") noteSteerVisible(appended as SteerMessage);
				}
			} catch (err) {
				console.error(`[chat ${chatId}] write-ahead persist failed:`, err);
			}
		}
	} catch (err) {
		endTurn(chatId);
		throw err;
	}

	// MONEY CHANNEL (wave 4): one collector per request, fed by the agent's
	// message_end events. Every model call's usage lands in the chat record's
	// append-only turns log at onFinish — idempotent per turn id.
	const turnUsageId = crypto.randomUUID();
	const steps: CallUsage[] = [];
	const collectUsage = (usage: Usage) => {
		steps.push({
			inputTokens: usage.input,
			outputTokens: usage.output,
			cacheReadTokens: usage.cacheRead,
			cacheWriteTokens: usage.cacheWrite,
			cacheWrite1hTokens: usage.cacheWrite1h ?? 0,
			// Optional in pi's Usage — persisted as 0, never dropped.
			reasoningTokens: usage.reasoning ?? 0,
		});
	};

	// AGENT CONSTRUCTION BRANCH (docs/probe-teach-split.md §2): the transcript
	// is the seam — a probe_done call in the record means the probe is
	// concluded: build the TEACHER (planning + the full toolset). Otherwise
	// the session is still probing: build the PROBER (quiz/ask + probe_done).
	// Both share this whole composition (write-ahead persist, liveness,
	// steers, usage, extraction) — only the agent differs.
	const teaching = hasProbeDone(merged);
	// WARM-UP RECALL: a learn or practice session that opened with a
	// warm-up queue runs the reviewer until the warm-up is over (the
	// warmup-done marker, appended by the input that finished or skipped
	// it — already in `merged` on that turn), then its own agent.
	const warmingUp = record.kind !== "review" && record.kind !== "study" && warmupActive(merged);
	// BYOK (owner, 2026-09-22): the conversation chain was resolved by the
	// turn gate above (chat.model override → strong slot → refused) — the
	// engine build is pure from here; thinking levels clamp natively.
	// (Built once above the compaction gate; reused verbatim.)
	const engine = conversationEngine;
	// Provider-qualified stamp (model slots wave): matches the price table's
	// provider:id keys.
	const modelId = `${engine.model.provider}:${engine.model.id}`;
	// For Study mode, inject the latest problem + learner's live draft answers
	// (and transcribe any unread reMarkable sketches so the tutor can inspect them).
	let extraSystemContext: string | undefined;
	if (record.kind === "study") {
		const freshRecord = stores.chatStore.getChat(chatId);
		const freshStudy = freshRecord?.study;
		let latest = latestStudyProblem(freshStudy);
		if (latest && latest.status === "active" && freshStudy) {
			const needsRead = Object.values(latest.answers).some((a) => a.sketch?.data && !a.sketchText?.trim());
			if (needsRead) {
				const prepared = await prepareAnswersForGrading(latest.answers);
				latest = { ...latest, answers: prepared };
				stores.chatStore.saveStudy?.(chatId, {
					...freshStudy,
					problems: freshStudy.problems.map((p) => (p.id === latest!.id ? latest! : p)),
				});
			}
		}
		if (latest?.problem) {
			extraSystemContext = formatStudyProblemForTutor(latest);
		}
	}
	// Tests inject a factory: the agent is stateless per turn, so each
	// request builds a fresh one off the record — the factory mirrors that
	// seam exactly. Wave B: the record IS the agent state (native messages;
	// the record's id field strips at the wire in toLlmMessages).
	// CROSS-STREAM SEAM (P2 reconciliation, 2026-09-19): `toolToggles`
	// rides the build opts as the user-level DELTA map (absent key =
	// enabled). The definitive toggleable set is TOGGLEABLE_TOOLS — the
	// sub-agent JOB tools (research/demo/visual/pdf; adjudicated with the
	// user: quiz/ask/fs/plan/probe_done are always-on).
	const agentOpts: AgentBuildOptions = {
		engine,
		callPurpose,
		messages: asAgentMessages(merged),
		onUsage: collectUsage,
		toolToggles: effective.agent.tools,
		// Debug (owner, 2026-10-04): teacher/prober raw provider events under
		// LH_PROVIDER_EVENTS=1 (provider-events.ts); no-op otherwise.
		chatId,
		// The prompt-override switches (P2, 2026-09-19): same resolution
		// point as the tool delta — the agent layer composes the system
		// prompt fresh per turn, swapping in any enabled override segments.
		promptSwitches: effective.agent.prompts,
		replyLanguage: effective.agent.replyLanguage,
		...(extraSystemContext ? { extraSystemContext } : {}),
	};
	// PRACTICE BRANCH (owner design, 2026-10-04): a kind:"practice"
	// session builds the practitioner from turn 1 — no prober→teacher
	// split, no plan/question/job tools; the whole registry is
	// problem + conclude. buildAgent stays honored (the test seam is
	// uniform across kinds).
	const constructed: TeachingAgent = buildAgent
		? buildAgent({ ...agentOpts, teaching, warmingUp })
		: record.kind === "review" || warmingUp
			? // REVIEW BRANCH (spaced repetition): the reviewer from turn 1 —
				// the review quiz only, validated against the session's queue
				// (a review session's, or a learn/practice session's warm-up).
				createReviewAgent({ chatId, chatStore: stores.chatStore }, agentOpts)
		: record.kind === "study"
			? createStudyAgent(
					{
						onNextProblem: () => {
							try {
								const res = requestNextStudyProblem(chatId);
								return { ok: true, problemId: res.problemId };
							} catch (err) {
								return { ok: false, reason: err instanceof Error ? err.message : String(err) };
							}
						},
						notes: stores.notesLibrary,
					},
					agentOpts,
				)
		: record.kind === "practice"
			? createPracticeAgent(
					{
						chatId,
						chatStore: stores.chatStore,
						// TARGET VALIDATION (owner round 9): the practice tools read the
						// WHOLE graph fresh per pose — targets validate against every
						// proposition, not just the session's picks (pickless sessions
						// and future graph-tools poses stay valid).
						graphNodes: () => stores.graphStore.readNodes(),
						// THE RARELY-NEEDED SET (owner round 10): research + pdf jobs
						// (same runner/gating as the teacher's — research honestly
						// absent when no engine is live) and the map readers behind
						// the SAME settings gate as the prober's.
						jobs: {
							chatId,
							jobStore: stores.jobStore,
							spawn: (job, input) => void jobRunner.runJob(job.id, input),
							searchAvailable,
						},
						...(graphToolsEnabled(effective)
							? { graph: { chatStore: stores.chatStore, graphStore: stores.graphStore, recallEvents: recallEventsAcrossSessions } }
							: {}),
						notes: stores.notesLibrary,
					},
					agentOpts,
				)
			: teaching
			? createTeacherAgent(
					{
						chatId,
						chatStore: stores.chatStore,
						jobStore: stores.jobStore,
						spawn: (job, input) => void jobRunner.runJob(job.id, input),
						// The registry drop's signal (2026-09-20): no live engine
						// = no research tool in the teacher's registry.
						searchAvailable,
						notes: stores.notesLibrary,
					},
					agentOpts,
				)
			: createProberAgent(
					{
						chatId,
						chatStore: stores.chatStore,
						deliver: (steer) => void deliverJobResult(steer),
						// Fix wave (2026-09-20): the prober carries research + pdf
						// dispatch (owner ruling — phase-omnipresent), so its ctx
						// needs the same job wiring as the teacher's.
						jobStore: stores.jobStore,
						spawn: (job, input) => void jobRunner.runJob(job.id, input),
						searchAvailable,
						// The map reader (wave 7): the prober reads the learner's
						// knowledge graph through tools when the gate opens —
						// graph master switch AND the agent.graphTools toggle.
						...(graphToolsEnabled(effective)
							? { graphStore: stores.graphStore, graphRecallEvents: recallEventsAcrossSessions }
							: {}),
						notes: stores.notesLibrary,
					},
					agentOpts,
				);

	// A test-injected agent gets no usage collector (tests assert the
	// transcript, not the money channel); when it's ours, usage flows through
	// the factory's subscription (wired above via onUsage).
	try {
		// THE TURN AS A BACKGROUND OBJECT (owner ruling, 2026-09-25):
		// runPiTurn executes decoupled from this response — the POST stream
		// is just the FIRST subscriber (a view). A client disconnect can no
		// longer abort the turn; the remote kill is the abort channel, and
		// late views reattach via GET /api/chats/[id]/stream.
		// Wave C (owner correction, 2026-09-26 — steering): register the live
		// agent BEFORE runPiTurn — the loop's start steering-poll drains the
		// queue SYNCHRONOUSLY inside that call, so a later registration would
		// miss it. Registration also steers any pending registry markers into
		// this run: a marker parked behind a just-answered quiz rides THIS
		// run's first LLM call (the native replacement for continuation
		// coalescing). Settlement still cannot beat the flow below: it needs
		// a streamed response, which never happens inside the constructor.
		registerLiveAgent(chatId, constructed);
		// Debug recorder run marker (owner, 2026-10-04): correlates the
		// JSONL event stream with the record's turns; no-op unless
		// LH_PROVIDER_EVENTS=1.
		providerEventNote(chatId, "turn", `run start (base: ${merged.length} messages)`);
		const handle = runPiTurn({
			agent: constructed,
			// The coalescing window seam (COMPACTION LAW, 2026-10-09): tests
			// tighten it via LH_UPDATE_FLUSH_MS; production rides the 100ms
			// default in ui-stream.
			...(process.env.LH_UPDATE_FLUSH_MS ? { updateFlushMs: Number(process.env.LH_UPDATE_FLUSH_MS) } : {}),
			// THE LACAN FIX (2026-10-04): seed the uniquifier with every
			// tool-call id the record already holds — a provider that resets
			// ids per response (DeepSeek) then gets fresh unique ids for this
			// turn's calls at the wire boundary, on the wire, in the record,
			// and in the next turn's context alike.
			usedToolCallIds: new Set(collectToolCallIds(merged)),
			// Stream-level failures are provider/transport internals — masked,
			// like the SDK defaults. Tool-input validation messages never
			// route through here: they ride the error-result path and reach the
			// transcript directly (the retry context the model saw).
			onError: (error) => {
				console.error(`[chat ${chatId}] turn error:`, error);
				return "An error occurred.";
			},
			onFinish: (turnMessages, isAborted) => {
				// Wave B: the record write is the agent's own final state —
				// the new messages are the slice past the merged base.
				const stamped = persistTurn(
					stores.chatStore,
					chatId,
					persistBaseCount,
					turnMessages,
					isAborted,
					(s) => {
						const response = s.find((m) => (m as { role?: string }).role === "assistant");
						if (!response || steps.length === 0) return undefined;
						return {
							id: turnUsageId,
							messageId: response.id,
							at: new Date().toISOString(),
							model: modelId,
							steps,
						};
					},
				);
				// GRAPH GATE (settings-storage wave, 2026-09-19): the write channel —
				// extraction, its auditor — dies with the master switch.
				// PRACTICE (owner, 2026-10-04): practice sessions write nothing —
				// no extraction, no graph, no coverage (v1: the session itself
				// is the deliverable). Review sessions likewise: their answers
				// reach the memory model through the retention fold, not the graph.
				// A warm-up turn is review too: nothing new to extract.
				if (record.kind !== "practice" && record.kind !== "review" && record.kind !== "study" && !warmingUp && extractionEnabled(effective.graph)) {
					// Fresh per-turn read of the graph section's chunk budget
					// (extraction-UX redesign, 2026-09-24): the trigger compares
					// against it and the pipeline's batches share it.
					triggerExtraction(stores, extraction, chatId, effective.graph.extractionChunkTokens);
				}
				// PARKED DISMISSAL (owner, 2026-10-04): a dismissal that arrived
				// mid-turn was parked by the dismiss route (202); now that
				// persistTurn has landed the turn's messages, apply it against
				// real truth — BEFORE endTurn, so "turn-settled" guarantees a
				// subsequent fetch reads the dismissal already in the record
				// (the same ordering law as persistTurn itself).
				applyParkedDismissal(stores.chatStore, chatId);
				// LAST: a poller that sees not-in-flight must read an already-persisted
				// record — endTurn only after persistTurn has done its job.
				endTurn(chatId);
				// And only then does the turn stop being a running object
				// (background-turn wave, 2026-09-25): a reattach that finds
				// nothing must find the persisted record current — the same
				// ordering rule as endTurn.
				unregisterTurn(chatId);
				// Wave C steer settlement: the live agent is dead (no more
				// followUp handoffs) - reconcile the steer registry against
				// what this run actually persisted (in-run injections
				// resolve; stranded markers return to pending), then let
				// the pump take any stragglers down the idle wake.
				unregisterLiveAgent(chatId);
				settleSteers(chatId, stamped);
				// Composer steers (2026-10-03): delivered ids dropped, stranded
				// ones stay parked for the chat's next run (the registry is the
				// stranding safety net — the agent's undrained copy died above).
				reconcileUserSteers(chatId, stamped);
				// THE SETTLE KICK (owner round 14): the turn settled — if the
				// projection is now over threshold, the summary starts in the
				// background, INSIDE the learner's reading/answering pause
				// (question/problem poses end runs, so this moment is always a
				// between-runs window). The next turn's ensureCompacted gate
				// awaits whatever this leaves running; a lost engine or a
				// beneath-threshold record is a silent no-op. Skipped under
				// tests (the extraction precedent — scripted chats are
				// fixtures; the service itself is pinned directly).
				if (process.env.NODE_ENV !== "test")
					kickCompaction(() => {
						const fresh = effectiveSettings();
						const spec = resolveConversationSpec(stores.chatStore.getChat(chatId)?.settings, fresh.models.strong);
						if (!spec) return null;
						let kickEngine: PiEngine;
						try { kickEngine = piEngineForSpec(spec, true); } catch { return null; }
						const kickModelId = `${kickEngine.model.provider}:${kickEngine.model.id}`;
						const freshRecord = stores.chatStore.getChat(chatId);
						if (!freshRecord) return null;
						return {
							chatStore: stores.chatStore,
							engine: kickEngine,
							modelId: kickModelId,
							kind: freshRecord.kind === "practice" || freshRecord.kind === "review" ? freshRecord.kind : hasProbeDone(freshRecord.messages) ? "teach" : "probe",
							thresholdTokens: effectiveThresholdTokens(
								fresh.compaction?.thresholdTokens,
								catalogContextLimits().get(kickModelId),
							),
							systemPromptTokens: Math.ceil(composeInstructions(freshRecord.kind === "practice" || freshRecord.kind === "review" ? freshRecord.kind : "teacher").length / 4),
						};
					}, chatId);
			},
		});
		// The turn is now a live background object: register it so any view
		// can reattach (GET /api/chats/[id]/stream) or remotely abort it
		// (POST /api/activity/abort, kind "turn"). Registration after the
		// runPiTurn call is race-free: the agent loop only ticks in later
		// microtasks, so settle (and thus unregister) cannot beat us here.
		registerTurn(chatId, handle);
		// CONNECTION DIET B (owner, 2026-10-10 — the parallel-session freeze
		// postmortem): the POST no longer holds the turn's SSE stream open for
		// its whole duration. It acknowledges acceptance and CLOSES; the
		// submitter attaches through GET /api/chats/[id]/stream — the same
		// universal reattach wire a returning visitor uses. The browser's
		// 6-connections-per-origin pool is the scarce resource: a submission
		// must cost zero permanently-held slots beyond the one live view. The
		// turn itself is a server-side process (ruling 2026-09-25) — it never
		// needed this connection, only a view did.
		return Response.json({ ok: true });
	} catch (err) {
		// The stream never started, so no onFinish will fire — clear the registry
		// or a malformed request would lock the chat until the TTL eviction.
		endTurn(chatId);
		// Wave C: the live-agent registration (if it happened) dies with the
		// turn here too - nothing was handed (the loop never ticked).
		unregisterLiveAgent(chatId);
		console.error(`[chat ${chatId}] turn failed to start:`, err);
		return Response.json({ error: "Failed to start the turn" }, { status: 500 });
	}
}
