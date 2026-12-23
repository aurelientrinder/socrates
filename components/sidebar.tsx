"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { MenuShell } from "@/components/menu-shell";
import { DeleteSessionDialog } from "@/components/delete-session-dialog";
import type { ChatDeleteMode } from "@/src/core";
import { BookOpenIcon, ChartLineIcon, ChevronDownIcon, ChevronRightIcon, DumbbellIcon, FileTextIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PlayIcon, RefreshCwIcon, SearchIcon, SettingsIcon, SunIcon, TargetIcon, XIcon } from "lucide-react";
import { dateGroup, sessionDisplay, shortAgo, type SessionVariant } from "@/components/session-display";
import { ActivitySection } from "@/components/activity-dock";
import { CoverageMenuBlock } from "@/components/extraction-coverage";
import { SocratesMark } from "@/components/lh-mark";
import { BrailleSpinner } from "@/components/braille-spinner";
import { KeyboardShortcuts } from "@/components/keyboard-shortcuts";
import { SettingsDialogProvider, useSettingsDialog } from "@/components/settings/settings-dialog.tsx";
import { StartDialogProvider, useStartDialog } from "@/components/start-dialog";
import { Hint } from "@/components/ui/hint";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fuzzyScore } from "@/src/core";
import { useServerEvent, useServerResync } from "@/components/server-events";
import type { ChatListItem } from "@/src/core";
import { bindingForAction, formatBinding, kbdEventForAction } from "@/src/core";
import { useClasses, useSessionClassColors } from "@/components/use-class-colors";
import { startPlanStep } from "@/components/plan-start";
import type { BriefingItem } from "@/src/core";

/**
 * Toggleable sidebar — NOT a modal drawer: no backdrop, no focus theft. It
 * sits inline next to the content and can stay open while working in a
 * session. Open state persists across pages (provider lives in the root
 * layout) and across reloads (localStorage).
 */

const STORAGE_KEY = "lh:sidebar-open";

/*
 * Narrow-window behavior (owner, 2026-09-17): below SIDEBAR_AUTOCLOSE the
 * sidebar would squeeze the page below the 640px window floor (the two
 * numbers compose: 640 + 288 sidebar = 928), so it auto-closes — and
 * auto-RESTORES when the window widens again (owner choice: the sidebar
 * pops back, not a manual re-open). The whole behavior is one expression:
 * rendered = pref && !narrow, where pref is the persisted user choice.
 * Manual closes persist and stay closed; auto-close does not touch the
 * preference. Opening the sidebar while narrow asks the Electron shell to
 * widen the window to the threshold (window.lh.expandWindow, IPC in
 * electron/main.cjs) — the resize listener flips `narrow` and the sidebar
 * appears. In the plain browser there is no window to widen and no
 * suppression — a narrow tab opens the sidebar if the user says so.
 *
 * Mirrors SIDEBAR_AUTOCLOSE in electron/main.cjs — keep in sync.
 */
const SIDEBAR_AUTOCLOSE = 928;

// Module scope, guarded for SSR (the server has no navigator).
const IS_ELECTRON = typeof navigator !== "undefined" && navigator.userAgent.includes("Electron");

declare global {
	interface Window {
		/** Preload bridge (electron/preload.cjs) — Electron only, absent in the browser. */
		lh?: {
			/** Read-only host OS; determines the native-control gutter. */
			platform?: string;
			expandWindow: () => void;
			/** The zoom truth (owner round 7): subscribes to "lh:zoom" pushes; returns unsubscribe. */
			onZoom?: (cb: (factor: number) => void) => () => void;
			getZoom?: () => Promise<number>;
			/** Auto-update channel (Wave C, 2026-10-10): "lh:update-status" pushes once a staged update exists. */
			onUpdateStatus?: (cb: (status: { status: string; version: string | null }) => void) => () => void;
			installUpdate?: () => void;
			getUpdateStatus?: () => Promise<{ status: string; version: string | null } | null>;
			openUpdatePage?: () => void;
			/** Open a saved note's original file in the system's default app. */
			openNote?: (id: string) => Promise<{ ok: boolean; error?: string }>;
			pickFolder?: () => Promise<string | null>;
			openWatchedFolder?: (sub?: string) => Promise<{ ok: boolean; error?: string }>;
			/** Live reMarkable capture (2026-11-08): open windows, and one picture of a window. */
			listCaptureWindows?: () => Promise<{ ok: boolean; error?: string; windows?: Array<{ id: string; name: string; thumbnail: string }> }>;
			captureWindow?: (id: string, full?: boolean) => Promise<{ ok: boolean; error?: string; dataUrl?: string; width?: number; height?: number }>;
		};
	}
}

const SidebarContext = createContext<{ open: boolean; toggle: () => void }>({
	open: false,
	toggle: () => {},
});

export function useSidebar() {
	return useContext(SidebarContext);
}

