"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import AiTextField from "../components/AiTextField";
import { apiFetch } from "../components/api";
import { useAuth } from "../components/auth";
import PlanMaterials, { planMaterialsProblem, type PlanMaterial } from "../components/PlanMaterials";
import type { Material } from "../components/procurement";

const API = (
	process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

type ProjectStatus = "active" | "on_hold" | "completed" | "archived";

const statusStyles: Record<ProjectStatus, string> = {
	active: "bg-emerald-100 text-emerald-800",
	on_hold: "bg-amber-100 text-amber-800",
	completed: "bg-blue-100 text-blue-800",
	archived: "bg-slate-100 text-slate-600",
};

type ProjectType =
	| "commercial"
	| "residential"
	| "industrial"
	| "infrastructure"
	| "renovation"
	| "other";

type Project = {
	id: number;
	name: string;
	code: string;
	client_name: string;
	location: string;
	project_type: ProjectType;
	start_date: string;
	expected_completion_date: string | null;
	status: ProjectStatus;
	description: string | null;
	progress_percent?: number;
};

type TemplateStage = {
	name: string;
	duration_days: number;
	description: string;
	activities: string[];
	completion_criteria: string[];
};

type ProjectTemplate = {
	id: string;
	name: string;
	summary: string;
	project_type: ProjectType;
	stages: TemplateStage[];
	materials: { material_id: number; quantity: number; stage_name: string | null; notes: string | null; material_name: string; available: boolean }[];
};

type StageDraft = {
	id: string;
	name: string;
	description: string;
	activities: string;
	completion_criteria: string;
	duration_days: string;
	planned_start_date: string;
	planned_end_date: string;
};

type BaselinePhotoDraft = {
	id: string;
	file: File;
	description: string;
	preview: string;
};

type ClientOption = { id: number; name: string };
type TeamOption = { id: number; full_name: string; role: "supervisor" | "employee" | "admin"; job_title: string | null };

type ProjectForm = {
	name: string;
	code: string;
	// "" = not chosen, "other" = typed name, otherwise a client id.
	client_id: string;
	client_name: string;
	location: string;
	project_type: ProjectType;
	start_date: string;
	expected_completion_date: string;
	description: string;
};

const today = () => {
	const date = new Date();
	const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
	return localDate.toISOString().slice(0, 10);
};

const initialForm: ProjectForm = {
	name: "",
	code: "",
	client_id: "",
	client_name: "",
	location: "",
	project_type: "commercial",
	start_date: today(),
	expected_completion_date: "",
	description: "",
};

const inputClass =
	"min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-500";

const iconButtonClass =
	"flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40";

const createStage = (stage?: Partial<TemplateStage>): StageDraft => ({
	id: crypto.randomUUID(),
	name: stage?.name ?? "",
	description: stage?.description ?? "",
	activities: (stage?.activities ?? []).join("\n"),
	completion_criteria: (stage?.completion_criteria ?? []).join("\n"),
	duration_days: String(stage?.duration_days ?? 7),
	planned_start_date: "",
	planned_end_date: "",
});

async function readResponse(response: Response) {
	const text = await response.text();

	let data: any = {};

	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		data = { detail: text || "The server returned an invalid response." };
	}

	if (!response.ok) {
		const detail =
			typeof data.detail === "string"
				? data.detail
				: Array.isArray(data.detail)
					? data.detail.map((item: any) => item.msg).join(", ")
					: "Something went wrong. Please try again.";

		throw new Error(detail);
	}

	return data;
}

function toStringArray(value: string): string[] {
	return value
		.split("\n")
		.map((item) => item.trim())
		.filter(Boolean);
}

