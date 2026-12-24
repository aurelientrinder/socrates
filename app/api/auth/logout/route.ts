import { buildClearSessionCookie, isSecureRequest } from "@/src/server";

export const dynamic = "force-dynamic";

export function POST(request: Request) {
	const secure = isSecureRequest(request.headers);
	return Response.json(
		{ ok: true },
		{
			headers: {
				"Cache-Control": "no-store",
				"Set-Cookie": buildClearSessionCookie(secure),
			},
		},
	);
}
