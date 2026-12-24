import {
	getAuthMode,
	getEffectiveHost,
	parseCookieHeader,
	SESSION_COOKIE_NAME,
	verifySessionToken,
} from "@/src/server";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
	const host = getEffectiveHost(request.headers);
	const mode = getAuthMode(host);
	const cookieValue = parseCookieHeader(request.headers.get("cookie"), SESSION_COOKIE_NAME);
	const authEnabled = mode === "enabled";
	const authenticated = mode === "local-bypass" || (mode === "enabled" && verifySessionToken(cookieValue));

	return Response.json(
		{ authEnabled, authenticated },
		{ headers: { "Cache-Control": "no-store" } },
	);
}
