import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "socrates_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export type AuthMode = "enabled" | "local-bypass" | "misconfigured";

export type WebAuthDecision =
	| { action: "allow" }
	| { action: "misconfigured" }
	| { action: "unauthorized-api" }
	| { action: "redirect-login" };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PUBLIC_PATHS = new Set([
	"/api/health",
	"/login",
	"/api/auth/login",
	"/api/auth/logout",
	"/api/auth/status",
]);

const MAX_LOGIN_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

interface RateLimitEntry {
	failures: number;
	resetAt: number;
}

const RATE_LIMIT_KEY = "__socratesLoginRateLimit";

function getRateLimitStore(): Map<string, RateLimitEntry> {
	const g = globalThis as Record<string, unknown>;
	let store = g[RATE_LIMIT_KEY];
	if (!(store instanceof Map)) {
		store = new Map<string, RateLimitEntry>();
		g[RATE_LIMIT_KEY] = store;
	}
	return store as Map<string, RateLimitEntry>;
}

/** "localhost:3000" → "localhost"; "[::1]:3000" → "[::1]"; "::1" → "::1". */
function hostnameOf(host: string): string {
	const value = host.trim().toLowerCase();
	if (LOOPBACK_HOSTS.has(value)) return value;
	if (value.startsWith("[")) {
		const end = value.indexOf("]");
		return end === -1 ? value : value.slice(0, end + 1);
	}
	const colon = value.lastIndexOf(":");
	return colon === -1 ? value : value.slice(0, colon);
}

function firstHeaderValue(value: string | null | undefined): string | null {
	if (!value) return null;
	const first = value.split(",")[0]?.trim();
	return first || null;
}

export function isLoopbackHost(host: string | null | undefined): boolean {
	if (!host) return false;
	const name = hostnameOf(host);
	return LOOPBACK_HOSTS.has(name) || name.endsWith(".localhost");
}

export function getEffectiveHost(headers: Headers): string | null {
	return firstHeaderValue(headers.get("x-forwarded-host")) ?? firstHeaderValue(headers.get("host"));
}

export function getClientIp(headers: Headers): string {
	return firstHeaderValue(headers.get("x-forwarded-for")) ?? firstHeaderValue(headers.get("x-real-ip")) ?? "unknown";
}

export function getAuthMode(
	host: string | null | undefined,
	env: Record<string, string | undefined> = process.env,
): AuthMode {
	if (env.SOCRATES_PASSWORD?.trim()) return "enabled";
	if (isLoopbackHost(host)) return "local-bypass";
	return "misconfigured";
}

export function verifyPassword(
	candidate: string,
	env: Record<string, string | undefined> = process.env,
): boolean {
	const expected = env.SOCRATES_PASSWORD?.trim();
	if (!expected || typeof candidate !== "string") return false;
	const candidateDigest = createHash("sha256").update(candidate, "utf8").digest();
	const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
	return timingSafeEqual(candidateDigest, expectedDigest);
}

function getSigningSecret(env: Record<string, string | undefined>): string | null {
	const explicit = env.SOCRATES_SESSION_SECRET?.trim();
	if (explicit) return explicit;
	const password = env.SOCRATES_PASSWORD?.trim();
	if (!password) return null;
	return createHmac("sha256", password).update("socrates-session-v1").digest("base64url");
}

export function createSessionToken(
	env: Record<string, string | undefined> = process.env,
	nowMs: number = Date.now(),
): string {
	const secret = getSigningSecret(env);
	if (!secret) {
		throw new Error("Cannot create session token: SOCRATES_PASSWORD or SOCRATES_SESSION_SECRET is not set.");
	}
	const payload = {
		v: 1,
		exp: Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SECONDS,
	};
	const payloadB64Url = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	const sigB64Url = createHmac("sha256", secret).update(payloadB64Url).digest("base64url");
	return `${payloadB64Url}.${sigB64Url}`;
}

