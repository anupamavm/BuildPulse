"use client";

import { useCallback, useEffect, useState } from "react";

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
};

type StageDraft = {
	id: string;
	name: string;
	description: string;
	activities: string;
	completion_criteria: string;
	planned_start_date: string;
	planned_end_date: string;
};

type BaselinePhotoDraft = {
	id: string;
	file: File;
	description: string;
	preview: string;
};

type ProjectForm = {
	name: string;
	code: string;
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
	client_name: "",
	location: "",
	project_type: "commercial",
	start_date: today(),
	expected_completion_date: "",
	description: "",
};

const createStage = (): StageDraft => ({
	id: crypto.randomUUID(),
	name: "",
	description: "",
	activities: "",
	completion_criteria: "",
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

export default function ProjectsPage() {
	const [projects, setProjects] = useState<Project[]>([]);
	const [loading, setLoading] = useState(true);

	const [showForm, setShowForm] = useState(false);
	const [step, setStep] = useState(0);

	const [form, setForm] = useState<ProjectForm>(initialForm);
	const [stages, setStages] = useState<StageDraft[]>([createStage()]);
	const [photos, setPhotos] = useState<BaselinePhotoDraft[]>([]);

	const [saving, setSaving] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");

	const [createdProject, setCreatedProject] = useState<Project | null>(null);

	const loadProjects = useCallback(async () => {
		setLoading(true);

		try {
			const response = await fetch(`${API}/api/v1/projects`);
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

	// Release preview URLs when the wizard closes or the component unmounts.
	useEffect(() => {
		return () => {
			photos.forEach((photo) => URL.revokeObjectURL(photo.preview));
		};
	}, [photos]);

	function updateForm<K extends keyof ProjectForm>(
		field: K,
		value: ProjectForm[K],
	) {
		setForm((current) => ({ ...current, [field]: value }));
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

	function addStage() {
		setStages((current) => [...current, createStage()]);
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

		if (step === 0) {
			if (
				!form.name.trim() ||
				!form.code.trim() ||
				!form.client_name.trim() ||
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
		}

		if (step === 1) {
			if (stages.length === 0) {
				setError("Add at least one construction stage.");
				return false;
			}

			if (stages.some((stage) => !stage.name.trim())) {
				setError("Every stage must have a name.");
				return false;
			}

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

		return true;
	}

	function nextStep() {
		if (!validateStep()) return;
		setStep((current) => Math.min(current + 1, 2));
	}

	function previousStep() {
		setError("");
		setStep((current) => Math.max(current - 1, 0));
	}

	function resetWizard() {
		photos.forEach((photo) => URL.revokeObjectURL(photo.preview));

		setForm(initialForm);
		setStages([createStage()]);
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
				const response = await fetch(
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

		const payload = {
			...form,
			expected_completion_date: form.expected_completion_date || null,
			description: form.description.trim() || null,

			stages: stages.map((stage, index) => ({
				name: stage.name.trim(),
				description: stage.description.trim() || null,
				sequence: index + 1,
				activities: toStringArray(stage.activities),
				completion_criteria: toStringArray(stage.completion_criteria),
				planned_start_date: stage.planned_start_date || null,
				planned_end_date: stage.planned_end_date || null,
			})),
		};

		try {
			const response = await fetch(`${API}/api/v1/projects`, {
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
			const response = await fetch(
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
		"Project details",
		"Construction plan",
		"Initial site photos",
	];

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

				{!showForm && (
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

			{error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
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
								Define the project and its construction stages.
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
							<div className="mb-7 grid gap-2 sm:grid-cols-3">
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
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Client name *
											<input
												value={form.client_name}
												onChange={(e) =>
													updateForm("client_name", e.target.value)
												}
												placeholder="Client or company"
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project location *
											<input
												value={form.location}
												onChange={(e) => updateForm("location", e.target.value)}
												placeholder="City, state or full address"
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700">
											Project type *
											<select
												className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
												className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
												value={form.expected_completion_date}
												min={form.start_date}
												onChange={(e) =>
													updateForm("expected_completion_date", e.target.value)
												}
											/>
										</label>

										<label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
											Project description
											<textarea
												value={form.description}
												onChange={(e) =>
													updateForm("description", e.target.value)
												}
												placeholder="Describe the project..."
												rows={4}
												className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
											/>
										</label>
									</div>
								</div>
							)}

							{step === 1 && (
								<div className="space-y-5">
									<div className="space-y-1">
										<h3 className="text-lg font-semibold text-slate-900">Construction plan</h3>
										<p className="text-sm text-slate-600">
											Define the stages for this specific project. The AI will
											use this plan to interpret future site updates.
										</p>
									</div>

									<div className="space-y-4">
										{stages.map((stage, index) => (
											<article
												className="rounded-xl border border-slate-200 bg-slate-50 p-4 sm:p-5"
												key={stage.id}>
												<div className="mb-4 flex items-center justify-between gap-3">
													<div className="flex items-center gap-3">
														<span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm font-bold text-blue-800">{index + 1}</span>
														<div>
															<h4 className="font-semibold text-slate-900">Construction stage {index + 1}</h4>
															<p className="text-sm text-slate-600">Define the work and expected outcome.</p>
														</div>
													</div>

													<div className="flex gap-1">
														<button
															type="button"
															className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
															title="Move stage up"
															aria-label="Move stage up"
															disabled={index === 0}
															onClick={() => moveStage(index, -1)}>
															↑
														</button>
														<button
															type="button"
															className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
															title="Move stage down"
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

												<div className="grid gap-4 sm:grid-cols-2">
													<label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
														Stage name *
														<input
															className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
															value={stage.name}
															onChange={(e) =>
																updateStage(stage.id, "name", e.target.value)
															}
															placeholder="e.g. Foundation work"
														/>
													</label>

													<label className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
														Description
														<textarea
															rows={2}
															className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
															value={stage.description}
															onChange={(e) =>
																updateStage(
																	stage.id,
																	"description",
																	e.target.value,
																)
															}
															placeholder="What does this stage involve?"
														/>
													</label>

													<label className="space-y-1.5 text-sm font-medium text-slate-700">
														Planned start
														<input
															type="date"
															className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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
															className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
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

													<label className="space-y-1.5 text-sm font-medium text-slate-700">
														Activities
														<textarea
															rows={4}
															className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
															value={stage.activities}
															onChange={(e) =>
																updateStage(
																	stage.id,
																	"activities",
																	e.target.value,
																)
															}
															placeholder={
																"Remove old flooring\nPrepare the surface\nInstall new flooring"
															}
														/>
														<span className="text-xs text-slate-500">
															Enter one activity per line.
														</span>
													</label>

													<label className="space-y-1.5 text-sm font-medium text-slate-700">
														Completion criteria
														<textarea
															rows={4}
															className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
															value={stage.completion_criteria}
															onChange={(e) =>
																updateStage(
																	stage.id,
																	"completion_criteria",
																	e.target.value,
																)
															}
															placeholder={
																"Flooring installed\nArea cleaned\nPM approval received"
															}
														/>
														<span className="text-xs text-slate-500">
															Enter one criterion per line.
														</span>
													</label>
												</div>
											</article>
										))}
									</div>

									<button
										type="button"
										className="rounded-lg border border-dashed border-blue-300 px-4 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-50"
										onClick={addStage}>
										+ Add another stage
									</button>
								</div>
							)}

							{step === 2 && (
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
													className="flex flex-col gap-3 rounded-xl border border-slate-200 p-3 sm:flex-row sm:items-center"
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

														<label className="mt-2 block space-y-1.5 text-sm font-medium text-slate-700">
															Photo description
															<input
																className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
																value={photo.description}
																onChange={(e) =>
																	updatePhotoDescription(
																		photo.id,
																		e.target.value,
																	)
																}
																placeholder="e.g. Existing damaged wall"
															/>
														</label>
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

							{error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

							<div className="mt-7 flex flex-col-reverse justify-between gap-3 border-t border-slate-100 pt-5 sm:flex-row">
								<button
									type="button"
									className="min-h-11 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
									onClick={step === 0 ? resetWizard : previousStep}>
									{step === 0 ? "Cancel" : "Back"}
								</button>

								{step < 2 ? (
									<button
										type="button"
										className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800"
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
						<p className="mt-2 text-sm text-slate-600">Create your first project to start tracking site progress.</p>
						{!showForm && (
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

								<div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
									<a
										href={`/projects/${project.id}`}
										className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">
										Project overview →
									</a>

									<a
										href={`/projects/${project.id}/reports`}
										className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
										Daily reports
									</a>

									{project.status !== "archived" && (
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
