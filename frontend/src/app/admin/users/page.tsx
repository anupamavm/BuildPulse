"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiJson } from "../../components/api";
import { ROLE_LABELS, RequirePermission, User, UserRole, useAuth } from "../../components/auth";
import {
	blankToNull,
	btnLink,
	btnPrimary,
	btnSecondary,
	cardClass,
	errorBox,
	formatDate,
	inputClass,
	labelClass,
	pageClass,
	successBox,
} from "../../components/ui";

type Draft = {
	full_name: string;
	email: string;
	phone: string;
	job_title: string;
	role: UserRole;
	password: string;
};

const emptyDraft = (role: UserRole): Draft => ({
	full_name: "",
	email: "",
	phone: "",
	job_title: "",
	role,
	password: "",
});

const roleBadge: Record<UserRole, string> = {
	super_admin: "bg-purple-100 text-purple-800",
	admin: "bg-blue-100 text-blue-800",
	supervisor: "bg-amber-100 text-amber-800",
	employee: "bg-slate-100 text-slate-700",
};

const ROLE_HELP: Record<UserRole, string> = {
	super_admin: "",
	admin: "Clients, people, templates, materials, project creation and report approval.",
	supervisor: "Creates projects and writes daily reports for their projects.",
	employee: "Views the projects they are assigned to, their status and next steps.",
};

/** Readable temporary password, e.g. "maple-river-4821". */
function temporaryPassword() {
	const words = ["maple", "river", "stone", "cedar", "brick", "steel", "amber", "delta", "orbit", "frost", "lumen", "pixel"];
	const random = new Uint32Array(3);
	crypto.getRandomValues(random);
	return `${words[random[0] % words.length]}-${words[random[1] % words.length]}-${1000 + (random[2] % 9000)}`;
}

