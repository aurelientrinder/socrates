"use client";

import { useEffect, useState } from "react";
import { LogOutIcon } from "lucide-react";

export function SignOutButton() {
	const [authEnabled, setAuthEnabled] = useState(false);

	useEffect(() => {
		let cancelled = false;
		fetch("/api/auth/status", { cache: "no-store" })
			.then((res) => (res.ok ? res.json() : null))
			.then((data: { authEnabled?: boolean } | null) => {
				if (!cancelled && data?.authEnabled === true) {
					setAuthEnabled(true);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, []);

	if (!authEnabled) return null;

	async function onSignOut() {
		try {
			await fetch("/api/auth/logout", { method: "POST" });
		} finally {
			window.location.assign("/login");
		}
	}

	return (
		<button
			type="button"
			onClick={() => void onSignOut()}
			aria-label="Sign out"
			title="Sign out"
			data-testid="sign-out-button"
			className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-ink-soft hover:text-foreground"
		>
			<LogOutIcon className="size-3.75" />
		</button>
	);
}
