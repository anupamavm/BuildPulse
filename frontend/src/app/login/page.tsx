"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { apiFetch, readJson } from "../components/api";
import { User, useAuth } from "../components/auth";
import { btnPrimary, errorBox, inputClass, labelClass } from "../components/ui";

function nextPath() {
	const next = new URLSearchParams(window.location.search).get("next") ?? "/";
	// Only same-site paths, never another origin.
	return next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

export default function LoginPage() {
	const router = useRouter();
	const { user, loading, setUser } = useAuth();
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		if (!loading && user) router.replace(nextPath());
	}, [loading, user, router]);

	async function submit(event: React.FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError("");

		try {
			const response = await apiFetch("/api/v1/auth/login", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ email, password }),
			});
			const data = await readJson<{ user: User }>(response);
			setUser(data.user);
			router.replace(data.user.must_change_password ? "/account?first=1" : nextPath());
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not sign in.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<main className="flex min-h-screen items-center justify-center px-5 py-10">
			<div className="w-full max-w-sm">
				<div className="mb-6 text-center">
					<div className="text-3xl">🏗️</div>
					<h1 className="mt-2 text-2xl font-bold tracking-tight">Site Reporter</h1>
					<p className="mt-1 text-sm text-slate-500">Sign in to continue</p>
				</div>

				<form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
					{error && <div className={errorBox} role="alert">{error}</div>}

					<label className={`block ${labelClass}`}>
						Email
						<input
							className={inputClass}
							type="email"
							autoComplete="username"
							required
							autoFocus
							value={email}
							onChange={(e) => setEmail(e.target.value)}
						/>
					</label>

					<label className={`block ${labelClass}`}>
						Password
						<input
							className={inputClass}
							type="password"
							autoComplete="current-password"
							required
							value={password}
							onChange={(e) => setPassword(e.target.value)}
						/>
					</label>

					<button type="submit" className={`${btnPrimary} w-full`} disabled={busy}>
						{busy ? "Signing in…" : "Sign in"}
					</button>

					<p className="text-center text-xs text-slate-500">
						Forgot your password? Ask your admin to reset it.
					</p>
				</form>
			</div>
		</main>
	);
}