export function SidebarProvider({ children }: { children: React.ReactNode }) {
	// Start closed so server and client first-render agree (no hydration
	// mismatch); the stored value is applied after mount.
	const [open, setOpen] = useState(false);
	const [narrow, setNarrow] = useState(false);
	const [mounted, setMounted] = useState(false);

	useEffect(() => {
		// Electron shell detection (merged chrome, 2026-09-17): keys the
		// .lh-electron CSS (app/globals.css) that turns the header bands
		// into the window's drag surface. Post-mount only — server HTML
		// and first client render must agree (no hydration mismatch),
		// and in the plain browser the class never appears.
		if (IS_ELECTRON) {
			document.documentElement.classList.add("lh-electron");
			document.documentElement.dataset.lhPlatform = window.lh?.platform ?? "";
		}

		// THE ZOOM TRUTH (owner round 7, 2026-10-05): ⌘±/⌘0 zoom the UI
		// (Electron zoomFactor) while the native traffic lights stay
		// physical-fixed — the CSS gutter lengths divide by this factor so
		// their RENDERED size never moves. getZoom covers the first-paint
		// race; every later change arrives as an lh:zoom push.
		const setZoomVar = (factor: number) =>
			document.documentElement.style.setProperty("--lh-zoom", String(factor));
		const off = window.lh?.onZoom?.(setZoomVar);
		void window.lh?.getZoom?.().then(setZoomVar);

		const stored = localStorage.getItem(STORAGE_KEY);
		// Default: open (first run introduces the sidebar).
		setOpen(stored === null ? true : stored === "1");
		setMounted(true);
		return () => off?.();
	}, []);

	// Narrow-window auto-close/auto-restore (see SIDEBAR_AUTOCLOSE note):
	// fires only on actual resizes — a boolean compare, no layout work.
	// Both this and the mount effect land before the first paint, so a
	// narrow window never flashes the open sidebar on load.
	useEffect(() => {
		if (!IS_ELECTRON) return; // plain-browser tabs open freely
		const onResize = () => setNarrow(window.innerWidth < SIDEBAR_AUTOCLOSE);
		onResize();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, []);

	const toggle = useCallback(() => {
		// Opening while narrow (auto-closed, or the user's own closed-at-
		// narrow): ask the shell to widen to the threshold — the resize
		// listener flips `narrow` and the sidebar appears. The preference
		// persists like any other open, so a restart at a narrow width
		// still auto-restores when widened.
		if (narrow && !open) {
			localStorage.setItem(STORAGE_KEY, "1");
			setOpen(true);
			window.lh?.expandWindow();
			return;
		}
		setOpen((v) => {
			localStorage.setItem(STORAGE_KEY, v ? "0" : "1");
			return !v;
		});
	}, [narrow, open]);

	// ⌘B: the global shortcut dispatches kbdEventForAction("toggle-sidebar")
	// and the context answers on exactly that name — the shared spelling
	// is the fix for the interlude bug (the listener sat on the pre-
	// convention name "lh:toggle-sidebar" while the dispatcher sent
	// "lh:kbd-toggle-sidebar", so ⌘B silently did nothing; owner
	// 2026-09-25).
	useEffect(() => {
		const event = kbdEventForAction("toggle-sidebar");
		const onToggle = () => toggle();
		window.addEventListener(event, onToggle);
		return () => window.removeEventListener(event, onToggle);
	}, [toggle]);

	const value = useMemo(() => ({ open: open && !narrow, toggle }), [open, narrow, toggle]);

	return (
		<SidebarContext.Provider value={value}>
			{/* transitions gated on mount: no slide-in flash on page load */}
			<div className={cn("lh-app-shell flex h-dvh overflow-hidden", mounted && "[&_.sidebar-motion]:transition-[width,margin,opacity]")}>{children}</div>
		</SidebarContext.Provider>
	);
}

/** Hamburger for page headers — only visible when the sidebar is closed.
 *
 *  Owner, round 6c: the toggle is ALWAYS MOUNTED, owning a slot whose
 *  width+margin animate in LOCKSTEP with the sidebar's own width
 *  transition (same duration-200, same easing, both gated on mount) —
 *  before, it mounted/unmounted in one frame, so its 48px footprint
 *  (button + gap) popped and dragged the title and chips sideways while
 *  the sidebar was still mid-slide. When open the slot is exactly zero
 *  (w-0 -mr-3: width 0, the negative margin cancels the header's gap-3),
 *  so resting layouts are pixel-identical to the old conditional render.
 *  The icon fades with the slot and is clipped by it as it collapses —
 *  no popping in either direction. */
export function SidebarToggle() {
	const { open, toggle } = useSidebar();
	return (
		<span
			className={cn(
				"sidebar-motion lh-no-drag relative flex h-9 shrink-0 overflow-hidden duration-200",
				open ? "w-0 -mr-3" : "w-9 mr-0 lh-closed-toggle",
			)}
		>
			<Hint label="Open sidebar" action="toggle-sidebar">
			<Button
				variant="ghost"
				size="icon"
				aria-label="Open sidebar"
				aria-hidden={open}
				tabIndex={open ? -1 : 0}
				onClick={toggle}
				className={cn("sidebar-motion duration-200", open ? "pointer-events-none opacity-0" : "opacity-100")}
			>
				{/* Owner, round 6: size-4, SAME as the close glyph — the toggle
				    must not grow when the sidebar is closed (it did: size-5 here).
				    The small look is the standard, both directions. */}
				<PanelLeftOpenIcon className="size-4" />
			</Button>
			</Hint>
		</span>
	);
}

/**
 * The row's status indicator (owner, minimal-color round): the braille
 * spinner, ONLY while a teach turn is in flight — monochrome motion, the
 * terminal's own glyph, existing exactly as long as the work does and
 * vanishing the moment it ends. Every other state renders NOTHING:
 * phases only advance (all sessions end in Teaching — phase-as-signal was
 * decoration, now retired app-wide), and question-pending is the dominant
 * RESTING state of real sessions — a resting state has no scan value, so
 * the meta line's "Waiting for input" text carries it. Idle is the
 * absence of a signal, by design.
 */
function SessionStatus({ busy }: { busy: boolean }) {
	if (!busy) return null;
	return <BrailleSpinner />;
}

/** Compact "how long ago": "just now", "5m ago", "3h ago", "2d ago",
 *  then a plain date. How long a session has been WAITING matters more
 *  than an absolute timestamp. Beyond a week the date renders ISO
 *  (YYYY-MM-DD, zero-padded) — the international standard: unambiguous
 *  in any locale and it sorts (owner, typography round 5; the old
 *  M/D/YYYY was the US convention. A user-locale setting can come later
 *  — trivial, a format function swap). Pure — exported for tests. */
export function timeAgo(iso: string, now = new Date()): string {
	const ms = now.getTime() - new Date(iso).getTime();
	if (ms < 60_000) return "just now";
	const min = Math.floor(ms / 60_000);
	if (min < 60) return `${min}m ago`;
	const h = Math.floor(min / 60);
	if (h < 24) return `${h}h ago`;
	const d = Math.floor(h / 24);
	if (d < 7) return `${d}d ago`;
	const date = new Date(iso);
	const mm = String(date.getMonth() + 1).padStart(2, "0");
	const dd = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${mm}-${dd}`;
}

/** The row's state, when it has one worth reading (waiting/working). */
function sessionState(chat: ChatListItem): string | null {
	if (chat.compacting) return "Compacting context";
	if (chat.pendingQuestion) return "Waiting for input";
	if ((chat.kind ?? "teach") === "practice" && chat.pendingProblem) return "Problem waiting";
	if (chat.busy) return "Working…";
	return null;
}

/** The row's second line: the session's kind, then its state when it has
 *  one, otherwise how long ago (sidebar refine, 2026-11-03). */
function sessionMeta(chat: ChatListItem): string {
	return `${sessionDisplay(chat).kindLabel} · ${sessionState(chat) ?? shortAgo(chat.updatedAt)}`;
}

const VARIANT_ICON: Record<SessionVariant, typeof BookOpenIcon> = {
	learn: BookOpenIcon,
	notes: FileTextIcon,
	practice: DumbbellIcon,
	drill: TargetIcon,
	review: RefreshCwIcon,
};

const VARIANT_TILE: Record<SessionVariant, string> = {
	learn: "bg-ink-soft text-foreground",
	notes: "bg-ink-soft text-muted-foreground",
	practice: "bg-ink-soft text-foreground",
	drill: "bg-warn-soft text-warn-ink",
	review: "bg-review-soft text-review-ink",
};

/** The kind tile: what sort of session this is, at a glance. Exported so
 *  the session header shows the same mark. With a class color (the
 *  calendar's `.cal-cN`), the tile takes that class's tint and ink, so a
 *  class's sessions read as one group; the icon still says the kind. */
export function SessionKindTile({ variant, classColor, className }: { variant: SessionVariant; classColor?: number; className?: string }) {
	const Icon = VARIANT_ICON[variant];
	const tinted = classColor !== undefined;
	return (
		<span
			aria-hidden="true"
			data-testid={`session-kind-${variant}`}
			data-class-color={tinted ? classColor : undefined}
			className={cn(
				"flex size-6.5 shrink-0 items-center justify-center rounded-[7px]",
				tinted ? `cal-c${classColor}` : VARIANT_TILE[variant],
				className,
			)}
			style={tinted ? { background: "var(--tint)", color: "var(--ink)" } : undefined}
		>
			<Icon className="size-3.5" strokeWidth={2.1} />
		</span>
	);
}

/** The kind tile in a session's own header, tinted with its class. Its
 *  own component, so the class fetch never re-renders the whole chat. */
export function SessionClassKindTile({ chatId, variant, className }: { chatId: string; variant: SessionVariant; className?: string }) {
	const colors = useSessionClassColors();
	return <SessionKindTile variant={variant} classColor={colors.get(chatId)} className={className} />;
}

/**
 * One session row (sidebar refine, 2026-11-03): the kind tile, the subject
 * with its kind and state underneath, and on the right a count chip for
 * drills and reviews ("1 weak spot"), the spinner while a turn runs, or a
 * dot when the session is waiting on you. Exported for render tests: a
 * pure function of the list item.
 */
export function SessionRow({
	chat,
	active,
	onOpen,
	kbdSelected = false,
	onContextMenu,
	classColor,
}: {
	chat: ChatListItem;
	active: boolean;
	/** The session's class color, when it belongs to a class. */
	classColor?: number;
	onOpen: () => void;
	/** Keyboard-cycle highlight (shortcut wave A: Alt+↑/↓ + Alt+Enter) —
	 *  visually distinct from the active session, which stays filled. */
	kbdSelected?: boolean;
	/** Right-click opens the context menu (wave 6: Rename / Delete). */
	onContextMenu?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
	const display = sessionDisplay(chat);
	const working = chat.busy || chat.compacting;
	const waiting = chat.pendingQuestion || ((chat.kind ?? "teach") === "practice" && chat.pendingProblem);
	return (
		<button
			type="button"
			onClick={onOpen}
			onContextMenu={onContextMenu}
			title={chat.title}
			data-testid={kbdSelected ? "session-row-kbd" : "session-row"}
			className={cn(
				"relative mb-px flex w-full items-center gap-2.5 rounded-[9px] px-2 py-1.5 text-left transition-colors hover:bg-ink-soft",
				active && "bg-ink-soft",
				kbdSelected && !active && "bg-ink-soft ring-1 ring-border",
			)}
		>
			<SessionKindTile variant={display.variant} classColor={classColor} />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[14.5px] leading-[1.25] font-semibold text-foreground">{display.name}</span>
				<span className="block truncate text-[12px] leading-[1.3] text-muted-foreground">{sessionMeta(chat)}</span>
			</span>
			{working ? (
				<SessionStatus busy />
			) : display.chip ? (
				<span
					data-testid="session-chip"
					className={cn(
						"shrink-0 rounded-full px-1.75 py-0.5 text-[11.5px] leading-tight font-semibold whitespace-nowrap",
						display.variant === "drill" ? "bg-warn-soft text-warn-ink" : "bg-review-soft text-review-ink",
					)}
				>
					{display.chip}
				</span>
			) : waiting ? (
				<span data-testid="session-waiting" aria-hidden="true" className="mr-1 size-[7px] shrink-0 rounded-full bg-foreground" />
			) : null}
		</button>
	);
}

/** The inline-rename row (wave 6): same geometry as SessionRow, but the
 *  name line becomes a text input holding the FULL stored title —
 *  select-all on entry (the click means "replace", the header rename's
 *  rule), Enter/blur commits, Esc discards. The meta line stays so the row
 *  never changes height mid-edit. */
export function RenameRow({
	chat,
	onCommit,
	onCancel,
	classColor,
}: {
	chat: ChatListItem;
	onCommit: (next: string) => void;
	onCancel: () => void;
	classColor?: number;
}) {
	const [draft, setDraft] = useState(chat.title);
	const inputRef = useRef<HTMLInputElement | null>(null);
	useEffect(() => {
		const el = inputRef.current;
		if (el) {
			el.focus();
			el.select();
		}
	}, []);
	return (
		<div
			data-testid="session-rename-row"
			className="relative mb-px flex w-full items-center gap-2.5 rounded-[9px] bg-ink-soft px-2 py-1.5"
		>
			<SessionKindTile variant={sessionDisplay(chat).variant} classColor={classColor} />
			<span className="flex min-w-0 w-full flex-col">
				<input
					ref={inputRef}
					value={draft}
					spellCheck={false}
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => onCommit(draft)}
					onKeyDown={(e) => {
						if (e.key === "Enter") e.currentTarget.blur();
						if (e.key === "Escape") {
							e.stopPropagation(); // discard, not also the sidebar/chat chains
							onCancel();
						}
					}}
					aria-label="Rename session"
					data-testid="session-rename-input"
					className="w-full min-w-0 truncate border-0 border-b border-border bg-transparent px-0 text-[14.5px] leading-tight font-semibold text-foreground outline-none"
				/>
				<span className="block truncate text-[12px] leading-[1.3] text-muted-foreground">{sessionMeta(chat)}</span>
			</span>
		</div>
	);
}

/** The three-way kind filter (practice sessions, owner 2026-10-04):
 *  Teaching / All / Practice — a client-side filter over the same
 *  snapshot, persisted in localStorage, defaulting to All. */
export type SessionKindFilter = "teach" | "all" | "practice";
const KIND_FILTER_KEY = "lh:session-kind-filter";
const GROUP_BY_KEY = "lh:sidebar-group-by";

/** One of the sidebar's three places (redesign wave, 2026-10-26): Today,
 *  Progress, Library. Sentence case at reading size, filled while you are
 *  on that page (or one of its sub-addresses). */
function NavRow({
	href,
	icon,
	label,
	testId,
	badge,
	hint,
	also = [],
}: {
	href: string;
	icon: React.ReactNode;
	label: string;
	testId: string;
	badge?: React.ReactNode;
	/** Screen-reader description of what the page holds. */
	hint: string;
	/** Other addresses that belong to this place (Progress owns /map). */
	also?: string[];
}) {
	const pathname = usePathname();
	const active = [href, ...also].some((p) => pathname === p || (p !== "/" && pathname.startsWith(`${p}/`)));
	return (
		<Link
			href={href}
			data-testid={testId}
			aria-current={active ? "page" : undefined}
			className={cn(
				"flex h-8.5 w-full items-center gap-2.5 rounded-lg px-2.5 text-[14.5px] transition-colors hover:bg-ink-soft [&_svg]:text-muted-foreground",
				active ? "bg-ink-soft font-semibold text-foreground [&_svg]:text-foreground" : "font-medium text-foreground/82",
			)}
		>
			{icon}
			<span className="flex-1">{label}</span>
			{badge}
			<span className="sr-only">{hint}</span>
		</Link>
	);
}

/** The Today row, badged with how many topics have decayed under the
 *  retention target (what Today's plan will ask you to review). Refetched
 *  when a turn settles (new answers), on navigation and on resync; a
 *  failed fetch just hides the badge. */
function TodayLink() {
	const [due, setDue] = useState<number | null>(null);
	const pathname = usePathname();
	const refresh = useCallback(async () => {
		try {
			const res = await fetch("/api/review");
			if (res.ok) setDue(((await res.json()) as { due: number }).due);
		} catch {
			setDue(null);
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);
	useServerEvent("turn-settled", () => void refresh());
	useServerResync(() => void refresh());
	return (
		<NavRow
			href="/"
			testId="open-today"
			icon={<SunIcon className="size-4" />}
			label="Today"
			hint="see today's plan: what to study first and what you are forgetting"
			badge={
				due !== null && due > 0 ? (
					<span data-testid="review-due-count" className="flex items-center gap-1.25 text-[12.5px] font-semibold tabular-nums text-warn-ink">
						<span aria-hidden="true" className="size-1.5 rounded-full bg-warn" />
						{due} due
					</span>
				) : undefined
			}
		/>
	);
}

/** Today's next plan step as the sidebar reads it from GET /api/briefing. */
function useNextPlanStep(): BriefingItem | null {
	const [next, setNext] = useState<BriefingItem | null>(null);
	const refresh = useCallback(async () => {
		try {
			const r = await fetch("/api/briefing", { cache: "no-store" });
			if (!r.ok) return;
			const d = (await r.json()) as { briefing: { plan?: { items: BriefingItem[] } } | null; done?: string[] };
			const done = new Set(d.done ?? []);
			setNext(d.briefing?.plan?.items.find((i) => !done.has(i.id)) ?? null);
		} catch {
			// transient blip: keep last known step
		}
	}, []);
	useEffect(() => {
		void refresh();
	}, [refresh]);
	useServerEvent("turn-settled", () => void refresh());
	useServerResync(() => void refresh());
	return next;
}

/** ONE WAY TO START (QoL pass, 2026-11-08): the primary button starts the
 *  next step of today's plan; its chevron opens the Start dialog for
 *  anything else. With no plan step left it is the plain Start studying
 *  button that opens the dialog. */
function NextStepStart({ onOpenDialog }: { onOpenDialog: () => void }) {
	const router = useRouter();
	const next = useNextPlanStep();
	const [starting, setStarting] = useState(false);
	const shortcut = (
		<kbd suppressHydrationWarning className="ml-auto font-sans text-xs font-medium opacity-60">
			{formatBinding(bindingForAction("new-session"))}
		</kbd>
	);
	if (!next) {
		return (
			<button
				type="button"
				data-testid="new-session"
				onClick={onOpenDialog}
				className="mx-3 mt-0.5 flex h-9.5 items-center gap-2.25 rounded-[9px] bg-primary px-3 text-[14.5px] font-semibold text-primary-foreground transition-opacity hover:opacity-90"
			>
				<PlayIcon className="size-3.5 fill-current" />
				Start studying
				<span className="sr-only">: learn, practise or review</span>
				{shortcut}
			</button>
		);
	}
	return (
		<div data-testid="start-split" className="mx-3 mt-0.5 flex items-stretch overflow-hidden rounded-[9px] bg-primary text-primary-foreground">
			<button
				type="button"
				data-testid="start-next-step"
				disabled={starting}
				onClick={async () => {
					setStarting(true);
					try {
						const target = await startPlanStep(next);
						if (target) router.push(target);
						else onOpenDialog();
					} catch {
						onOpenDialog();
					} finally {
						setStarting(false);
					}
				}}
				className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left transition-opacity hover:opacity-90 disabled:opacity-70"
			>
				<PlayIcon className="size-3.5 shrink-0 fill-current" />
				<span className="min-w-0">
					<span className="block truncate text-[14px] leading-tight font-semibold">{next.title}</span>
					<span className="block text-[12px] leading-tight opacity-70">
						{starting ? "Starting…" : `Next in today's plan · ${next.minutes} min`}
					</span>
				</span>
			</button>
			<Hint label="Start something else" action="new-session" side="right">
				<button
					type="button"
					data-testid="new-session"
					aria-label="Start something else: learn, practise or review"
					onClick={onOpenDialog}
					className="flex w-9 shrink-0 items-center justify-center border-l border-primary-foreground/20 transition-opacity hover:opacity-80"
				>
					<ChevronDownIcon className="size-4" />
				</button>
			</Hint>
		</div>
	);
}

