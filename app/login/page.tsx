import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import {
	getAuthMode,
	getEffectiveHost,
	sanitizeNextPath,
	SESSION_COOKIE_NAME,
	verifySessionToken,
} from "@/src/server";

export const dynamic = "force-dynamic";

export default async function LoginPage({
	searchParams,
}: {
	searchParams: Promise<{ next?: string | string[] }>;
}) {
	const params = await searchParams;
	const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
	const nextPath = sanitizeNextPath(rawNext);

	const headerStore = await headers();
	const mode = getAuthMode(getEffectiveHost(headerStore));

	if (mode === "local-bypass") {
		redirect(nextPath);
	}

	if (mode === "enabled") {
		const cookieStore = await cookies();
		const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
		if (verifySessionToken(token)) {
			redirect(nextPath);
		}
	}

	return <LoginForm nextPath={nextPath} misconfigured={mode === "misconfigured"} />;
}
