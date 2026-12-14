"use client";

import { useCallback, useEffect, useState } from "react";

import { apiJson } from "./api";
import { ROLE_LABELS, UserRole } from "./auth";
import { btnLink, btnPrimary, btnSecondary, errorBox } from "./ui";

type Person = {
	id: number;
	full_name: string;
	email: string;
	phone: string | null;
	job_title: string | null;
	role: UserRole;
};

/** People assigned to a project; editable by admins and its supervisors. */
export default function ProjectTeam({ projectId, canEdit, currentUserId }: { projectId: number; canEdit: boolean; currentUserId: number }) {
	const [members, setMembers] = useState<Person[]>([]);
	const [directory, setDirectory] = useState<Person[]>([]);
	const [editing, setEditing] = useState(false);
	const [selected, setSelected] = useState<number[]>([]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		try {
			setMembers(await apiJson<Person[]>(`/api/v1/projects/${projectId}/members`));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load the team.");
		}
	}, [projectId]);

	useEffect(() => {
		load();
	}, [load]);

	async function startEdit() {
		setError("");
		try {
			setDirectory(await apiJson<Person[]>("/api/v1/users/directory"));
			setSelected(members.map((member) => member.id));
			setEditing(true);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load people.");
		}
	}

	const hasSupervisor = directory.some((person) => person.role === "supervisor" && selected.includes(person.id));

	async function save() {
		if (!hasSupervisor) {
			setError("Keep at least one site supervisor on the project.");
			return;
		}
		setBusy(true);
		setError("");
		try {
			setMembers(
				await apiJson<Person[]>(`/api/v1/projects/${projectId}/members`, {
					method: "PUT",
					body: JSON.stringify({ user_ids: selected }),
				}),
			);
			setEditing(false);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the team.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<section id="team" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
			<div className="flex items-center justify-between gap-2">
				<h2 className="text-lg font-semibold">Team</h2>
				{canEdit && !editing && <button type="button" className={btnLink} onClick={startEdit}>Manage team</button>}
			</div>

			{error && <div className={`${errorBox} mt-3`}>{error}</div>}

			{editing ? (
				<div className="mt-3 space-y-3">
					<div className="flex flex-wrap gap-2">
						{directory.filter((person) => person.role !== "admin").map((person) => {
							const on = selected.includes(person.id);
							const locked = person.id === currentUserId;
							return (
								<button
									key={person.id}
									type="button"
									aria-pressed={on}
									disabled={locked}
									title={locked ? "You stay on projects you work on" : undefined}
									onClick={() => setSelected(on ? selected.filter((id) => id !== person.id) : [...selected, person.id])}
									className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed ${on ? "border-blue-600 bg-blue-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-blue-400"}`}>
									{on ? "✓ " : "+ "}{person.full_name}
									<span className={on ? "text-blue-100" : "text-slate-400"}> · {person.job_title || ROLE_LABELS[person.role]}</span>
								</button>
							);
						})}
						{directory.length === 0 && <p className="text-sm text-slate-500">No supervisors or employees exist yet.</p>}
					</div>
					<p className={`text-xs ${hasSupervisor ? "text-slate-500" : "font-semibold text-amber-700"}`}>
						Every project needs at least one site supervisor.
					</p>
					<div className="flex gap-2">
						<button type="button" className={btnPrimary} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save team"}</button>
						<button type="button" className={btnSecondary} onClick={() => setEditing(false)}>Cancel</button>
					</div>
				</div>
			) : members.length === 0 ? (
				<p className="mt-2 text-sm text-amber-700">Nobody is assigned yet. Add a site supervisor so reports can be written.</p>
			) : (
				<ul className="mt-3 grid gap-2 sm:grid-cols-2">
					{members.map((member) => (
						<li key={member.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-2.5">
							<span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">
								{member.full_name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}
							</span>
							<span className="min-w-0 text-sm">
								<strong className="block truncate font-semibold">{member.full_name}</strong>
								<span className="block truncate text-xs text-slate-500">
									{member.job_title || ROLE_LABELS[member.role]}
									{member.phone && <> · <a href={`tel:${member.phone}`}>{member.phone}</a></>}
								</span>
							</span>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}