export function verifySessionToken(
	token: string | null | undefined,
	env: Record<string, string | undefined> = process.env,
	nowMs: number = Date.now(),
): boolean {
	if (!token || typeof token !== "string") return false;
	const dot = token.indexOf(".");
	if (dot <= 0 || dot !== token.lastIndexOf(".") || dot === token.length - 1) return false;
	const payloadB64Url = token.slice(0, dot);
	const sigB64Url = token.slice(dot + 1);

	const secret = getSigningSecret(env);
	if (!secret) return false;

	const expectedSig = createHmac("sha256", secret).update(payloadB64Url).digest("base64url");
	const actualBuf = Buffer.from(sigB64Url, "utf8");
	const expectedBuf = Buffer.from(expectedSig, "utf8");
	if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
		return false;
	}

	try {
		const parsed = JSON.parse(Buffer.from(payloadB64Url, "base64url").toString("utf8")) as {
			v?: unknown;
			exp?: unknown;
		};
		return (
			parsed !== null &&
			typeof parsed === "object" &&
			parsed.v === 1 &&
			typeof parsed.exp === "number" &&
			Number.isFinite(parsed.exp) &&
			parsed.exp > Math.floor(nowMs / 1000)
		);
	} catch {
		return false;
	}
}

export function parseCookieHeader(cookieHeader: string | null, name: string): string | null {
	if (!cookieHeader) return null;
	const parts = cookieHeader.split(";");
	for (const part of parts) {
		const eq = part.indexOf("=");
		if (eq === -1) continue;
		const key = part.slice(0, eq).trim();
		if (key !== name) continue;
		const raw = part.slice(eq + 1).trim();
		try {
			return decodeURIComponent(raw);
		} catch {
			return raw;
		}
	}
	return null;
}

export function isSecureRequest(headers: Headers): boolean {
	const proto = firstHeaderValue(headers.get("x-forwarded-proto"));
	if (proto?.toLowerCase() === "https") return true;
	return process.env.NODE_ENV === "production" && !isLoopbackHost(getEffectiveHost(headers));
}

export function buildSessionCookie(token: string, secure: boolean): string {
	return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}${secure ? "; Secure" : ""}`;
}

export function buildClearSessionCookie(secure: boolean): string {
	return `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function sanitizeNextPath(next: string | null | undefined): string {
	if (!next || typeof next !== "string") return "/";
	if (!next.startsWith("/")) return "/";
	if (next.startsWith("//") || next.startsWith("/\\")) return "/";
	if (/[\r\n\0]/.test(next)) return "/";
	try {
		const url = new URL(next, "http://localhost");
		if (url.origin !== "http://localhost") return "/";
		if (url.pathname === "/login" || url.pathname.startsWith("/login/")) return "/";
		return `${url.pathname}${url.search}${url.hash}`;
	} catch {
		return "/";
	}
}

export function checkLoginRateLimit(
	ip: string,
	nowMs: number = Date.now(),
): { ok: true } | { ok: false; retryAfterSec: number } {
	const store = getRateLimitStore();
	const entry = store.get(ip);
	if (!entry) return { ok: true };
	if (nowMs >= entry.resetAt) {
		store.delete(ip);
		return { ok: true };
	}
	if (entry.failures >= MAX_LOGIN_FAILURES) {
		return { ok: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000)) };
	}
	return { ok: true };
}

export function recordLoginFailure(ip: string, nowMs: number = Date.now()): void {
	const store = getRateLimitStore();
	const entry = store.get(ip);
	if (!entry || nowMs >= entry.resetAt) {
		store.set(ip, { failures: 1, resetAt: nowMs + LOGIN_WINDOW_MS });
		return;
	}
	entry.failures += 1;
}

export function clearLoginFailures(ip: string): void {
	getRateLimitStore().delete(ip);
}

export function resetLoginRateLimitStore(): void {
	getRateLimitStore().clear();
}

function isLoopbackOriginAllowed(headers: Headers): boolean {
	const origin = headers.get("origin");
	if (origin === null) return true; // same-origin GET/HEAD, curl, server-side self calls
	if (origin === "null") return false; // sandboxed iframe / file: page
	try {
		const url = new URL(origin);
		return (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHost(url.host);
	} catch {
		return false;
	}
}

export function authorizeWebRequest(
	pathname: string,
	headers: Headers,
	cookieValue: string | undefined,
	env: Record<string, string | undefined> = process.env,
): WebAuthDecision {
	if (PUBLIC_PATHS.has(pathname)) return { action: "allow" };

	const mode = getAuthMode(getEffectiveHost(headers), env);
	if (mode === "misconfigured") return { action: "misconfigured" };

	if (mode === "local-bypass") {
		if (pathname.startsWith("/api/") && !isLoopbackOriginAllowed(headers)) {
			return { action: "unauthorized-api" };
		}
		return { action: "allow" };
	}

	if (verifySessionToken(cookieValue, env)) return { action: "allow" };
	return pathname.startsWith("/api/") ? { action: "unauthorized-api" } : { action: "redirect-login" };
}