function addDays(isoDate: string, days: number): string {
	const date = new Date(`${isoDate}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + days);
	return date.toISOString().slice(0, 10);
}

function shortDate(isoDate: string) {
	return new Date(`${isoDate}T00:00:00`).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
	});
}

function durationOf(stage: StageDraft): number {
	const days = parseInt(stage.duration_days, 10);
	return Number.isFinite(days) && days > 0 ? days : 0;
}

function countLines(value: string) {
	return toStringArray(value).length;
}

export default function ProjectsPage() {
	const { user, can } = useAuth();
	const [clients, setClients] = useState<ClientOption[]>([]);
	const [team, setTeam] = useState<TeamOption[]>([]);
	const [memberIds, setMemberIds] = useState<number[]>([]);
	const [catalog, setCatalog] = useState<Material[]>([]);
	const [planMaterials, setPlanMaterials] = useState<PlanMaterial[]>([]);
	const [projects, setProjects] = useState<Project[]>([]);
	const [loading, setLoading] = useState(true);

	const [showForm, setShowForm] = useState(false);
	const [step, setStep] = useState(0);

	const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
	const [templateId, setTemplateId] = useState<string | null>(null);

	const [form, setForm] = useState<ProjectForm>(initialForm);
	const [stages, setStages] = useState<StageDraft[]>([]);
	const [expanded, setExpanded] = useState<string[]>([]);
	const [autoSchedule, setAutoSchedule] = useState(true);
	const [dragId, setDragId] = useState<string | null>(null);
	const [photos, setPhotos] = useState<BaselinePhotoDraft[]>([]);

	const [saving, setSaving] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	const [createdProject, setCreatedProject] = useState<Project | null>(null);

	const loadProjects = useCallback(async () => {
		setLoading(true);

		try {
			const response = await apiFetch(`${API}/api/v1/projects`);
			const data = await readResponse(response);
			setProjects(data);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load projects.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		loadProjects();
	}, [loadProjects]);

	useEffect(() => {
		if (!showForm || templates.length > 0) return;

		apiFetch(`${API}/api/v1/project-templates`)
			.then(readResponse)
			.then(setTemplates)
			.catch(() =>
				setError("Could not load project templates. You can still start blank."),
			);
	}, [showForm, templates.length]);

	useEffect(() => {
		if (!showForm) return;

		apiFetch(`${API}/api/v1/clients`)
			.then(readResponse)
			.then((list: ClientOption[]) => {
				setClients(list);
				if (list.length === 0) setForm((current) => ({ ...current, client_id: "other" }));
			})
			.catch(() => setForm((current) => ({ ...current, client_id: "other" })));

		apiFetch(`${API}/api/v1/users/directory`)
			.then(readResponse)
			.then((list: TeamOption[]) => setTeam(list.filter((person) => person.id !== user?.id)))
			.catch(() => setTeam([]));

		apiFetch(`${API}/api/v1/materials`)
			.then(readResponse)
			.then(setCatalog)
			.catch(() => setCatalog([]));
	}, [showForm, user?.id]);

	// Release preview URLs when the wizard closes or the component unmounts.
	useEffect(() => {
		return () => {
			photos.forEach((photo) => URL.revokeObjectURL(photo.preview));
		};
	}, [photos]);

	// Stages run back to back from the project start date.
	const schedule = useMemo(() => {
		const result: Record<string, { start: string; end: string }> = {};

		if (!form.start_date) return result;

		let cursor = form.start_date;

		for (const stage of stages) {
			const days = Math.max(durationOf(stage), 1);
			const end = addDays(cursor, days - 1);
			result[stage.id] = { start: cursor, end };
			cursor = addDays(end, 1);
		}

		return result;
	}, [stages, form.start_date]);

	const totalDays = stages.reduce((sum, stage) => sum + durationOf(stage), 0);
	const lastStage = stages[stages.length - 1];
	const scheduledEnd =
		autoSchedule && lastStage ? schedule[lastStage.id]?.end : undefined;

	// Every stage name from every template, for "Add from library".
	const stageLibrary = useMemo(() => {
		const seen = new Map<string, TemplateStage>();

		for (const template of templates) {
			for (const stage of template.stages) {
				if (!seen.has(stage.name)) seen.set(stage.name, stage);
			}
		}

		return Array.from(seen.values());
	}, [templates]);

	const usedNames = new Set(
		stages.map((stage) => stage.name.trim().toLowerCase()),
	);
	const libraryOptions = stageLibrary.filter(
		(stage) => !usedNames.has(stage.name.toLowerCase()),
	);

	// Every project needs a site supervisor; a supervisor creating one is added.
	const hasSupervisor =
		user?.role === "supervisor" ||
		team.some((person) => person.role === "supervisor" && memberIds.includes(person.id));

	const stageOptions = stages
		.filter((stage) => stage.name.trim())
		.map((stage) => ({
			key: stage.id,
			label: stage.name.trim(),
			start: autoSchedule ? schedule[stage.id]?.start : stage.planned_start_date || null,
		}));

	function updateForm<K extends keyof ProjectForm>(
		field: K,
		value: ProjectForm[K],
	) {
		setForm((current) => ({ ...current, [field]: value }));
	}

	function chooseTemplate(template: ProjectTemplate | null) {
		const nextId = template?.id ?? "blank";
		const hasWork = stages.some((stage) => stage.name.trim());

		if (
			hasWork &&
			templateId !== nextId &&
			!window.confirm("Replace the current construction plan with this template?")
		) {
			return;
		}

		if (templateId !== nextId || !hasWork) {
			if (template) {
				const drafts = template.stages.map((stage) => createStage(stage));
				const idByName = new Map(drafts.map((draft) => [draft.name, draft.id]));
				setStages(drafts);
				setExpanded([]);
				updateForm("project_type", template.project_type);
				// Materials removed from the catalog since are left out.
				setPlanMaterials(
					(template.materials ?? [])
						.filter((item) => item.available)
						.map((item) => ({
							uid: crypto.randomUUID(),
							material_id: item.material_id,
							quantity: String(item.quantity),
							stage: (item.stage_name && idByName.get(item.stage_name)) || "",
							notes: item.notes ?? "",
						})),
				);
			} else {
				const blank = createStage();
				setStages([blank]);
				setExpanded([blank.id]);
				setPlanMaterials([]);
			}
		}

		setTemplateId(nextId);
		setError("");
		setStep(1);
	}

	function updateStage(
		id: string,
		field: keyof Omit<StageDraft, "id">,
		value: string,
	) {
		setStages((current) =>
			current.map((stage) =>
				stage.id === id ? { ...stage, [field]: value } : stage,
			),
		);
	}

	function toggleExpanded(id: string) {
		setExpanded((current) =>
			current.includes(id)
				? current.filter((item) => item !== id)
				: [...current, id],
		);
	}

	function addCustomStage() {
		const stage = createStage();
		setStages((current) => [...current, stage]);
		setExpanded((current) => [...current, stage.id]);
	}

	function addLibraryStage(name: string) {
		const source = stageLibrary.find((stage) => stage.name === name);
		if (!source) return;
		setStages((current) => [...current, createStage(source)]);
	}

	function removeStage(id: string) {
		setStages((current) => {
			if (current.length === 1) return current;
			return current.filter((stage) => stage.id !== id);
		});
	}

	function moveStage(index: number, direction: -1 | 1) {
		setStages((current) => {
			const next = [...current];
			const target = index + direction;

			if (target < 0 || target >= next.length) return current;

			[next[index], next[target]] = [next[target], next[index]];
			return next;
		});
	}

	function dragOverStage(event: React.DragEvent<HTMLElement>, overId: string) {
		if (!dragId) return;

		event.preventDefault();
		event.dataTransfer.dropEffect = "move";

		if (dragId === overId) return;

		const from = stages.findIndex((stage) => stage.id === dragId);
		const to = stages.findIndex((stage) => stage.id === overId);

		if (from < 0 || to < 0) return;

		// Only swap once the pointer passes the middle of the target card,
		// so cards of different heights don't flicker back and forth.
		const rect = event.currentTarget.getBoundingClientRect();
		const middle = rect.top + rect.height / 2;

		if ((from < to && event.clientY < middle) || (from > to && event.clientY > middle)) {
			return;
		}

		setStages((current) => {
			const next = [...current];
			const [moved] = next.splice(from, 1);
			next.splice(to, 0, moved);
			return next;
		});
	}

	function addPhotos(files: FileList | null) {
		if (!files) return;

		const selected = Array.from(files);
		const valid = selected.filter((file) =>
			["image/jpeg", "image/png", "image/webp"].includes(file.type),
		);

		if (valid.length !== selected.length) {
			setError("Only JPEG, PNG and WebP images are supported.");
		} else {
			setError("");
		}

		const newPhotos = valid.map((file) => ({
			id: crypto.randomUUID(),
			file,
			description: "",
			preview: URL.createObjectURL(file),
		}));

		setPhotos((current) => [...current, ...newPhotos]);
	}

	function updatePhotoDescription(id: string, description: string) {
		setPhotos((current) =>
			current.map((photo) =>
				photo.id === id ? { ...photo, description } : photo,
			),
		);
	}

	function removePhoto(id: string) {
		setPhotos((current) => {
			const photo = current.find((item) => item.id === id);

			if (photo) URL.revokeObjectURL(photo.preview);

			return current.filter((item) => item.id !== id);
		});
	}

	function validateStep(): boolean {
		setError("");

		if (step === 0 && !templateId) {
			setError("Choose a template or start with a blank plan.");
			return false;
		}

		if (step === 1) {
			if (
				!form.name.trim() ||
				!form.code.trim() ||
				(form.client_id === "" ||
					(form.client_id === "other" && form.client_name.trim().length < 2)) ||
				!form.location.trim() ||
				!form.start_date
			) {
				setError("Please complete all required project details.");
				return false;
			}

			if (
				form.expected_completion_date &&
				form.expected_completion_date < form.start_date
			) {
				setError("Expected completion date cannot be before the start date.");
				return false;
			}

			if (!hasSupervisor) {
				setError(
					team.some((person) => person.role === "supervisor")
						? "Assign at least one site supervisor under Team."
						: "Every project needs a site supervisor. Add one on the People page first.",
				);
				return false;
			}
		}

		if (step === 2) {
			if (stages.length === 0) {
				setError("Add at least one construction stage.");
				return false;
			}

			const unnamed = stages.findIndex((stage) => !stage.name.trim());

			if (unnamed >= 0) {
				setExpanded((current) => [...current, stages[unnamed].id]);
				setError(`Stage ${unnamed + 1} needs a name.`);
				return false;
			}

			if (autoSchedule) {
				const missing = stages.find((stage) => durationOf(stage) < 1);

				if (missing) {
					setError(`Give "${missing.name}" a duration of at least 1 day.`);
					return false;
				}
			} else {
				for (const stage of stages) {
					if (
						stage.planned_start_date &&
						stage.planned_end_date &&
						stage.planned_end_date < stage.planned_start_date
					) {
						setError(
							`The end date for "${stage.name}" cannot be before its start date.`,
						);
						return false;
					}
				}
			}

			const materialProblem = planMaterialsProblem(planMaterials, catalog);
			if (materialProblem) {
				setError(materialProblem);
				return false;
			}
		}

		return true;
	}

	function nextStep() {
		if (!validateStep()) return;
		setStep((current) => Math.min(current + 1, 3));
	}

	function previousStep() {
		setError("");
		setStep((current) => Math.max(current - 1, 0));
	}

	function resetWizard() {
		photos.forEach((photo) => URL.revokeObjectURL(photo.preview));

		setForm(initialForm);
		setMemberIds([]);
		setPlanMaterials([]);
		setStages([]);
		setExpanded([]);
		setTemplateId(null);
		setAutoSchedule(true);
		setPhotos([]);
		setStep(0);
		setCreatedProject(null);
		setError("");
		setSuccess("");
		setShowForm(false);
	}

	async function uploadBaselinePhotos(
		projectId: number,
		selectedPhotos: BaselinePhotoDraft[],
	) {
		const failed: BaselinePhotoDraft[] = [];

		for (const photo of selectedPhotos) {
			const body = new FormData();

			body.append("file", photo.file);
			body.append("description", photo.description);

			try {
				const response = await apiFetch(
					`${API}/api/v1/projects/${projectId}/baseline-photos`,
					{
						method: "POST",
						body,
					},
				);

				await readResponse(response);
			} catch {
				failed.push(photo);
			}
		}

		return failed;
	}

	async function createProject() {
		if (createdProject) {
			await retryFailedUploads();
			return;
		}

		if (!validateStep()) return;

		setSaving(true);
		setError("");
		setSuccess("");

		const { client_id, ...formFields } = form;
		const payload = {
			...formFields,
			client_id: client_id && client_id !== "other" ? Number(client_id) : null,
			client_name: client_id === "other" ? form.client_name.trim() : null,
			member_ids: memberIds,
			expected_completion_date:
				form.expected_completion_date || scheduledEnd || null,
			description: form.description.trim() || null,

			stages: stages.map((stage, index) => ({
				name: stage.name.trim(),
				description: stage.description.trim() || null,
				sequence: index + 1,
				activities: toStringArray(stage.activities),
				completion_criteria: toStringArray(stage.completion_criteria),
				duration_days: durationOf(stage) || null,
				planned_start_date: autoSchedule
					? schedule[stage.id]?.start ?? null
					: stage.planned_start_date || null,
				planned_end_date: autoSchedule
					? schedule[stage.id]?.end ?? null
					: stage.planned_end_date || null,
			})),

			materials: planMaterials.map((item) => {
				const index = stages.findIndex((stage) => stage.id === item.stage);
				return {
					material_id: item.material_id,
					quantity: Number(item.quantity),
					stage_sequence: index >= 0 ? index + 1 : null,
					notes: item.notes.trim() || null,
				};
			}),
		};

		try {
			const response = await apiFetch(`${API}/api/v1/projects`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload),
			});

			const project: Project = await readResponse(response);

			setCreatedProject(project);
			setSuccess("Project and construction plan created successfully.");

			await loadProjects();

			if (photos.length > 0) {
				setUploading(true);

				const failed = await uploadBaselinePhotos(project.id, photos);

				setPhotos(failed);

				setUploading(false);

				if (failed.length > 0) {
					setError(
						`${failed.length} baseline photo(s) could not be uploaded. You can retry without creating the project again.`,
					);
					return;
				}

				setSuccess("Project created and all baseline photos uploaded.");
			}

			resetWizard();
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not create the project.",
			);
		} finally {
			setSaving(false);
			setUploading(false);
		}
	}

	async function retryFailedUploads() {
		if (!createdProject || photos.length === 0) return;

		setUploading(true);
		setError("");

		const failed = await uploadBaselinePhotos(createdProject.id, photos);

		setPhotos(failed);
		setUploading(false);

		if (failed.length > 0) {
			setError(`${failed.length} photo(s) still could not be uploaded.`);
			return;
		}

		setSuccess("All remaining baseline photos uploaded successfully.");
		await loadProjects();
		resetWizard();
	}

	async function archiveProject(projectId: number) {
		const confirmed = window.confirm(
			"Are you sure you want to archive this project?",
		);

		if (!confirmed) return;

		setError("");

		try {
			const response = await apiFetch(
				`${API}/api/v1/projects/${projectId}/archive`,
				{ method: "POST" },
			);

			await readResponse(response);
			await loadProjects();
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not archive project.",
			);
		}
	}

	const stepNames = [
		"Template",
		"Project details",
		"Construction plan",
		"Initial site photos",
	];

	const projectContext = `Project: ${form.name || "unnamed"} (${form.project_type})${
		form.location ? `, ${form.location}` : ""
	}`;

	function stageContext(stage: StageDraft) {
		return [
			projectContext,
			`Stage: ${stage.name || "unnamed"}`,
			stage.description && `Stage description: ${stage.description}`,
			stage.activities && `Activities: ${toStringArray(stage.activities).join("; ")}`,
		]
			.filter(Boolean)
			.join(". ")
			.slice(0, 1900);
	}

	return (
		<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-8 sm:w-[calc(100%-3rem)]">
			<div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
				<div>
					<p className="text-xs font-bold tracking-[0.12em] text-slate-500">PROJECT MANAGEMENT</p>
					<h1 className="my-2 text-4xl font-bold tracking-tight text-slate-900">Projects</h1>
					<p className="max-w-2xl text-base leading-7 text-slate-600">
						Manage construction projects, plans and daily site reporting.
					</p>
				</div>

				{!showForm && can.createProjects && (
					<button
						className="inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
						onClick={() => {
							setShowForm(true);
							setError("");
							setSuccess("");
						}}>
						+ New project
					</button>
				)}
			</div>

			{error && !showForm && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
			{success && !showForm && (
				<div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</div>
			)}

			{showForm && (
				<section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
					<div className="mb-6 flex flex-col justify-between gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-start">
						<div>
							<p className="text-xs font-bold tracking-[0.12em] text-slate-500">NEW PROJECT</p>
							<h2 className="mt-1 text-2xl font-bold text-slate-900">{createdProject ? "Project created" : "Create a project"}</h2>
							<p className="mt-1 text-sm text-slate-600">
								Start from a template, then adjust it to this project.
							</p>
						</div>

						{!createdProject && (
							<button
								className="self-start rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
								onClick={resetWizard}
								type="button">
								Cancel
							</button>
						)}
					</div>

					{!createdProject && (
						<>
							<div className="mb-7 grid gap-2 sm:grid-cols-4">
								{stepNames.map((name, index) => (
									<div
										className={`flex items-center gap-3 rounded-lg border px-3 py-3 text-sm font-medium ${
											index === step
												? "border-blue-200 bg-blue-50 text-blue-800"
												: index < step
													? "border-emerald-200 bg-emerald-50 text-emerald-800"
													: "border-slate-200 bg-slate-50 text-slate-500"
										}`}
										key={name}>
										<span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
											index === step ? "bg-blue-700 text-white" : index < step ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"
										}`}>
											{index < step ? "✓" : index + 1}
										</span>
										<span>{name}</span>
									</div>
								))}
							</div>

							{step === 0 && (
								<div className="space-y-5">
									<div className="space-y-1">
										<h3 className="text-lg font-semibold text-slate-900">Choose a starting plan</h3>
										<p className="text-sm text-slate-600">
											Templates fill in stages, activities, completion criteria
											and durations. You can reorder, edit, remove or add stages
											in the next steps.
										</p>
									</div>

									<div className="grid gap-4 sm:grid-cols-3">
										{templates.map((template) => {
											const days = template.stages.reduce(
												(sum, stage) => sum + stage.duration_days,
												0,
											);

											return (
												<button
													type="button"
													key={template.id}
													onClick={() => chooseTemplate(template)}
													className={`flex flex-col items-start gap-2 rounded-xl border p-5 text-left transition hover:border-blue-400 hover:bg-blue-50 ${
														templateId === template.id
															? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
															: "border-slate-200 bg-white"
													}`}>
													<span className="text-2xl" aria-hidden>
														{template.id === "renovation" ? "🛠️" : "🏗️"}
													</span>
													<strong className="text-base font-semibold text-slate-900">{template.name}</strong>
													<span className="text-sm leading-6 text-slate-600">{template.summary}</span>
													<span className="mt-auto pt-2 text-xs font-medium text-slate-500">
														{template.stages.length} stages · about {days} working days
													</span>
												</button>
											);
										})}

										<button
											type="button"
											onClick={() => chooseTemplate(null)}
											className={`flex flex-col items-start gap-2 rounded-xl border border-dashed p-5 text-left transition hover:border-blue-400 hover:bg-blue-50 ${
												templateId === "blank"
													? "border-blue-500 bg-blue-50 ring-2 ring-blue-100"
													: "border-slate-300 bg-white"
											}`}>
											<span className="text-2xl" aria-hidden>📝</span>
											<strong className="text-base font-semibold text-slate-900">Blank plan</strong>
											<span className="text-sm leading-6 text-slate-600">
												Build your own stages from scratch or from the stage
												library.
											</span>
										</button>
									</div>
								</div>
							)}

							{step === 1 && (
								<div className="space-y-5">
									<div className="space-y-1">
										<h3 className="text-lg font-semibold text-slate-900">Project details</h3>
										<p className="text-sm text-slate-600">Start with the basic information about the project.</p>
									</div>

									<div className="grid gap-4 sm:grid-cols-2">
										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project name *
											<input
												value={form.name}
												onChange={(e) => updateForm("name", e.target.value)}
												placeholder="e.g. Office Building Renovation"
												className={inputClass}
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project code *
											<input
												value={form.code}
												onChange={(e) =>
													updateForm(
														"code",
														e.target.value.toUpperCase().replace(/\s/g, "-"),
													)
												}
												placeholder="e.g. OFFICE-001"
												className={inputClass}
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Client *
											<select
												className={`${inputClass} bg-white`}
												value={form.client_id}
												onChange={(e) => updateForm("client_id", e.target.value)}>
												<option value="">Choose a client…</option>
												{clients.map((client) => (
													<option key={client.id} value={client.id}>
														{client.name}
													</option>
												))}
												<option value="other">Other (type the name)</option>
											</select>
											{form.client_id === "other" && (
												<input
													value={form.client_name}
													onChange={(e) =>
														updateForm("client_name", e.target.value)
													}
													placeholder="Client or company"
													className={inputClass}
													aria-label="Client name"
												/>
											)}
											{can.manageClients && (
												<a href="/admin/clients" target="_blank" className="block text-xs font-normal">
													Manage clients ↗
												</a>
											)}
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project location *
											<input
												value={form.location}
												onChange={(e) => updateForm("location", e.target.value)}
												placeholder="City, state or full address"
												className={inputClass}
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project type *
											<select
												className={`${inputClass} bg-white`}
												value={form.project_type}
												onChange={(e) =>
													updateForm(
														"project_type",
														e.target.value as ProjectType,
													)
												}>
												<option value="commercial">Commercial</option>
												<option value="residential">Residential</option>
												<option value="industrial">Industrial</option>
												<option value="infrastructure">Infrastructure</option>
												<option value="renovation">Renovation</option>
												<option value="other">Other</option>
											</select>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Start date *
											<input
												type="date"
												className={inputClass}
												value={form.start_date}
												onChange={(e) =>
													updateForm("start_date", e.target.value)
												}
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Expected completion date
											<input
												type="date"
												className={inputClass}
												value={form.expected_completion_date}
												min={form.start_date}
												onChange={(e) =>
													updateForm("expected_completion_date", e.target.value)
												}
											/>
											<span className="block text-xs font-normal text-slate-500">
												Leave empty to use the end date of the stage schedule.
											</span>
										</label>

										<div className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
											<span>Project description</span>
											<AiTextField
												value={form.description}
												onChange={(value) => updateForm("description", value)}
												field="Project description"
												context={projectContext}
												rows={4}
												placeholder="Describe the scope of the project..."
												ariaLabel="Project description"
											/>
										</div>

										<fieldset className="space-y-2 text-sm sm:col-span-2">
											<legend className="font-medium text-slate-700">Team {user?.role !== "supervisor" && "*"}</legend>
											<p className="text-xs text-slate-500">
												Assigned people see this project.
												{user?.role === "supervisor"
													? " You are added automatically as its supervisor."
													: " Pick at least one site supervisor."}
												{" "}Admins see every project.
											</p>
											{user?.role !== "supervisor" && !hasSupervisor && (
												<p className="text-xs font-semibold text-amber-700">No supervisor selected yet.</p>
											)}
											{team.length === 0 ? (
												<p className="text-xs text-slate-500">
													No supervisors or employees yet{can.manageUsers ? " — add them on the People page" : ""}.
												</p>
											) : (
												<div className="flex flex-wrap gap-2">
													{team.map((person) => {
														const selected = memberIds.includes(person.id);
														return (
															<button
																key={person.id}
																type="button"
																aria-pressed={selected}
																onClick={() =>
																	setMemberIds((current) =>
																		selected
																			? current.filter((id) => id !== person.id)
																			: [...current, person.id],
																	)
																}
																className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
																	selected
																		? "border-blue-600 bg-blue-600 text-white"
																		: "border-slate-300 bg-white text-slate-700 hover:border-blue-400"
																}`}>
																{selected ? "✓ " : "+ "}
																{person.full_name}
																<span className={selected ? "text-blue-100" : "text-slate-400"}>
																	{" "}· {person.role === "supervisor" ? "Supervisor" : person.job_title || "Employee"}
																</span>
															</button>
														);
													})}
												</div>
											)}
										</fieldset>
									</div>
								</div>
							)}

							{step === 2 && (
								<div className="space-y-5">
									<div className="space-y-1">
										<h3 className="text-lg font-semibold text-slate-900">Construction plan</h3>
										<p className="text-sm text-slate-600">
											Drag stages by the ⠿ handle to change their order. Open a
											stage to edit its activities and completion criteria. The
											AI measures progress against these criteria in daily
											reports.
										</p>
									</div>

									<div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
										<span className="text-slate-700">
											<strong>{stages.length}</strong> stages ·{" "}
											<strong>{totalDays}</strong> working days
											{scheduledEnd && (
												<>
													{" "}· finishes <strong>{shortDate(scheduledEnd)}</strong>
												</>
											)}
										</span>

										<div className="flex flex-wrap items-center gap-4">
											<label className="flex items-center gap-2 font-medium text-slate-700">
												<input
													type="checkbox"
													className="h-4 w-4 accent-blue-700"
													checked={autoSchedule}
													onChange={(e) => setAutoSchedule(e.target.checked)}
												/>
												Schedule dates from durations
											</label>
											<button
												type="button"
												className="font-semibold text-blue-700 hover:text-blue-900"
												onClick={() =>
													setExpanded(
														expanded.length === stages.length
															? []
															: stages.map((stage) => stage.id),
													)
												}>
												{expanded.length === stages.length ? "Collapse all" : "Expand all"}
											</button>
										</div>
									</div>

									<ol className="space-y-2">
										{stages.map((stage, index) => {
											const isOpen = expanded.includes(stage.id);
											const dates = schedule[stage.id];

											return (
												<li
													key={stage.id}
													onDragOver={(e) => dragOverStage(e, stage.id)}
													onDrop={(e) => e.preventDefault()}
													className={`rounded-xl border bg-white transition ${
														dragId === stage.id
															? "border-blue-400 opacity-60 shadow-lg"
															: "border-slate-200"
													}`}>
													<div className="flex flex-wrap items-center gap-2 p-3">
														<span
															draggable
															onDragStart={(e) => {
																setDragId(stage.id);
																e.dataTransfer.effectAllowed = "move";
																e.dataTransfer.setData("text/plain", stage.id);
																const card = e.currentTarget.closest("li");
																if (card) e.dataTransfer.setDragImage(card, 24, 24);
															}}
															onDragEnd={() => setDragId(null)}
															className="cursor-grab select-none px-1 text-lg leading-none text-slate-400 hover:text-slate-700 active:cursor-grabbing"
															title="Drag to reorder"
															aria-hidden>
															⠿
														</span>

														<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">
															{index + 1}
														</span>

														<input
															className="min-h-9 min-w-0 flex-1 rounded-md border border-transparent px-2 py-1 text-sm font-semibold text-slate-900 outline-none hover:border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
															value={stage.name}
															placeholder="Stage name"
															aria-label={`Stage ${index + 1} name`}
															onChange={(e) =>
																updateStage(stage.id, "name", e.target.value)
															}
														/>

														<label className="flex items-center gap-1 text-xs text-slate-500">
															<input
																type="number"
																min={1}
																className="h-9 w-16 rounded-md border border-slate-300 px-2 text-sm text-slate-900 outline-none focus:border-blue-500"
																value={stage.duration_days}
																aria-label={`Stage ${index + 1} duration in days`}
																onChange={(e) =>
																	updateStage(stage.id, "duration_days", e.target.value)
																}
															/>
															days
														</label>

														{autoSchedule && dates && (
															<span className="hidden w-32 text-xs text-slate-500 md:inline">
																{shortDate(dates.start)} – {shortDate(dates.end)}
															</span>
														)}

														<div className="flex gap-1">
															<button
																type="button"
																className={iconButtonClass}
																title={isOpen ? "Close stage" : "Edit stage details"}
																aria-expanded={isOpen}
																onClick={() => toggleExpanded(stage.id)}>
																{isOpen ? "▴" : "▾"}
															</button>
															<button
																type="button"
																className={iconButtonClass}
																title="Move up"
																aria-label="Move stage up"
																disabled={index === 0}
																onClick={() => moveStage(index, -1)}>
																↑
															</button>
															<button
																type="button"
																className={iconButtonClass}
																title="Move down"
																aria-label="Move stage down"
																disabled={index === stages.length - 1}
																onClick={() => moveStage(index, 1)}>
																↓
															</button>
															<button
																type="button"
																className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
																title="Remove stage"
																aria-label="Remove stage"
																disabled={stages.length === 1}
																onClick={() => removeStage(stage.id)}>
																×
															</button>
														</div>
													</div>

													{!isOpen && (
														<p className="-mt-1 px-3 pb-3 pl-[4.25rem] text-xs text-slate-500">
															{countLines(stage.activities)} activities ·{" "}
															{countLines(stage.completion_criteria)} completion criteria
														</p>
													)}

													{isOpen && (
														<div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2">
															<div className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
																<span>Description</span>
																<AiTextField
																	value={stage.description}
																	onChange={(value) =>
																		updateStage(stage.id, "description", value)
																	}
																	field="Construction stage description"
																	context={stageContext(stage)}
																	rows={2}
																	placeholder="What does this stage involve?"
																	ariaLabel={`Stage ${index + 1} description`}
																/>
															</div>

															{!autoSchedule && (
																<>
																	<label className="space-y-1.5 text-sm font-medium text-slate-700">
																		Planned start
																		<input
																			type="date"
																			className={inputClass}
																			value={stage.planned_start_date}
																			onChange={(e) =>
																				updateStage(
																					stage.id,
																					"planned_start_date",
																					e.target.value,
																				)
																			}
																		/>
																	</label>

																	<label className="space-y-1.5 text-sm font-medium text-slate-700">
																		Planned end
																		<input
																			type="date"
																			className={inputClass}
																			min={stage.planned_start_date || undefined}
																			value={stage.planned_end_date}
																			onChange={(e) =>
																				updateStage(
																					stage.id,
																					"planned_end_date",
																					e.target.value,
																				)
																			}
																		/>
																	</label>
																</>
															)}

															<div className="space-y-1.5 text-sm font-medium text-slate-700">
																<span>Activities</span>
																<AiTextField
																	value={stage.activities}
																	onChange={(value) =>
																		updateStage(stage.id, "activities", value)
																	}
																	field="Construction stage activities"
																	context={stageContext(stage)}
																	list
																	rows={5}
																	placeholder={"Remove old flooring\nPrepare the surface\nInstall new flooring"}
																	ariaLabel={`Stage ${index + 1} activities`}
																/>
																<span className="block text-xs font-normal text-slate-500">One activity per line.</span>
															</div>

															<div className="space-y-1.5 text-sm font-medium text-slate-700">
																<span>Completion criteria</span>
																<AiTextField
																	value={stage.completion_criteria}
																	onChange={(value) =>
																		updateStage(stage.id, "completion_criteria", value)
																	}
																	field="Stage completion criteria that can be checked from site photos"
																	context={stageContext(stage)}
																	list
																	rows={5}
																	placeholder={"Flooring installed\nArea cleaned"}
																	ariaLabel={`Stage ${index + 1} completion criteria`}
																/>
																<span className="block text-xs font-normal text-slate-500">
																	One per line. Write outcomes you can see on site:
																	progress is measured by how many are met.
																</span>
															</div>
														</div>
													)}
												</li>
											);
										})}
									</ol>

									<div className="flex flex-col gap-3 sm:flex-row">
										<button
											type="button"
											className="min-h-11 rounded-lg border border-dashed border-blue-300 px-4 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-50"
											onClick={addCustomStage}>
											+ Add custom stage
										</button>

										{libraryOptions.length > 0 && (
											<select
												className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-blue-500"
												value=""
												aria-label="Add a stage from the library"
												onChange={(e) => {
													addLibraryStage(e.target.value);
													e.target.value = "";
												}}>
												<option value="">+ Add from stage library…</option>
												{libraryOptions.map((stage) => (
													<option key={stage.name} value={stage.name}>
														{stage.name} ({stage.duration_days} days)
													</option>
												))}
											</select>
										)}
									</div>

									<section className="space-y-3 border-t border-slate-200 pt-5">
										<div className="space-y-1">
											<h3 className="text-lg font-semibold text-slate-900">Materials to order</h3>
											<p className="text-sm text-slate-600">
												Each one becomes a planned order. Link it to a stage and the app
												works out when to order it from the material&apos;s lead time,
												and reminds admins in time.
											</p>
										</div>
										<PlanMaterials
											items={planMaterials}
											onChange={setPlanMaterials}
											catalog={catalog}
											stages={stageOptions}
											canAddToCatalog={can.manageMaterials}
											emptyText={
												templateId && templateId !== "blank"
													? "This template has no materials. Add any this project needs, or skip — orders can be added later."
													: "No materials yet. Add any this project needs, or skip — orders can be added later."
											}
										/>
									</section>
								</div>
							)}

							{step === 3 && (
								<div className="space-y-5">
									<div className="space-y-1">
										<h3 className="text-lg font-semibold text-slate-900">Initial site photos</h3>
										<p className="text-sm text-slate-600">
											Upload photos showing the site's current condition before
											work begins. These are especially useful for renovation
											projects.
										</p>
									</div>

									<div className="rounded-lg border border-blue-100 bg-blue-50 p-4 text-sm text-blue-900">
										<strong className="font-semibold">Why upload initial photos?</strong>
										<p className="mt-1 leading-6">
											They establish a visual baseline. Later, the AI can
											compare daily site photos with these images to help
											identify changes and progress.
										</p>
										<span className="mt-2 block text-xs text-blue-700">Optional — you can skip this step.</span>
									</div>

									<label className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-5 py-8 text-sm text-slate-600 transition hover:border-blue-400 hover:bg-blue-50">
										<span className="text-3xl text-blue-600">＋</span>
										<strong className="font-semibold text-slate-900">Select site photos</strong>
										<span className="text-xs">JPEG, PNG or WebP</span>
										<input
											className="sr-only"
											type="file"
											accept="image/jpeg,image/png,image/webp"
											multiple
											onChange={(e) => {
												addPhotos(e.target.files);
												e.target.value = "";
											}}
										/>
									</label>

									{photos.length > 0 && (
										<div className="space-y-3">
											{photos.map((photo) => (
												<article
													className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-start"
													key={photo.id}>
													<img
														src={photo.preview}
														alt={photo.file.name}
														className="h-24 w-full rounded-lg object-cover sm:w-32"
													/>

													<div className="min-w-0 flex-1 space-y-1">
														<strong className="block truncate text-sm font-semibold text-slate-900">{photo.file.name}</strong>
														<span className="block text-xs text-slate-500">
															{(photo.file.size / (1024 * 1024)).toFixed(2)} MB
														</span>

														<div className="mt-2 space-y-1.5 text-sm font-medium text-slate-700">
															<span>Photo description</span>
															<AiTextField
																value={photo.description}
																onChange={(value) =>
																	updatePhotoDescription(photo.id, value)
																}
																field="Baseline site photo description"
																context={projectContext}
																rows={2}
																placeholder="e.g. Existing damaged wall"
																ariaLabel="Photo description"
															/>
														</div>
													</div>

													<button
														type="button"
														className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50"
														aria-label="Remove photo"
														onClick={() => removePhoto(photo.id)}>
														×
													</button>
												</article>
											))}
										</div>
									)}

									<p className="text-xs text-slate-500">
										You can also add initial site photos later from the project
										details page.
									</p>
								</div>
							)}

							{error && <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

							<div className="mt-7 flex flex-col-reverse justify-between gap-3 border-t border-slate-100 pt-5 sm:flex-row">
								<button
									type="button"
									className="min-h-11 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
									onClick={step === 0 ? resetWizard : previousStep}>
									{step === 0 ? "Cancel" : "Back"}
								</button>

								{step < 3 ? (
									<button
										type="button"
										className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
										disabled={step === 0 && !templateId}
										onClick={nextStep}>
										Continue
									</button>
								) : (
									<button
										type="button"
										className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
										onClick={createProject}
										disabled={saving || uploading}>
										{saving
											? "Creating project..."
											: `Create project${photos.length ? ` & upload ${photos.length} photos` : ""}`}
									</button>
								)}
							</div>
						</>
					)}

					{createdProject && (
						<div className="flex flex-col items-center gap-3 py-8 text-center">
							<div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-2xl font-bold text-emerald-700">✓</div>
							<h3 className="text-xl font-bold text-slate-900">{createdProject.name}</h3>
							<p className="max-w-lg text-sm leading-6 text-slate-600">
								Project {createdProject.code} has been created with its
								construction plan.
							</p>

							{uploading && <p>Uploading initial site photos...</p>}

							{error && <div className="w-full rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

							{success && (
								<div className="w-full rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</div>
							)}

							{photos.length > 0 && (
								<button
									type="button"
									className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:opacity-50"
									disabled={uploading}
									onClick={retryFailedUploads}>
									Retry {photos.length} failed photo upload(s)
								</button>
							)}

							{photos.length === 0 && !uploading && (
								<button
									type="button"
									className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800"
									onClick={resetWizard}>
									Finish
								</button>
							)}
						</div>
					)}
				</section>
			)}

			<section className="space-y-5">
				<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
					<div>
						<h2 className="text-2xl font-bold text-slate-900">Your projects</h2>
						<p className="mt-1 text-sm text-slate-600">View and manage your construction projects.</p>
					</div>
					<span className="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">{projects.length} projects</span>
				</div>

				{loading ? (
					<div className="grid gap-4">
						<div className="h-40 animate-pulse rounded-xl bg-slate-200" />
						<div className="h-40 animate-pulse rounded-xl bg-slate-200" />
					</div>
				) : projects.length === 0 ? (
					<div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-12 text-center">
						<h3 className="text-lg font-semibold text-slate-900">No projects yet</h3>
						<p className="mt-2 text-sm text-slate-600">
							{can.createProjects
								? "Create your first project to start tracking site progress."
								: "You haven't been assigned to a project yet. Ask your admin or supervisor."}
						</p>
						{!showForm && can.createProjects && (
							<button
								className="mt-5 min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800"
								onClick={() => setShowForm(true)}>
								Create your first project
							</button>
						)}
					</div>
				) : (
					<div className="grid gap-4">
						{projects.map((project) => (
							<article
								className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
								key={project.id}>
								<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
									<div>
										<span className="text-xs font-bold tracking-wide text-blue-700">{project.code}</span>
										<h3 className="mt-1 text-lg font-semibold text-slate-900">{project.name}</h3>
										<p className="mt-0.5 text-sm text-slate-600">{project.client_name}</p>
									</div>

									<span className={`w-fit rounded-full px-3 py-1 text-xs font-semibold capitalize ${statusStyles[project.status]}`}>
										{project.status.replace("_", " ")}
									</span>
								</div>

								<div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
									<span>📍 {project.location}</span>
									<span>{project.project_type.replace("_", " ")}</span>
									<span>Started {project.start_date}</span>
									{project.expected_completion_date && (
										<span>Due {project.expected_completion_date}</span>
									)}
								</div>

								{typeof project.progress_percent === "number" && (
									<div className="mt-4 flex items-center gap-3">
										<div
											className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200"
											role="progressbar"
											aria-valuenow={project.progress_percent}
											aria-valuemin={0}
											aria-valuemax={100}
											aria-label="Project progress">
											<div
												className="h-full rounded-full bg-blue-600"
												style={{ width: `${project.progress_percent}%` }}
											/>
										</div>
										<span className="w-10 text-right text-xs font-semibold text-slate-700">
											{project.progress_percent}%
										</span>
									</div>
								)}

								<div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
									<a
										href={`/projects/${project.id}`}
										className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">
										Project overview →
									</a>

									{can.readReports && (
										<a
											href={`/projects/${project.id}/reports`}
											className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
											Daily reports
										</a>
									)}

									{project.status !== "archived" && can.archiveProjects && (
										<button
											className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
											onClick={() => archiveProject(project.id)}>
											Archive
										</button>
									)}
								</div>
							</article>
						))}
					</div>
				)}
			</section>
		</main>
	);
}
