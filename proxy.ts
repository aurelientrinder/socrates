import { NextResponse, type NextRequest } from "next/server";
import { authorizeWebRequest, sanitizeNextPath, SESSION_COOKIE_NAME } from "./src/server/web-auth.ts";

function buildLoginRedirectUrl(request: NextRequest, nextTarget: string): URL {
	const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
	const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
	const base =
		forwardedHost && forwardedProto
			? `${forwardedProto}://${forwardedHost}`
			: request.nextUrl.origin;
	const url = new URL("/login", base);
	if (nextTarget !== "/") {
		url.searchParams.set("next", nextTarget);
	}
	return url;
}

export function proxy(request: NextRequest) {
	const { pathname, search } = request.nextUrl;
	const cookieValue = request.cookies.get(SESSION_COOKIE_NAME)?.value;
	const decision = authorizeWebRequest(pathname, request.headers, cookieValue);

	switch (decision.action) {
		case "allow":
			return NextResponse.next();
		case "misconfigured":
			return NextResponse.json(
				{ error: "Authentication is not configured. Set SOCRATES_PASSWORD in your environment." },
				{ status: 503, headers: { "Cache-Control": "no-store" } },
			);
		case "unauthorized-api":
			return NextResponse.json(
				{ error: "Authentication required." },
				{ status: 401, headers: { "Cache-Control": "no-store" } },
			);
		case "redirect-login": {
			const nextTarget = sanitizeNextPath(`${pathname}${search}`);
			return NextResponse.redirect(buildLoginRedirectUrl(request, nextTarget), 307);
		}
	}
}

export const config = {
	matcher: ["/((?!_next/static|_next/image|icon\\.svg|manifest\\.webmanifest|sw\\.js|fonts/|worklets/|favicon\\.ico).*)"],
};
