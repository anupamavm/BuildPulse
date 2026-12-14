"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiJson } from "../../components/api";
import { RequirePermission, useAuth } from "../../components/auth";
import {
	blankToNull,
	btnLink,
	btnPrimary,
	btnSecondary,
	cardClass,
	errorBox,
	inputClass,
	labelClass,
	pageClass,
} from "../../components/ui";

export type Client = {
	id: number;
	name: string;
	contact_person: string | null;
	email: string | null;
	phone: string | null;
	address: string | null;
	notes: string | null;
	is_active: boolean;
};

type Draft = Omit<Client, "id" | "is_active"> & { [key: string]: string | null };

const emptyDraft: Draft = {
	name: "",
	contact_person: "",
	email: "",
	phone: "",
	address: "",
	notes: "",
};

export default function ClientsPage() {
	const { can } = useAuth();
	const [clients, setClients] = useState<Client[]>([]);
	const [projectCounts, setProjectCounts] = useState<Record<number, number>>({});
	const [loading, setLoading] = useState(true);
	const [showInactive, setShowInactive] = useState(false);
	const [query, setQuery] = useState("");
	const [draft, setDraft] = useState<Draft | null>(null);
	const [editingId, setEditingId] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		try {
			const [clientList, projects] = await Promise.all([
				apiJson<Client[]>(`/api/v1/clients?include_inactive=${showInactive}`),
				apiJson<{ client_id: number | null }[]>("/api/v1/projects?include_archived=true"),
			]);
			setClients(clientList);
			const counts: Record<number, number> = {};
			for (const project of projects) {
				if (project.client_id) counts[project.client_id] = (counts[project.client_id] ?? 0) + 1;
			}
			setProjectCounts(counts);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load clients.");
		} finally {
			setLoading(false);
		}
	}, [showInactive]);

	useEffect(() => {
		if (can.manageClients) load();
	}, [can.manageClients, load]);

	const visible = useMemo(() => {
		const q = query.trim().toLowerCase();
		return clients.filter(
			(client) => !q || `${client.name} ${client.contact_person ?? ""} ${client.email ?? ""}`.toLowerCase().includes(q),
		);
	}, [clients, query]);

	function edit(client: Client | null) {
		setError("");
		setEditingId(client?.id ?? null);
		setDraft(
			client
				? {
						name: client.name,
						contact_person: client.contact_person ?? "",
						email: client.email ?? "",
						phone: client.phone ?? "",
						address: client.address ?? "",
						notes: client.notes ?? "",
					}
				: { ...emptyDraft },
		);
	}

	async function save(event: React.FormEvent) {
		event.preventDefault();
		if (!draft) return;
		setBusy(true);
		setError("");
		try {
			await apiJson(editingId ? `/api/v1/clients/${editingId}` : "/api/v1/clients", {
				method: editingId ? "PATCH" : "POST",
				body: JSON.stringify(blankToNull(draft)),
			});
			setDraft(null);
			setEditingId(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the client.");
		} finally {
			setBusy(false);
		}
	}

	async function setActive(client: Client, active: boolean) {
		try {
			await apiJson(`/api/v1/clients/${client.id}`, {
				method: "PATCH",
				body: JSON.stringify({ is_active: active }),
			});
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update the client.");
		}
	}

	const field = (key: keyof Draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
		draft && (
			<label className={labelClass}>
				{label}
				<input className={inputClass} value={draft[key] ?? ""} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} {...props} />
			</label>
		);

	return (
		<RequirePermission allowed={can.manageClients}>
			<main className={pageClass}>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<div>
						<h1 className="text-2xl font-bold tracking-tight">Clients</h1>
						<p className="mt-1 text-sm text-slate-500">Pick these when creating a project.</p>
					</div>
					<button type="button" className={btnPrimary} onClick={() => edit(null)}>+ Add client</button>
				</div>

				{error && <div className={`${errorBox} mt-4`} role="alert">{error}</div>}

				{draft && (
					<form onSubmit={save} className={`${cardClass} mt-5 space-y-4 border-blue-200`}>
						<h2 className="text-lg font-semibold">{editingId ? "Edit client" : "New client"}</h2>
						<div className="grid gap-4 sm:grid-cols-2">
							{field("name", "Client / company name *", { required: true, minLength: 2 })}
							{field("contact_person", "Contact person")}
							{field("email", "Email", { type: "email" })}
							{field("phone", "Phone", { type: "tel" })}
							<label className={`${labelClass} sm:col-span-2`}>
								Address
								<textarea className={inputClass} rows={2} value={draft.address ?? ""} onChange={(e) => setDraft({ ...draft, address: e.target.value })} />
							</label>
							<label className={`${labelClass} sm:col-span-2`}>
								Notes
								<textarea className={inputClass} rows={2} value={draft.notes ?? ""} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
							</label>
						</div>
						<div className="flex gap-2">
							<button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Saving…" : "Save client"}</button>
							<button type="button" className={btnSecondary} onClick={() => setDraft(null)}>Cancel</button>
						</div>
					</form>
				)}

				<div className="mt-6 flex flex-wrap items-center gap-3">
					<input className={`${inputClass} max-w-64`} placeholder="Search clients…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search clients" />
					<label className="flex items-center gap-2 text-sm text-slate-600">
						<input type="checkbox" className="h-4 w-4 accent-blue-700" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
						Show archived
					</label>
				</div>

				<div className="mt-4 grid gap-4 sm:grid-cols-2">
					{loading ? (
						<p className="text-sm text-slate-500">Loading…</p>
					) : visible.length === 0 ? (
						<p className="text-sm text-slate-500">No clients yet. Add your first one.</p>
					) : (
						visible.map((client) => (
							<article key={client.id} className={`${cardClass} ${client.is_active ? "" : "opacity-60"}`}>
								<div className="flex items-start justify-between gap-2">
									<h3 className="font-semibold text-slate-900">{client.name}</h3>
									<span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
										{projectCounts[client.id] ?? 0} project{(projectCounts[client.id] ?? 0) === 1 ? "" : "s"}
									</span>
								</div>
								<div className="mt-2 space-y-0.5 text-sm text-slate-600">
									{client.contact_person && <p>👤 {client.contact_person}</p>}
									{client.email && <p>✉️ <a href={`mailto:${client.email}`}>{client.email}</a></p>}
									{client.phone && <p>📞 <a href={`tel:${client.phone}`}>{client.phone}</a></p>}
									{client.address && <p className="whitespace-pre-line">📍 {client.address}</p>}
								</div>
								<div className="mt-3 flex gap-4">
									<button type="button" className={btnLink} onClick={() => edit(client)}>Edit</button>
									<button type="button" className="text-sm font-semibold text-slate-500 hover:text-slate-800" onClick={() => setActive(client, !client.is_active)}>
										{client.is_active ? "Archive" : "Restore"}
									</button>
								</div>
							</article>
						))
					)}
				</div>
			</main>
		</RequirePermission>
	);
}
