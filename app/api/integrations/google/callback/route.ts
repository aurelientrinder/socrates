import { completeGoogleSignIn } from "@/src/server";

export const dynamic = "force-dynamic";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function renderHtml(title: string, body: string, autoClose: boolean): string {
	const script = autoClose ? `<script>setTimeout(function(){window.close();},1200);</script>` : "";
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;max-width:460px;margin:14vh auto;padding:0 24px;color:#111;line-height:1.5}
  h1{font-size:1.25rem;margin:0 0 8px}
  p{color:#444;margin:0 0 20px}
  a{color:#0f52ba;text-decoration:none;font-weight:500}
  a:hover{text-decoration:underline}
</style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(body)}</p>
  <a href="/">Return to Socrates</a>
  ${script}
</body>
</html>`;
}

export async function GET(req: Request) {
	const result = await completeGoogleSignIn(new URL(req.url).searchParams);
	const headers = {
		"Content-Type": "text/html; charset=utf-8",
		"Cache-Control": "no-store",
		"Referrer-Policy": "no-referrer",
		"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'",
	};
	if (result.ok) {
		const msg = result.email
			? `Connected as ${result.email}. You can close this tab and return to Socrates.`
			: "Google Calendar is connected. You can close this tab and return to Socrates.";
		return new Response(renderHtml("Google Calendar connected", msg, true), { status: 200, headers });
	}
	return new Response(renderHtml("Google Calendar sign-in", result.message, false), {
		status: result.status,
		headers,
	});
}