function SessionsSidebar() {
	const { open, toggle } = useSidebar();
	const [chats, setChats] = useState<ChatListItem[] | null>(null);
	const [query, setQuery] = useState("");
	const [kindFilter, setKindFilter] = useState<SessionKindFilter>("all");
	const classColors = useSessionClassColors();
	const classes = useClasses();
	const [groupBy, setGroupByState] = useState<"date" | "class">("date");
	useEffect(() => {
		try {
			if (window.localStorage.getItem(GROUP_BY_KEY) === "class") setGroupByState("class");
		} catch {
			// private window: the default stays
		}
	}, []);
	const setGroupBy = useCallback((g: "date" | "class") => {
		setGroupByState(g);
		try {
			window.localStorage.setItem(GROUP_BY_KEY, g);
		} catch {
			// not remembered, still applied
		}
	}, []);
	useEffect(() => {
		const stored = window.localStorage.getItem(KIND_FILTER_KEY);
		if (stored === "teach" || stored === "all" || stored === "practice") setKindFilter(stored);
	}, []);
	const setFilter = useCallback((f: SessionKindFilter) => {
		setKindFilter(f);
		window.localStorage.setItem(KIND_FILTER_KEY, f);
	}, []);
	const pathname = usePathname();
	const router = useRouter();
	const { open: openSettings } = useSettingsDialog();

	/* Start studying (redesign wave): the Start dialog is the one door —
	   it creates the session only on Start, the draft view's contract. */
	const { open: openStart } = useStartDialog();

	/* FUZZY (owner round 8, 2026-10-05): subsequence match ranked by
	 * fuzzyScore — prefix beats word-boundary beats scattered. Empty query
	 * keeps the natural list order (scores are all 0, sort is stable). */
	const shown = useMemo(() => {
		const q = query.trim();
		let list = chats;
		if (list && kindFilter !== "all") {
			list = list.filter((c) => {
				const k = c.kind ?? "teach";
				return kindFilter === "practice" ? k === "study" || k === "practice" : k === kindFilter;
			});
		}
		if (!list) return list;
		if (!q) return list;
		return list
			.map((c) => ({ c, score: fuzzyScore(q, c.title) }))
			.filter((r): r is { c: (typeof list)[number]; score: number } => r.score !== null)
			.sort((a, b) => b.score - a.score)
			.map((r) => r.c);
	}, [chats, query, kindFilter]);

	/* BY CLASS (QoL pass, 2026-11-08): the same rows, grouped under their
	   class (most recent class first), then the sessions in no class. The
	   walk index follows this order too. A search always ranks by match. */
	const byClass = groupBy === "class" && !query.trim();
	const ordered = useMemo(() => {
		if (!shown || !byClass) return shown;
		const classOf = new Map(classes.flatMap((c) => c.sessions.map((id) => [id, c] as const)));
		const buckets = new Map<string, ChatListItem[]>();
		const loose: ChatListItem[] = [];
		for (const c of shown) {
			const k = classOf.get(c.id)?.key;
			if (k === undefined) loose.push(c);
			else buckets.set(k, [...(buckets.get(k) ?? []), c]);
		}
		return [...[...buckets.values()].flat(), ...loose];
	}, [shown, byClass, classes]);
	const classHeading = useMemo(() => {
		const classOf = new Map(classes.flatMap((c) => c.sessions.map((id) => [id, c] as const)));
		const counts = new Map<string, number>();
		for (const c of ordered ?? []) {
			const k = classOf.get(c.id)?.key ?? "";
			counts.set(k, (counts.get(k) ?? 0) + 1);
		}
		return { classOf, counts };
	}, [classes, ordered]);

	const refreshInFlightRef = useRef(false);
	const refresh = useCallback(async () => {
		// In-flight coalesce (S6): event bursts may land several refresh
		// calls at once — one fetch serves them all; anything newer arrives
		// with the next event's fetch.
		if (refreshInFlightRef.current) return;
		refreshInFlightRef.current = true;
		try {
			const res = await fetch("/api/chats", { cache: "no-store" });
			const d = (await res.json()) as { chats: ChatListItem[] };
			setChats(d.chats);
		} catch {
			// a transient failure keeps the last snapshot
			setChats((prev) => prev ?? []);
		} finally {
			refreshInFlightRef.current = false;
		}
	}, []);

	/* Instant rename propagation (2026-09-17): the chat header's rename
	   commits dispatch lh:chat-renamed; patch the snapshot in place instead
	   of waiting for the 2.5s poll. */
	useEffect(() => {
		const onRenamed = (e: Event) => {
			const { id, title } = (e as CustomEvent<{ id: string; title: string }>).detail;
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, title } : c)) : prev));
		};
		window.addEventListener("lh:chat-renamed", onRenamed);
		return () => window.removeEventListener("lh:chat-renamed", onRenamed);
	}, []);

	/* INSTANT TURN-STATE (owner, sidebar round 2026-10-02): the open
	   session broadcasts lh:turn-state the instant its turn starts
	   (submitted — the optimistic machine's own flip) and at settle —
	   busy mirrors the server's own definition (isTurnRunning), so the
	   patch is exact: spinner up the moment the action happens, cleared
	   and refetched once at settle (title/order move with turns). The
	   events channel is the backstop for everything only the server
	   knows: other windows, wake turns in unopened sessions. A start on
	   a chat not yet in the snapshot (a brand-new session) = one
	   immediate refresh instead of a patch. */
	const chatsRef = useRef(chats);
	chatsRef.current = chats;
	useEffect(() => {
		const onTurnState = (e: Event) => {
			const { id, running } = (e as CustomEvent<{ id: string; running: boolean }>).detail;
			if (running) {
				if (chatsRef.current?.some((c) => c.id === id)) {
					setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: true } : c)) : prev));
				} else {
					void refresh(); // the brand-new session: it isn't in the snapshot yet
				}
				return;
			}
			setChats((prev) => (prev ? prev.map((c) => (c.id === id ? { ...c, busy: false } : c)) : prev));
			void refresh(); // settle: the server snapshot is now truthful — land it now
		};
		window.addEventListener("lh:turn-state", onTurnState);
		return () => window.removeEventListener("lh:turn-state", onTurnState);
	}, [refresh]);

	/* PUSH (architecture S6, 2026-10-02): the 2.5s poll is RETIRED — the
	   last standing network poll in the app. List truth arrives as
	   events: chats-changed (create/rename/delete — the list-SHAPE
	   writes), and turn-started/turn-settled for EVERY chat (unfiltered:
	   any chat's turn flips busy/order/phase in this list). Announced
	   fetches ride the 250ms trailing debounce (the S4/S5 law); resync
	   (reconnect / dev-restart) is immediate. lh:turn-state +
	   lh:chat-renamed stay for same-tab INSTANTS — local beats any
	   round-trip. */
	const refreshRef = useRef(refresh);
	refreshRef.current = refresh;
	const eventDebounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	const scheduleEventRefresh = () => {
		if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		eventDebounceRef.current = setTimeout(() => {
			eventDebounceRef.current = undefined;
			void refreshRef.current();
		}, 250);
	};
	useServerEvent("chats-changed", scheduleEventRefresh);
	useServerEvent("turn-started", scheduleEventRefresh);
	useServerEvent("turn-settled", scheduleEventRefresh);
	useServerEvent("compaction-changed", scheduleEventRefresh);
	useServerResync(() => void refreshRef.current());
	useEffect(
		() => () => {
			if (eventDebounceRef.current) clearTimeout(eventDebounceRef.current);
		},
		[],
	);

	/* ── Keyboard seams (shortcut wave A, 2026-09-17; search-walk round
	   2026-10-10) ── ⌘⇧F focuses the search field — and THE SEARCH OWNS THE
	   WALK: ↑/↓ cycle the filtered list (wrap — "cycle"), Enter opens the
	   walked row, or the FIRST match when nothing is walked (owner,
	   2026-10-10 — the quick-open pattern: ⌘⇧F, type, Enter, done). The
	   Alt+↑/↓/↵ global cycle was RETIRED the same round: barely used,
	   felt laggy. The selection is a row index into `shown`, so the walk
	   follows whatever the query + kind filter leave. Mouse and keyboard
	   coexist: hovering doesn't claim, a click or an open clears the
	   selection. */
	const [kbdIndex, setKbdIndex] = useState<number | null>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const [searchOpen, setSearchOpen] = useState(false);
	const listRef = useRef<HTMLDivElement>(null);

	/* ── Wave 6 chunk A: context menu + inline rename + deletion ──
	   Right-click a session row → MenuShell: the two management actions
	   first (owner ruling), then — below a hairline — the extraction
	   coverage block (owner-locked redesign 2026-09-24, order refined
	   2026-09-24: Rename/Delete on top, the numbers + manual Extract
	   affordance at the bottom). The anchor is the row that was
	   right-clicked — assigned into a ref before the state flip so the
	   shell measures it on its first (hidden) pass. */
	const [ctxChatId, setCtxChatId] = useState<string | null>(null);
	const ctxAnchorRef = useRef<HTMLElement | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [deleting, setDeleting] = useState<ChatListItem | null>(null);

	const openContext = (e: React.MouseEvent<HTMLButtonElement>, chat: ChatListItem) => {
		e.preventDefault(); // suppress the native menu
		ctxAnchorRef.current = e.currentTarget;
		setCtxChatId(chat.id);
	};

	// The menu contract (agent-section's): any pointerdown outside the menu
	// or its row closes it; Esc is CLAIMED so it never also aborts a turn
	// or folds the sidebar. Right-clicking another row re-anchors: its
	// pointerdown closes this menu, its contextmenu opens the next.
	useEffect(() => {
		if (ctxChatId === null) return;
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (target instanceof Element && target.closest("[data-lh-menu]")) return;
			if (ctxAnchorRef.current?.contains(target)) return;
			setCtxChatId(null);
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") {
				e.stopPropagation();
				setCtxChatId(null);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [ctxChatId]);

	// Inline rename (owner ruling, wave 6): the row swaps to a text input;
	// commit rides the SAME plumbing as the header rename — PUT the title,
	// then lh:chat-renamed patches every listener (this sidebar's own
	// listener patches the snapshot instantly; an open chat header hears
	// it too). Esc discards; empty commit discards (the header's rules).
	const commitRename = useCallback(async (id: string, next: string) => {
		setRenamingId(null);
		const t = next.trim();
		if (t === "") return;
		try {
			const res = await fetch(`/api/chats/${id}`, {
				method: "PUT",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ title: t }),
			});
			if (!res.ok) throw new Error(`rename failed: ${res.status}`);
			window.dispatchEvent(new CustomEvent("lh:chat-renamed", { detail: { id, title: t } }));
		} catch (err) {
			console.error("rename failed:", err); // keep the old title
		}
	}, []);

	// Delete success: patch the list instantly (the poll is the backstop),
	// navigate home if the open session died (the chat view unmounts —
	// drafts die with it, no orphan bubbles), and announce the graph
	// revision so the graph view refetches (deletion is the one writer
	// the status poll can't see — no run ever transitions some→none).
	const onDeleted = useCallback(
		(id: string, _mode: ChatDeleteMode, graphRevision: number) => {
			setDeleting(null);
			setChats((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
			if (pathname === `/chat/${id}`) router.push("/");
			window.dispatchEvent(new CustomEvent("lh:graph-revision", { detail: { revision: graphRevision } }));
		},
		[pathname, router],
	);

	useEffect(() => {
		const onFocusSearch = () => {
			if (!open) toggle();
			// The field mounts behind the icon: open it, then focus once it
			// exists. A clipped (overflow-hidden) input still focuses — the
			// sidebar's slide-in doesn't gate the keystroke.
			setSearchOpen(true);
			requestAnimationFrame(() => searchRef.current?.focus());
		};
		window.addEventListener("lh:kbd-sessions-search", onFocusSearch);
		return () => window.removeEventListener("lh:kbd-sessions-search", onFocusSearch);
	}, [open, toggle]);

	// Keep the kbd-selected row in view (the rows are the container's only
	// buttons, so the index matches).
	useEffect(() => {
		if (kbdIndex === null) return;
		listRef.current?.querySelectorAll("button")[kbdIndex]?.scrollIntoView({ block: "nearest" });
	}, [kbdIndex]);

	useEffect(() => {
		if (!open) return;
		void refresh();
		// Opening refetches; while open, the events channel owns
		// freshness (S6) — no interval, nothing standing.
	}, [open, refresh]);

	return (
		<aside
			className={cn("sidebar-motion shrink-0 overflow-hidden duration-200", open ? "w-72" : "w-0")}
			aria-hidden={!open}
		>
			<div className="flex h-full w-72 flex-col border-r bg-sidebar">
				{/* LH wordmark — the owner's header; close toggle sits at the edge.
				    Merged chrome (2026-09-17): in Electron this band is the
				    window's drag surface and starts after the traffic lights
				    (.lh-lights-gutter); in the browser those classes are inert. */}
				<div className="lh-drag lh-lights-gutter flex items-center justify-between px-4 py-3">
					{/* The owner's mark (2026-09-17) replaces the "LH" text — still the
					    home link, still vertically centered by the band's items-center.
					    The 92px .lh-lights-gutter keeps it clear of the traffic lights
					    with the lights' own edge-inset as the gap. */}
					{/* Hover mirrors the ghost toggle buttons (owner ask, 2026-09-17):
					    same size-9 chip geometry, same hover:bg-accent treatment. */}
					<Hint
						// To the RIGHT of the logo (owner, subtlety round
						// 2026-09-25). Home is Today since the redesign wave; the
						// knowledge map's ⌘G moved with it to /map.
						label="Today"
						side="right"
					>
						<Link
							href="/"
							aria-label="Home"
							className="lh-no-drag flex h-9 shrink-0 items-center gap-2.25 rounded-md px-1 transition-colors hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50"
						>
							<SocratesMark className="size-5.5" />
							{/* The wordmark (redesign wave): the app's name in the title face. */}
							<span className="text-lg font-bold tracking-[-0.01em]">Socrates</span>
						</Link>
					</Hint>
					<Hint label="Close sidebar" action="toggle-sidebar">
						<Button
							variant="ghost"
							size="icon"
							aria-label="Close sidebar"
							onClick={toggle}
							className="lh-no-drag size-7 rounded-[7px] text-muted-foreground"
						>
							<PanelLeftCloseIcon className="size-4" />
						</Button>
					</Hint>
				</div>

				{/* THE REDESIGN NAV (2026-10-26): one primary door, then three
				    places. Start studying opens the Start dialog (Learn /
				    Practice / Review), which replaced the Teaching and
				    Practice doors.
				    Today / Progress / Library replace the six all-caps links
				    (Calibration and Review live in Progress, Notes in Library). */}
				<div className="flex flex-col gap-3.5">
					<NextStepStart onOpenDialog={() => openStart()} />
					<nav aria-label="Main" className="mx-2 flex flex-col gap-px">
						<TodayLink />
						<NavRow
							href="/progress"
							testId="open-progress"
							also={["/map"]}
							icon={<ChartLineIcon className="size-4" />}
							label="Progress"
							hint="see what you are forgetting, how your confidence compares with your accuracy, and your knowledge map"
						/>
						<NavRow
							href="/library"
							testId="open-library"
							icon={<BookOpenIcon className="size-4" />}
							label="Library"
							hint="see the notes you imported and every session"
						/>
					</nav>
				</div>

				{/* The Sessions heading (sidebar refine, 2026-11-03): a quiet label
				    with the search behind an icon; the field opens in its place
				    (click, or the sessions-search shortcut) and folds back when
				    it is left empty. */}
				<div className="mt-4.5 mr-3.5 mb-1.5 ml-4.5 flex h-7 items-center gap-1">
					{searchOpen || query ? (
						<span className="relative flex-1">
							<Input
								ref={searchRef}
								data-testid="session-search"
								value={query}
								autoFocus
								onChange={(e) => {
									setQuery(e.target.value);
									// The list reorders under the query every keystroke —
									// a stale walk index would point at the wrong row.
									setKbdIndex(null);
								}}
								onBlur={(e) => {
									if (!e.currentTarget.value.trim()) setSearchOpen(false);
								}}
							onKeyDown={(e) => {
								if (e.key === "Escape") {
									e.stopPropagation();
									setQuery("");
									setKbdIndex(null);
									e.currentTarget.blur();
									return;
								}
								// Modified keys belong to the surface (⇧↵ etc.).
								if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
								const n = ordered?.length ?? 0;
								if (n === 0) return;
								if (e.key === "ArrowDown" || e.key === "ArrowUp") {
									// The rows move, not the caret.
									e.preventDefault();
									const dir = e.key === "ArrowDown" ? 1 : -1;
									setKbdIndex((i) =>
										i === null || i >= n ? (dir === 1 ? 0 : n - 1) : (i + dir + n) % n,
										);
									return;
								}
								if (e.key === "Enter") {
									const target = ordered![kbdIndex !== null && kbdIndex < n ? kbdIndex : 0];
									if (!target) return;
									e.preventDefault();
									router.push(`/chat/${target.id}`);
									setKbdIndex(null);
									e.currentTarget.blur();
								}
							}}
								placeholder="Search sessions…"
								aria-label="Search sessions"
								className="h-7 rounded-md border-border bg-surface pr-7 pl-7 text-[13.5px] placeholder:text-muted-foreground/70"
							/>
							<SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground/70" />
							<button
								type="button"
								aria-label="Clear search"
								onMouseDown={(e) => e.preventDefault()}
								onClick={() => {
									setQuery("");
									setKbdIndex(null);
									setSearchOpen(false);
								}}
								className="absolute top-1/2 right-1 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
							>
								<XIcon className="size-3.5" />
							</button>
						</span>
					) : (
						<>
							<span className="flex-1 text-[12.5px] font-semibold tracking-[0.01em] text-muted-foreground">Sessions</span>
							<Hint label="Search sessions" action="sessions-search" side="bottom">
								<button
									type="button"
									data-testid="session-search-open"
									aria-label="Search sessions"
									onClick={() => setSearchOpen(true)}
									className="flex size-7 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-ink-soft hover:text-foreground"
								>
									<SearchIcon className="size-3.5" />
								</button>
							</Hint>
						</>
					)}
				</div>

				{/* The kind filter as small pills (sidebar refine): All first. */}
				<div className="mx-3 mb-1 flex items-center gap-1" data-testid="session-kind-filter">
					{(["all", "teach", "practice"] as const).map((f) => (
						<button
							key={f}
							type="button"
							data-testid={`kind-filter-${f}`}
							onClick={() => setFilter(f)}
							className={cn(
								"rounded-full border px-2.5 py-[3px] text-[13px] leading-tight transition-colors",
								kindFilter === f
									? "border-border bg-card font-semibold text-foreground"
									: "border-transparent! text-muted-foreground hover:text-foreground",
							)}
						>
							{f === "teach" ? "Learn" : f === "all" ? "All" : "Study"}
						</button>
					))}
					<div role="radiogroup" aria-label="Group sessions by" data-testid="session-group-by" className="ml-auto flex rounded-full bg-ink-soft p-0.5 text-[12.5px]">
						{(["date", "class"] as const).map((g) => (
							<button
								key={g}
								type="button"
								role="radio"
								aria-checked={groupBy === g}
								data-testid={`group-by-${g}`}
								onClick={() => setGroupBy(g)}
								className={cn(
									"rounded-full px-2 py-[2px] leading-tight transition-colors",
									groupBy === g ? "bg-card font-semibold text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
								)}
							>
								{g === "date" ? "Date" : "Class"}
							</button>
						))}
					</div>
				</div>

				<div ref={listRef} className="flex-1 overflow-y-auto px-2 pt-0.5 pb-2">
					{shown === null || ordered === null ? (
						<div className="px-2 py-4 text-xs text-muted-foreground">Loading…</div>
					) : shown.length === 0 ? (
						<div className="px-2 py-4 text-xs text-muted-foreground">
							{query.trim() ? "No sessions match." : "No sessions yet."}
						</div>
					) : (
						ordered.map((c, i) => {
							// Date headings (sidebar refine) only for the plain
							// list: a search ranks by match, not by time.
							let heading: React.ReactNode = null;
							if (byClass) {
								const cls = classHeading.classOf.get(c.id);
								const prev = i > 0 ? classHeading.classOf.get(ordered[i - 1]!.id) : undefined;
								if (i === 0 || cls?.key !== prev?.key) {
									const count = classHeading.counts.get(cls?.key ?? "") ?? 0;
									heading = cls ? (
										<Link
											key={`g-${c.id}`}
											href={`/class/${encodeURIComponent(cls.key)}`}
											data-testid="session-class-group"
											className={cn(`cal-c${cls.color}`, "group/cls mt-1.5 flex items-center gap-2 rounded-md px-2.5 pt-2 pb-1 text-[12.5px] font-semibold text-foreground/80 hover:text-foreground")}
										>
											<span aria-hidden="true" className="size-2.5 shrink-0 rounded-[3px] bg-(--bar)" />
											<span className="min-w-0 truncate">{cls.label}</span>
											<span className="font-normal text-muted-foreground">{count}</span>
											<ChevronRightIcon className="ml-auto size-3.5 text-muted-foreground opacity-60 group-hover/cls:opacity-100" />
										</Link>
									) : (
										<div key={`g-${c.id}`} data-testid="session-class-group" className="mt-1.5 flex items-center gap-2 px-2.5 pt-2 pb-1 text-[12.5px] font-semibold text-muted-foreground">
											Not in a class <span className="font-normal">{count}</span>
										</div>
									);
								}
							} else {
								const group = query.trim() ? null : dateGroup(c.updatedAt);
								heading =
									group !== null && (i === 0 || dateGroup(ordered[i - 1]!.updatedAt) !== group) ? (
										<div key={`g-${c.id}`} data-testid="session-group" className="px-2.5 pt-2.5 pb-1 text-[12px] text-muted-foreground">
											{group}
										</div>
									) : null;
							}
							const row =
								renamingId === c.id ? (
									<RenameRow
										key={c.id}
										chat={c}
										onCommit={(next) => void commitRename(c.id, next)}
										onCancel={() => setRenamingId(null)}
										classColor={classColors.get(c.id)}
									/>
								) : (
									<SessionRow
										key={c.id}
										chat={c}
										active={pathname === `/chat/${c.id}`}
										kbdSelected={i === kbdIndex}
										onOpen={() => {
											setKbdIndex(null);
											router.push(`/chat/${c.id}`);
										}}
										onContextMenu={(e) => openContext(e, c)}
										classColor={classColors.get(c.id)}
									/>
								);
							return heading ? [heading, row] : row;
						})
					)}
				</div>

					{/* Background agents (owner, sidebar round): the section is
					    ALWAYS here — empty means empty (the header sits alone); it
					    populates and grows when processes run. The session list is
					    flex-1, so this pins to the bottom. Sidebar closed = the
					    learner opted out (no ambient signal, user decision). */}
					<ActivitySection
						leading={
							<Hint label="Settings" action="open-settings" side="right">
								<button
									type="button"
									onClick={() => openSettings()}
									data-testid="settings-entry"
									className="flex h-8.5 flex-1 items-center gap-2 rounded-lg px-2.5 text-[13.5px] font-medium text-muted-foreground transition-colors hover:bg-ink-soft hover:text-foreground"
								>
									<SettingsIcon className="size-3.75" />
									Settings
								</button>
							</Hint>
						}
					/>
				</div>

				{/* The context menu (wave 6 + the extraction-UX redesign): the
				    coverage block above, then exactly two management actions
				    (owner ruling — no more). MenuShell owns placement/focus/arrow
				    cycling; the dismissal effect above owns the contract. */}
				{ctxChatId !== null && (
					<MenuShell
						anchorRef={ctxAnchorRef}
						testid="session-context-menu"
						preferredSide="down"
						menuClass="flex w-52 flex-col gap-0.5 rounded-xl border bg-card p-2 text-xs shadow-xl"
					>
						{/* The two management actions first, then the extraction block
						    (owner refinement round, 2026-09-24): Rename/Delete stay at the
						    top, the coverage numbers + Extract affordance sit below the
						    hairline — the block is info + a stateful affordance, the
						    actions above it. Fetched on menu open (the block mounts WITH
						    the menu); 409 = benign. Renders nothing on a failed read. */}
						<button
							type="button"
							data-testid="ctx-rename"
							onClick={() => {
								setRenamingId(ctxChatId);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							Rename
						</button>
						{/* Export as Markdown (owner, release polish 2026-10-06): the
					    session-markdown engine's user-facing debut — same-origin
						    anchor download; the route's Content-Disposition names the
						    file. Sits with the management actions, above Delete (the
						    destructive action stays last — the danger-fence law). */}
						<button
							type="button"
							data-testid="ctx-export-md"
							onClick={() => {
								const chatId = ctxChatId;
								setCtxChatId(null);
								const a = document.createElement("a");
								a.href = `/api/chats/${chatId}/markdown`;
								a.download = ""; // the route's filename wins
								document.body.appendChild(a);
								a.click();
								a.remove();
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-foreground transition-colors hover:bg-accent"
						>
							Export as Markdown…
						</button>
						<button
							type="button"
							data-testid="ctx-delete"
							onClick={() => {
								const target = chats?.find((c) => c.id === ctxChatId);
								if (target) setDeleting(target);
								setCtxChatId(null);
							}}
							className="flex items-center rounded-lg px-2.5 py-1.5 text-left text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
						>
							Delete…
						</button>
						<div className="my-0.5 border-t border-border/60" aria-hidden="true" />
						<CoverageMenuBlock chatId={ctxChatId} />
					</MenuShell>
				)}

				{/* The two-option delete dialog (wave 6) — portaled to body
				    by the component itself, lives here for state locality. */}
				<DeleteSessionDialog
					chat={deleting}
					onClose={() => setDeleting(null)}
					onDeleted={onDeleted}
				/>
			</aside>
	);
}

/** The app frame: sidebar inline + content. Rendered once in the root layout. */
export function AppShell({ children }: { children: React.ReactNode }) {
	return (
		<SettingsDialogProvider>
		<StartDialogProvider>
			<SessionsSidebar />
			<main className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
			{/* The single document-level keydown listener (keyboard wave A) —
			    after the content in the tree, but it's window-level so order only
			    matters for the events it dispatches, never for DOM priority. */}
			<KeyboardShortcuts />
		</StartDialogProvider>
		</SettingsDialogProvider>
	);
}
