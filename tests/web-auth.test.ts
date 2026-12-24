import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
	authorizeWebRequest,
	buildClearSessionCookie,
	buildSessionCookie,
	checkLoginRateLimit,
	clearLoginFailures,
	createSessionToken,
	getAuthMode,
	isLoopbackHost,
	isSecureRequest,
	parseCookieHeader,
	recordLoginFailure,
	resetLoginRateLimitStore,
	sanitizeNextPath,
	SESSION_COOKIE_NAME,
	SESSION_MAX_AGE_SECONDS,
	verifyPassword,
	verifySessionToken,
} from "../src/server/web-auth.ts";

describe("isLoopbackHost", () => {
	it("accepts loopback hosts with optional ports and *.localhost", () => {
		assert.equal(isLoopbackHost("localhost"), true);
		assert.equal(isLoopbackHost("localhost:3000"), true);
		assert.equal(isLoopbackHost("127.0.0.1"), true);
		assert.equal(isLoopbackHost("127.0.0.1:3000"), true);
		assert.equal(isLoopbackHost("[::1]"), true);
		assert.equal(isLoopbackHost("[::1]:3000"), true);
		assert.equal(isLoopbackHost("::1"), true);
		assert.equal(isLoopbackHost("foo.localhost"), true);
		assert.equal(isLoopbackHost("foo.localhost:3000"), true);
	});

	it("rejects non-loopback and missing hosts", () => {
		assert.equal(isLoopbackHost("example.com"), false);
		assert.equal(isLoopbackHost("socrates.up.railway.app"), false);
		assert.equal(isLoopbackHost("localhost.evil.com"), false);
		assert.equal(isLoopbackHost(null), false);
		assert.equal(isLoopbackHost(undefined), false);
		assert.equal(isLoopbackHost(""), false);
	});
});

describe("getAuthMode", () => {
	it("returns enabled when SOCRATES_PASSWORD is set regardless of host", () => {
		assert.equal(getAuthMode("socrates.up.railway.app", { SOCRATES_PASSWORD: "secret" }), "enabled");
		assert.equal(getAuthMode("localhost:3000", { SOCRATES_PASSWORD: "secret" }), "enabled");
	});

	it("returns local-bypass on loopback without password", () => {
		assert.equal(getAuthMode("localhost:3000", {}), "local-bypass");
		assert.equal(getAuthMode("127.0.0.1:3000", { SOCRATES_PASSWORD: "   " }), "local-bypass");
	});

	it("fails closed as misconfigured outside loopback without password", () => {
		assert.equal(getAuthMode("socrates.up.railway.app", {}), "misconfigured");
		assert.equal(getAuthMode(null, {}), "misconfigured");
	});
});

describe("verifyPassword", () => {
	const env = { SOCRATES_PASSWORD: "correct-horse-battery-staple" };

	it("matches exact password and rejects wrong/empty/unset", () => {
		assert.equal(verifyPassword("correct-horse-battery-staple", env), true);
		assert.equal(verifyPassword("wrong-password", env), false);
		assert.equal(verifyPassword("", env), false);
		assert.equal(verifyPassword("correct-horse-battery-staple", {}), false);
		assert.equal(verifyPassword("   ", { SOCRATES_PASSWORD: "   " }), false);
	});
});

describe("session tokens", () => {
	const now = 1_700_000_000_000;

	it("creates and verifies valid tokens with password-derived secret", () => {
		const env = { SOCRATES_PASSWORD: "pw1" };
		const token = createSessionToken(env, now);
		assert.equal(verifySessionToken(token, env, now), true);
		assert.equal(verifySessionToken(token, env, now + (SESSION_MAX_AGE_SECONDS - 1) * 1000), true);
	});

	it("rejects expired tokens", () => {
		const env = { SOCRATES_PASSWORD: "pw1" };
		const token = createSessionToken(env, now);
		assert.equal(verifySessionToken(token, env, now + SESSION_MAX_AGE_SECONDS * 1000), false);
	});

	it("rejects tampered payload or signature", () => {
		const env = { SOCRATES_PASSWORD: "pw1" };
		const token = createSessionToken(env, now);
		const [payload, sig] = token.split(".");
		const tamperedPayload = Buffer.from(JSON.stringify({ v: 1, exp: 9_999_999_999 })).toString("base64url");
		assert.equal(verifySessionToken(`${tamperedPayload}.${sig}`, env, now), false);
		assert.equal(verifySessionToken(`${payload}.${sig}x`, env, now), false);
		assert.equal(verifySessionToken("not-a-token", env, now), false);
		assert.equal(verifySessionToken(undefined, env, now), false);
	});

	it("invalidates password-derived tokens when password rotates", () => {
		const token = createSessionToken({ SOCRATES_PASSWORD: "old-password" }, now);
		assert.equal(verifySessionToken(token, { SOCRATES_PASSWORD: "new-password" }, now), false);
	});

	it("prefers explicit SOCRATES_SESSION_SECRET over password-derived secret", () => {
		const env1 = { SOCRATES_PASSWORD: "pw1", SOCRATES_SESSION_SECRET: "shared-secret" };
		const env2 = { SOCRATES_PASSWORD: "pw2", SOCRATES_SESSION_SECRET: "shared-secret" };
		const envOther = { SOCRATES_PASSWORD: "pw1", SOCRATES_SESSION_SECRET: "other-secret" };
		const token = createSessionToken(env1, now);
		assert.equal(verifySessionToken(token, env2, now), true);
		assert.equal(verifySessionToken(token, envOther, now), false);
	});
});

