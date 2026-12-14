"use client";

import { useCallback, useEffect, useState } from "react";

import { apiJson } from "../../components/api";
import { RequirePermission, useAuth } from "../../components/auth";
import AiTextField from "../../components/AiTextField";
import StageListEditor, { EditableStage, StageData, fromEditable, toEditable } from "../../components/StageListEditor";
import {
	btnDanger,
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

type Template = {
	id: string;
	name: string;
	summary: string;
	project_type: string;
	stages: StageData[];
	is_builtin: boolean;
	updated_at: string;
};

type Draft = {
	id: string | null;
	is_builtin: boolean;
	name: string;
	summary: string;
	project_type: string;
	stages: EditableStage[];
};

const PROJECT_TYPES = ["commercial", "residential", "industrial", "infrastructure", "renovation", "other"];

export default function TemplatesPage() {
	const { can } = useAuth();
	const [templates, setTemplates] = useState<Template[]>([]);
	const [loading, setLoading] = useState(true);
	const [draft, setDraft] = useState<Draft | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");

	const load = useCallback(async () => {
		try {
			setTemplates(await apiJson<Template[]>("/api/v1/project-templates"));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load templates.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (can.manageTemplates) load();
	}, [can.manageTemplates, load]);

	function open(template: Template | null, copy = false) {
		setError("");
		setNotice("");
		setDraft({
			id: copy ? null : (template?.id ?? null),
			is_builtin: !copy && !!template?.is_builtin,
			name: template ? (copy ? `${template.name} (copy)` : template.name) : "",
			summary: template?.summary ?? "",
			project_type: template?.project_type ?? "other",
			stages: template ? template.stages.map((stage) => toEditable(stage)) : [toEditable()],
		});
		window.scrollTo({ top: 0, behavior: "smooth" });
	}

	async function save() {
		if (!draft) return;
		setError("");

		const unnamed = draft.stages.findIndex((stage) => stage.name.trim().length < 2);
		if (draft.name.trim().length < 2) return setError("Give the template a name.");
		if (unnamed >= 0) return setError(`Stage ${unnamed + 1} needs a name.`);

		setBusy(true);
		try {
			const body = JSON.stringify({
				name: draft.name,
				summary: draft.summary,
				project_type: draft.project_type,
				stages: draft.stages.map(fromEditable),
			});
			await apiJson(draft.id ? `/api/v1/project-templates/${draft.id}` : "/api/v1/project-templates", {
				method: draft.id ? "PUT" : "POST",
				body,
			});
			setNotice(`Saved “${draft.name}”. New projects can use it straight away.`);
			setDraft(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the template.");
		} finally {
			setBusy(false);
		}
	}

	async function remove(template: Template) {
		if (!window.confirm(`Delete the “${template.name}” template? Existing projects keep their plans.`)) return;
		try {
			await apiJson(`/api/v1/project-templates/${template.id}`, { method: "DELETE" });
			setDraft(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not delete.");
		}
	}

	async function reset(id: string) {
		if (!window.confirm("Restore this built-in template to its original stages? Your edits will be lost.")) return;
		try {
			const template = await apiJson<Template>(`/api/v1/project-templates/${id}/reset`, { method: "POST" });
			open(template);
			await load();
			setNotice("Template restored to the original.");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not reset.");
		}
	}

	return (
		<RequirePermission allowed={can.manageTemplates}>
			<main className={pageClass}>
				<div className="flex flex-wrap items-end justify-between gap-3">
					<div>
						<h1 className="text-2xl font-bold tracking-tight">Project templates</h1>
						<p className="mt-1 text-sm text-slate-500">
							Starting plans for new projects. Changes don&apos;t affect existing projects.
						</p>
					</div>
					{!draft && <button type="button" className={btnPrimary} onClick={() => open(null)}>+ New template</button>}
				</div>

				<div className="mt-4 space-y-3">
					{error && <div className={errorBox} role="alert">{error}</div>}
					{notice && <div className={successBox}>{notice}</div>}
				</div>

				{draft && (
					<section className={`${cardClass} mt-5 space-y-5 border-blue-200`}>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h2 className="text-lg font-semibold">{draft.id ? "Edit template" : "New template"}</h2>
							{draft.is_builtin && draft.id && (
								<button type="button" className={btnLink} onClick={() => reset(draft.id!)}>Restore original</button>
							)}
						</div>

						<div className="grid gap-4 sm:grid-cols-[2fr_1fr]">
							<label className={labelClass}>
								Name *
								<input className={inputClass} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
							</label>
							<label className={labelClass}>
								Project type
								<select className={inputClass} value={draft.project_type} onChange={(e) => setDraft({ ...draft, project_type: e.target.value })}>
									{PROJECT_TYPES.map((type) => <option key={type} value={type}>{type[0].toUpperCase() + type.slice(1)}</option>)}
								</select>
							</label>
							<div className={`${labelClass} sm:col-span-2`}>
								<span>Summary</span>
								<AiTextField value={draft.summary} onChange={(summary) => setDraft({ ...draft, summary })} field="Construction project template summary" context={`Template: ${draft.name}. Stages: ${draft.stages.map((stage) => stage.name).join(", ")}`.slice(0, 1900)} rows={2} ariaLabel="Template summary" />
							</div>
						</div>

						<StageListEditor
							stages={draft.stages}
							onChange={(stages) => setDraft({ ...draft, stages })}
							context={`Template: ${draft.name} (${draft.project_type})`}
						/>

						<div className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-slate-200 bg-white/95 px-5 py-3 sm:-mx-6 sm:px-6">
							<button type="button" className={btnPrimary} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save template"}</button>
							<button type="button" className={btnSecondary} onClick={() => setDraft(null)}>Cancel</button>
						</div>
					</section>
				)}

				<div className="mt-6 grid gap-4 sm:grid-cols-2">
					{loading ? (
						<p className="text-sm text-slate-500">Loading…</p>
					) : (
						templates.map((template) => (
							<article key={template.id} className={cardClass}>
								<div className="flex items-start justify-between gap-2">
									<h3 className="font-semibold text-slate-900">{template.name}</h3>
									{template.is_builtin && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Built-in</span>}
								</div>
								<p className="mt-1 text-sm text-slate-600">{template.summary || "No summary."}</p>
								<p className="mt-2 text-xs text-slate-500">
									{template.stages.length} stages · {template.stages.reduce((sum, stage) => sum + (stage.duration_days || 0), 0)} days · {template.project_type} · updated {formatDate(template.updated_at)}
								</p>
								<div className="mt-3 flex flex-wrap gap-2">
									<button type="button" className={btnSecondary} onClick={() => open(template)}>Edit</button>
									<button type="button" className={btnSecondary} onClick={() => open(template, true)}>Duplicate</button>
									<button type="button" className={btnDanger} onClick={() => remove(template)}>Delete</button>
								</div>
							</article>
						))
					)}
				</div>
			</main>
		</RequirePermission>
	);
}
