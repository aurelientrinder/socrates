import {
	buildSessionCookie,
	checkLoginRateLimit,
	clearLoginFailures,
	createSessionToken,
	getAuthMode,
	getClientIp,
	getEffectiveHost,
	isSecureRequest,
	recordLoginFailure,
	verifyPassword,
} from "@/src/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
	const host = getEffectiveHost(request.headers);
	const mode = getAuthMode(host);

	if (mode === "misconfigured") {
		return Response.json(
			{ error: "Authentication is not configured. Set SOCRATES_PASSWORD in your environment." },
			{ status: 503, headers: { "Cache-Control": "no-store" } },
		);
	}

	if (mode === "local-bypass") {
		return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
	}

	const ip = getClientIp(request.headers);
	const limit = checkLoginRateLimit(ip);
	if (!limit.ok) {
		return Response.json(
			{ error: "Too many failed attempts. Please try again later." },
			{
				status: 429,
				headers: {
					"Cache-Control": "no-store",
					"Retry-After": String(limit.retryAfterSec),
				},
			},
		);
	}

	let password = "";
	try {
		const body = (await request.json()) as { password?: unknown };
		if (typeof body?.password === "string") password = body.password;
	} catch {
		return Response.json(
			{ error: "Invalid request body." },
			{ status: 400, headers: { "Cache-Control": "no-store" } },
		);
	}

	if (!verifyPassword(password)) {
		recordLoginFailure(ip);
		return Response.json(
			{ error: "Incorrect password." },
			{ status: 401, headers: { "Cache-Control": "no-store" } },
		);
	}

	clearLoginFailures(ip);
	const token = createSessionToken();
	const secure = isSecureRequest(request.headers);

	return Response.json(
		{ ok: true },
		{
			headers: {
				"Cache-Control": "no-store",
				"Set-Cookie": buildSessionCookie(token, secure),
			},
		},
	);
}