describe("cookies", () => {
	it("parses cookie header and builds session/clear cookies", () => {
		const token = "abc.def";
		const cookie = buildSessionCookie(token, true);
		assert.ok(cookie.startsWith(`${SESSION_COOKIE_NAME}=abc.def;`));
		assert.ok(cookie.includes("HttpOnly"));
		assert.ok(cookie.includes("SameSite=Lax"));
		assert.ok(cookie.includes("Path=/"));
		assert.ok(cookie.includes("; Secure"));

		const insecure = buildSessionCookie(token, false);
		assert.equal(insecure.includes("; Secure"), false);

		const cleared = buildClearSessionCookie(true);
		assert.ok(cleared.includes("Max-Age=0"));
		assert.ok(cleared.includes("; Secure"));

		assert.equal(parseCookieHeader(`other=1; ${SESSION_COOKIE_NAME}=abc.def`, SESSION_COOKIE_NAME), "abc.def");
		assert.equal(parseCookieHeader("other=1", SESSION_COOKIE_NAME), null);
		assert.equal(parseCookieHeader(null, SESSION_COOKIE_NAME), null);
	});

	it("detects secure requests via x-forwarded-proto", () => {
		assert.equal(isSecureRequest(new Headers({ "x-forwarded-proto": "https" })), true);
		assert.equal(isSecureRequest(new Headers({ "x-forwarded-proto": "http", host: "localhost:3000" })), false);
	});
});

describe("sanitizeNextPath", () => {
	it("keeps safe relative paths and rejects open redirects or /login", () => {
		assert.equal(sanitizeNextPath("/chat/123?a=1"), "/chat/123?a=1");
		assert.equal(sanitizeNextPath("/"), "/");
		assert.equal(sanitizeNextPath("//evil.com"), "/");
		assert.equal(sanitizeNextPath("https://evil.com"), "/");
		assert.equal(sanitizeNextPath("/\\evil"), "/");
		assert.equal(sanitizeNextPath("/login"), "/");
		assert.equal(sanitizeNextPath("/login?next=/foo"), "/");
		assert.equal(sanitizeNextPath("/login/reset"), "/");
		assert.equal(sanitizeNextPath("chat/123"), "/");
		assert.equal(sanitizeNextPath(null), "/");
	});
});

describe("authorizeWebRequest", () => {
	const prodEnv = { SOCRATES_PASSWORD: "secret" };
	const prodHeaders = new Headers({ host: "socrates.up.railway.app" });

	it("allows public routes even when unauthenticated or misconfigured", () => {
		for (const p of ["/api/health", "/login", "/api/auth/login", "/api/auth/logout", "/api/auth/status"]) {
			assert.deepEqual(authorizeWebRequest(p, prodHeaders, undefined, {}), { action: "allow" });
		}
	});

	it("returns misconfigured when no password is set on non-loopback host", () => {
		assert.deepEqual(authorizeWebRequest("/", prodHeaders, undefined, {}), { action: "misconfigured" });
		assert.deepEqual(authorizeWebRequest("/api/chats", prodHeaders, undefined, {}), { action: "misconfigured" });
	});

	it("returns unauthorized-api for unauth /api/* and redirect-login for pages", () => {
		assert.deepEqual(authorizeWebRequest("/api/chats", prodHeaders, undefined, prodEnv), {
			action: "unauthorized-api",
		});
		assert.deepEqual(authorizeWebRequest("/chat/1", prodHeaders, undefined, prodEnv), {
			action: "redirect-login",
		});
	});

	it("allows requests with valid session cookie", () => {
		const token = createSessionToken(prodEnv);
		assert.deepEqual(authorizeWebRequest("/api/chats", prodHeaders, token, prodEnv), { action: "allow" });
		assert.deepEqual(authorizeWebRequest("/", prodHeaders, token, prodEnv), { action: "allow" });
	});

	it("allows loopback bypass and rejects cross-origin API calls on localhost", () => {
		const localGet = new Headers({ host: "localhost:3000" });
		assert.deepEqual(authorizeWebRequest("/", localGet, undefined, {}), { action: "allow" });
		assert.deepEqual(authorizeWebRequest("/api/chats", localGet, undefined, {}), { action: "allow" });

		const localSameOrigin = new Headers({ host: "localhost:3000", origin: "http://localhost:3000" });
		assert.deepEqual(authorizeWebRequest("/api/chats", localSameOrigin, undefined, {}), { action: "allow" });

		const localCrossOrigin = new Headers({ host: "localhost:3000", origin: "https://evil.com" });
		assert.deepEqual(authorizeWebRequest("/api/chats", localCrossOrigin, undefined, {}), {
			action: "unauthorized-api",
		});
	});
});

describe("login rate limiter", () => {
	beforeEach(() => resetLoginRateLimitStore());

	it("locks after 10 failures within window and resets on clear or window expiry", () => {
		const ip = "203.0.113.10";
		const t0 = 1_700_000_000_000;
		for (let i = 0; i < 9; i++) {
			recordLoginFailure(ip, t0);
			assert.deepEqual(checkLoginRateLimit(ip, t0), { ok: true });
		}
		recordLoginFailure(ip, t0);
		const blocked = checkLoginRateLimit(ip, t0);
		assert.equal(blocked.ok, false);
		if (!blocked.ok) assert.ok(blocked.retryAfterSec > 0);

		// Clearing resets immediately.
		clearLoginFailures(ip);
		assert.deepEqual(checkLoginRateLimit(ip, t0), { ok: true });

		// Window expiry resets automatically.
		for (let i = 0; i < 10; i++) recordLoginFailure(ip, t0);
		assert.equal(checkLoginRateLimit(ip, t0).ok, false);
		assert.deepEqual(checkLoginRateLimit(ip, t0 + 15 * 60 * 1000 + 1), { ok: true });
	});
});