export default function UsersPage() {
	const { user: me, can } = useAuth();
	const manageableRoles: UserRole[] = can.manageAdmins
		? ["admin", "supervisor", "employee"]
		: ["supervisor", "employee"];

	const [users, setUsers] = useState<User[]>([]);
	const [loading, setLoading] = useState(true);
	const [filter, setFilter] = useState<UserRole | "all">("all");
	const [showInactive, setShowInactive] = useState(false);
	const [query, setQuery] = useState("");

	const [draft, setDraft] = useState<Draft | null>(null);
	const [editing, setEditing] = useState<User | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");

	const load = useCallback(async () => {
		try {
			setUsers(await apiJson<User[]>(`/api/v1/users?include_inactive=${showInactive}`));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load people.");
		} finally {
			setLoading(false);
		}
	}, [showInactive]);

	useEffect(() => {
		if (can.manageUsers) load();
	}, [can.manageUsers, load]);

	const visible = useMemo(() => {
		const q = query.trim().toLowerCase();
		return users.filter(
			(user) =>
				(filter === "all" || user.role === filter) &&
				(!q || `${user.full_name} ${user.email} ${user.job_title ?? ""}`.toLowerCase().includes(q)),
		);
	}, [users, filter, query]);

	const counts = useMemo(() => {
		const result: Partial<Record<UserRole, number>> = {};
		for (const user of users) result[user.role] = (result[user.role] ?? 0) + 1;
		return result;
	}, [users]);

	function startCreate(role: UserRole) {
		setEditing(null);
		setDraft({ ...emptyDraft(role), password: temporaryPassword() });
		setError("");
		setNotice("");
	}

	function startEdit(user: User) {
		setEditing(user);
		setDraft({
			full_name: user.full_name,
			email: user.email,
			phone: user.phone ?? "",
			job_title: user.job_title ?? "",
			role: user.role,
			password: "",
		});
		setError("");
		setNotice("");
	}

	async function save(event: React.FormEvent) {
		event.preventDefault();
		if (!draft) return;
		setBusy(true);
		setError("");

		try {
			if (editing) {
				const { password: _, ...fields } = draft;
				await apiJson(`/api/v1/users/${editing.id}`, {
					method: "PATCH",
					body: JSON.stringify(blankToNull(fields)),
				});
				setNotice(`Saved ${draft.full_name}.`);
			} else {
				await apiJson("/api/v1/users", { method: "POST", body: JSON.stringify(blankToNull(draft)) });
				setNotice(
					`Added ${draft.full_name}. Share their temporary password: ${draft.password} — they'll choose their own when they first sign in.`,
				);
			}
			setDraft(null);
			setEditing(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save.");
		} finally {
			setBusy(false);
		}
	}

	async function setActive(user: User, active: boolean) {
		if (!active && !window.confirm(`Deactivate ${user.full_name}? They will be signed out and can't sign in.`)) return;
		setError("");
		try {
			await apiJson(`/api/v1/users/${user.id}`, {
				method: "PATCH",
				body: JSON.stringify({ is_active: active }),
			});
			setNotice(`${user.full_name} ${active ? "reactivated" : "deactivated"}.`);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update.");
		}
	}

	async function resetPassword(user: User) {
		const password = temporaryPassword();
		if (!window.confirm(`Reset the password for ${user.full_name}? They'll be signed out.`)) return;
		setError("");
		try {
			await apiJson(`/api/v1/users/${user.id}/reset-password`, {
				method: "POST",
				body: JSON.stringify({ password }),
			});
			setNotice(`New temporary password for ${user.full_name}: ${password}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not reset the password.");
		}
	}

	const canEdit = (user: User) => user.id !== me?.id && manageableRoles.includes(user.role);

	return (
		<RequirePermission allowed={can.manageUsers}>
			<main className={pageClass}>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<div>
						<h1 className="text-2xl font-bold tracking-tight">People</h1>
						<p className="mt-1 text-sm text-slate-500">
							{can.manageAdmins
								? "Admins, site supervisors and employees."
								: "Site supervisors and employees."}
						</p>
					</div>
					<div className="flex flex-wrap gap-2">
						{manageableRoles.map((role) => (
							<button key={role} type="button" className={role === "employee" ? btnPrimary : btnSecondary} onClick={() => startCreate(role)}>
								+ {ROLE_LABELS[role]}
							</button>
						))}
					</div>
				</div>

				<div className="mt-4 space-y-3">
					{error && <div className={errorBox} role="alert">{error}</div>}
					{notice && <div className={successBox} role="status">{notice}</div>}
				</div>

				{draft && (
					<form onSubmit={save} className={`${cardClass} mt-5 space-y-4 border-blue-200`}>
						<h2 className="text-lg font-semibold">
							{editing ? `Edit ${editing.full_name}` : `New ${ROLE_LABELS[draft.role].toLowerCase()}`}
						</h2>

						<div className="grid gap-4 sm:grid-cols-2">
							<label className={labelClass}>
								Full name *
								<input className={inputClass} required minLength={2} value={draft.full_name} onChange={(e) => setDraft({ ...draft, full_name: e.target.value })} />
							</label>
							<label className={labelClass}>
								Email (sign-in) *
								<input className={inputClass} type="email" required value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
							</label>
							<label className={labelClass}>
								Phone
								<input className={inputClass} type="tel" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
							</label>
							<label className={labelClass}>
								Job title / trade
								<input className={inputClass} placeholder="e.g. Electrician, Foreman" value={draft.job_title} onChange={(e) => setDraft({ ...draft, job_title: e.target.value })} />
							</label>
							<label className={labelClass}>
								Role *
								<select className={inputClass} value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as UserRole })}>
									{manageableRoles.map((role) => (
										<option key={role} value={role}>{ROLE_LABELS[role]}</option>
									))}
								</select>
								<span className="block text-xs font-normal text-slate-500">{ROLE_HELP[draft.role]}</span>
							</label>
							{!editing && (
								<label className={labelClass}>
									Temporary password *
									<div className="flex gap-2">
										<input className={`${inputClass} font-mono`} required minLength={8} value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} />
										<button type="button" className={btnSecondary} title="Generate another" onClick={() => setDraft({ ...draft, password: temporaryPassword() })}>↻</button>
									</div>
									<span className="block text-xs font-normal text-slate-500">They must change it when they first sign in.</span>
								</label>
							)}
						</div>

						<div className="flex gap-2">
							<button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Saving…" : editing ? "Save changes" : "Add person"}</button>
							<button type="button" className={btnSecondary} onClick={() => { setDraft(null); setEditing(null); }}>Cancel</button>
						</div>
					</form>
				)}

				<div className="mt-6 flex flex-wrap items-center gap-2">
					{(["all", ...(can.isSuperAdmin ? ["super_admin"] : []), "admin", "supervisor", "employee"] as (UserRole | "all")[]).map((role) => (
						<button
							key={role}
							type="button"
							onClick={() => setFilter(role)}
							className={`rounded-full px-3 py-1.5 text-sm font-semibold ${filter === role ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"}`}>
							{role === "all" ? `All (${users.length})` : `${ROLE_LABELS[role]} (${counts[role] ?? 0})`}
						</button>
					))}
					<input className={`${inputClass} ml-auto max-w-56`} placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search people" />
					<label className="flex items-center gap-2 text-sm text-slate-600">
						<input type="checkbox" className="h-4 w-4 accent-blue-700" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
						Show deactivated
					</label>
				</div>

				<div className="mt-4 overflow-hidden rounded-2xl border border-slate-200 bg-white">
					{loading ? (
						<p className="p-6 text-sm text-slate-500">Loading…</p>
					) : visible.length === 0 ? (
						<p className="p-6 text-sm text-slate-500">Nobody here yet.</p>
					) : (
						<ul className="divide-y divide-slate-100">
							{visible.map((user) => (
								<li key={user.id} className={`flex flex-wrap items-center gap-3 px-5 py-4 ${user.is_active ? "" : "opacity-60"}`}>
									<div className="min-w-0 flex-1">
										<div className="flex flex-wrap items-center gap-2">
											<strong className="font-semibold text-slate-900">{user.full_name}</strong>
											<span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${roleBadge[user.role]}`}>{ROLE_LABELS[user.role]}</span>
											{!user.is_active && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Deactivated</span>}
											{user.must_change_password && user.is_active && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800">Hasn&apos;t signed in yet</span>}
										</div>
										<p className="mt-0.5 truncate text-sm text-slate-500">
											{user.email}
											{user.job_title && ` · ${user.job_title}`}
											{user.phone && ` · ${user.phone}`}
										</p>
										<p className="text-xs text-slate-400">Last sign-in: {user.last_login_at ? formatDate(user.last_login_at) : "never"}</p>
									</div>

									{user.role === "super_admin" ? (
										<span className="text-xs text-slate-500">Managed in .env</span>
									) : canEdit(user) ? (
										<div className="flex flex-wrap gap-3">
											<button type="button" className={btnLink} onClick={() => startEdit(user)}>Edit</button>
											{user.is_active && <button type="button" className={btnLink} onClick={() => resetPassword(user)}>Reset password</button>}
											<button type="button" className={`text-sm font-semibold ${user.is_active ? "text-red-700 hover:text-red-900" : "text-emerald-700 hover:text-emerald-900"}`} onClick={() => setActive(user, !user.is_active)}>
												{user.is_active ? "Deactivate" : "Reactivate"}
											</button>
										</div>
									) : null}
								</li>
							))}
						</ul>
					)}
				</div>
			</main>
		</RequirePermission>
	);
}
