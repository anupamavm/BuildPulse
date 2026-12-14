"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { apiJson } from "../components/api";
import { ROLE_LABELS, User, useAuth } from "../components/auth";
import {
	btnPrimary,
	cardClass,
	errorBox,
	inputClass,
	labelClass,
	pageClass,
	successBox,
} from "../components/ui";

export default function AccountPage() {
	const router = useRouter();
	const { user, setUser, can } = useAuth();
	const [first, setFirst] = useState(false);
	const [current, setCurrent] = useState("");
	const [next, setNext] = useState("");
	const [confirm, setConfirm] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	useEffect(() => {
		setFirst(new URLSearchParams(window.location.search).get("first") === "1");
	}, []);

	if (!user) return null;

	async function changePassword(event: React.FormEvent) {
		event.preventDefault();
		setError("");
		setSuccess("");

		if (next.length < 8) return setError("Use at least 8 characters.");
		if (next !== confirm) return setError("The new passwords don't match.");

		setBusy(true);
		try {
			const data = await apiJson<{ user: User }>("/api/v1/auth/change-password", {
				method: "POST",
				body: JSON.stringify({ current_password: current, new_password: next }),
			});
			setUser(data.user);
			setCurrent("");
			setNext("");
			setConfirm("");
			if (first) {
				router.replace("/");
			} else {
				setSuccess("Password changed. Your other sessions were signed out.");
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not change the password.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<main className={`${pageClass} max-w-[640px]`}>
			<h1 className="text-2xl font-bold tracking-tight">My account</h1>

			{user.must_change_password && (
				<div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
					Welcome! Choose your own password to continue. Your admin set a temporary one.
				</div>
			)}

			<section className={`${cardClass} mt-5`}>
				<dl className="grid gap-3 text-sm sm:grid-cols-2">
					<div>
						<dt className="text-slate-500">Name</dt>
						<dd className="font-semibold">{user.full_name}</dd>
					</div>
					<div>
						<dt className="text-slate-500">Role</dt>
						<dd className="font-semibold">{ROLE_LABELS[user.role]}</dd>
					</div>
					<div>
						<dt className="text-slate-500">Email</dt>
						<dd className="font-semibold">{user.email}</dd>
					</div>
					<div>
						<dt className="text-slate-500">Phone</dt>
						<dd className="font-semibold">{user.phone || "—"}</dd>
					</div>
				</dl>
				<p className="mt-4 text-xs text-slate-500">
					To change your name, email or phone, ask an admin.
				</p>
			</section>

			<section className={`${cardClass} mt-5`}>
				<h2 className="text-lg font-semibold">Password</h2>

				{can.isSuperAdmin ? (
					<p className="mt-2 text-sm text-slate-600">
						The super admin password is set in the server&apos;s <code>.env</code> file
						(<code>SUPERADMIN_PASSWORD</code>). Change it there and restart the API.
					</p>
				) : (
					<form onSubmit={changePassword} className="mt-4 space-y-4">
						{error && <div className={errorBox} role="alert">{error}</div>}
						{success && <div className={successBox}>{success}</div>}

						<label className={`block ${labelClass}`}>
							{user.must_change_password ? "Temporary password" : "Current password"}
							<input
								className={inputClass}
								type="password"
								autoComplete="current-password"
								required
								value={current}
								onChange={(e) => setCurrent(e.target.value)}
							/>
						</label>
						<label className={`block ${labelClass}`}>
							New password
							<input
								className={inputClass}
								type="password"
								autoComplete="new-password"
								minLength={8}
								required
								value={next}
								onChange={(e) => setNext(e.target.value)}
							/>
							<span className="block text-xs font-normal text-slate-500">At least 8 characters.</span>
						</label>
						<label className={`block ${labelClass}`}>
							Confirm new password
							<input
								className={inputClass}
								type="password"
								autoComplete="new-password"
								required
								value={confirm}
								onChange={(e) => setConfirm(e.target.value)}
							/>
						</label>
						<button type="submit" className={btnPrimary} disabled={busy}>
							{busy ? "Saving…" : "Change password"}
						</button>
					</form>
				)}
			</section>
		</main>
	);
}
