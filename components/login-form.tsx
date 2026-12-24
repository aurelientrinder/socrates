"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

export function LoginForm({
	nextPath,
	misconfigured = false,
}: {
	nextPath: string;
	misconfigured?: boolean;
}) {
	const [password, setPassword] = useState("");
	const [error, setError] = useState<string | null>(
		misconfigured ? "Authentication is not configured. Set SOCRATES_PASSWORD in your environment." : null,
	);
	const [submitting, setSubmitting] = useState(false);

	async function onSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (misconfigured || submitting) return;
		setError(null);
		setSubmitting(true);
		try {
			const res = await fetch("/api/auth/login", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ password }),
			});
			if (!res.ok) {
				const body = (await res.json().catch(() => null)) as { error?: string } | null;
				setError(body?.error ?? "Unable to sign in.");
				setSubmitting(false);
				return;
			}
			window.location.assign(nextPath);
		} catch {
			setError("Network error. Please try again.");
			setSubmitting(false);
		}
	}

	return (
		<main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
			<div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-sm">
				<div className="mb-6 space-y-1.5">
					<h1 className="text-xl font-semibold tracking-tight text-foreground">Socrates</h1>
					<p className="text-sm text-muted-foreground">Enter your password to continue.</p>
				</div>
				<form onSubmit={onSubmit} className="space-y-4">
					<div className="space-y-1.5">
						<label htmlFor="password" className="text-sm font-medium text-foreground">
							Password
						</label>
						<input
							id="password"
							name="password"
							type="password"
							autoFocus
							autoComplete="current-password"
							required
							disabled={misconfigured || submitting}
							value={password}
							onChange={(e) => setPassword(e.target.value)}
							className="flex h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-sm text-foreground shadow-xs outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
						/>
					</div>
					{error ? (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					) : null}
					<Button type="submit" className="w-full" disabled={misconfigured || submitting || !password}>
						{submitting ? "Signing in…" : "Sign in"}
					</Button>
				</form>
			</div>
		</main>
	);
}
