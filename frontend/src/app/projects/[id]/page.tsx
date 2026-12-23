"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../../components/api";
import { useAuth } from "../../components/auth";
import ProjectMaterials from "../../components/ProjectMaterials";
import ProjectStatusPanel from "../../components/ProjectStatusPanel";
import ProjectTeam from "../../components/ProjectTeam";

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

const stageStatusStyles: Record<string, string> = {
	completed: "bg-emerald-100 text-emerald-800",
	in_progress: "bg-blue-100 text-blue-800",
	planned: "bg-slate-100 text-slate-600",
	pending: "bg-slate-100 text-slate-600",
};

type ProjectStage = {
	id: number;
	name: string;
	description: string | null;
	sequence: number;
	activities: string[];
	completion_criteria: string[];
	criteria_met: string[];
	duration_days: number | null;
	progress_percent: number;
	planned_start_date: string | null;
	planned_end_date: string | null;
	status: string;
};

type BaselinePhoto = {
	id: number;
	filename: string;
	content_type: string;
	size_bytes: number;
	description: string | null;
	created_at: string;
};

type Project = {
	id: number;
	name: string;
	code: string;
	client_name: string;
	location: string;
	project_type: string;
	start_date: string;
	expected_completion_date: string | null;
	status: ProjectStatus;
	description: string | null;
	created_at: string;
	updated_at: string;
	stages: ProjectStage[];
	baseline_photos: BaselinePhoto[];
	progress_percent: number;
};

async function readResponse(response: Response) {
	const text = await response.text();

	let data: any = {};

	try {
		data = text ? JSON.parse(text) : {};
	} catch {
		data = {
			detail: text || "The server returned an invalid response.",
		};
	}

	if (!response.ok) {
		throw new Error(
			typeof data.detail === "string"
				? data.detail
				: "Could not retrieve project information.",
		);
	}

	return data;
}

function formatDate(value: string | null) {
	if (!value) return "Not scheduled";

	return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

function formatDateTime(value: string) {
	return new Date(value).toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
	});
}

function formatLabel(value: string) {
	return value.replaceAll("_", " ");
}

function formatFileSize(bytes: number) {
	if (bytes < 1024 * 1024) {
		return `${(bytes / 1024).toFixed(0)} KB`;
	}

	return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function ProjectDetailsPage() {
	const params = useParams();
	const projectId = params.id as string;
	const { user, can } = useAuth();
	const router = useRouter();
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState("");

	const [project, setProject] = useState<Project | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [expandedStages, setExpandedStages] = useState<number[]>([]);
	const [savingStage, setSavingStage] = useState<number | null>(null);
	const [stageError, setStageError] = useState("");

	const loadProject = useCallback(async () => {
		if (!projectId) return;

		setLoading(true);
		setError("");

		try {
			const response = await apiFetch(`${API}/api/v1/projects/${projectId}`, {
				cache: "no-store",
			});

			const data: Project = await readResponse(response);

			data.stages = [...(data.stages ?? [])].sort(
				(a, b) => a.sequence - b.sequence,
			);

			setProject(data);
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not load this project.",
			);
		} finally {
			setLoading(false);
		}
	}, [projectId]);

	useEffect(() => {
		loadProject();
	}, [loadProject]);

	async function updateStage(
		stageId: number,
		changes: { status?: string; criteria_met?: string[] },
	) {
		setSavingStage(stageId);
		setStageError("");

		try {
			const response = await apiFetch(
				`${API}/api/v1/projects/${projectId}/stages/${stageId}`,
				{
					method: "PATCH",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(changes),
				},
			);

			const data: Project = await readResponse(response);
			data.stages = [...(data.stages ?? [])].sort(
				(a, b) => a.sequence - b.sequence,
			);
			setProject(data);
		} catch (err) {
			setStageError(
				err instanceof Error ? err.message : "Could not update the stage.",
			);
		} finally {
			setSavingStage(null);
		}
	}

	function toggleCriterion(stage: ProjectStage, criterion: string) {
		const met = stage.criteria_met ?? [];
		updateStage(stage.id, {
			criteria_met: met.includes(criterion)
				? met.filter((item) => item !== criterion)
				: [...met, criterion],
		});
	}

	function toggleStage(stageId: number) {
		setExpandedStages((current) =>
			current.includes(stageId)
				? current.filter((id) => id !== stageId)
				: [...current, stageId],
		);
	}

	if (loading) {
		return (
			<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-4 sm:w-[calc(100%-3rem)]">
				<div className="h-40 animate-pulse rounded-2xl bg-slate-200" />
				<div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
				<div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
			</main>
		);
	}

	if (error || !project) {
		return (
			<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-5 sm:w-[calc(100%-3rem)]">
				<Link
					href="/projects"
					className="inline-flex items-center text-sm font-semibold text-blue-700 hover:text-blue-900">
					← Back to projects
				</Link>

				<div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
					{error || "Project not found."}
				</div>

				<button
					className="min-h-11 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-800"
					onClick={loadProject}>
					Try again
				</button>
			</main>
		);
	}

	const stages = project.stages ?? [];
	const baselinePhotos = project.baseline_photos ?? [];

	const completedStages = stages.filter(
		(stage) => stage.status === "completed",
	).length;

	const inProgressStages = stages.filter(
		(stage) => stage.status === "in_progress",
	).length;

	const progress = project.progress_percent ?? 0;

	return (
		<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-6 sm:w-[calc(100%-3rem)]">
			<div className="flex items-center justify-between gap-3">
				<Link
					href="/projects"
					className="inline-flex items-center text-sm font-semibold text-blue-700 hover:text-blue-900">
					← All projects
				</Link>

				{can.readReports && (
					<div className="flex flex-wrap items-center gap-2">
						<Link
							href={`/projects/${project.id}/insights`}
							className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100">
							Progress &amp; trends
						</Link>
						<Link
							href={`/projects/${project.id}/reports`}
							className="inline-flex min-h-10 items-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">
							Daily reports →
						</Link>
					</div>
				)}
			</div>

			{/* Project heading */}
			<section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
				<div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
					<div>
						<p className="text-xs font-bold tracking-[0.12em] text-slate-500">PROJECT OVERVIEW</p>
						<div className="mt-2 flex flex-wrap items-center gap-3">
							<h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{project.name}</h1>
							<span className={`w-fit rounded-full px-3 py-1 text-xs font-semibold capitalize ${statusStyles[project.status]}`}>
								{formatLabel(project.status)}
							</span>
						</div>

						<p className="mt-2 text-sm text-slate-600">
							{project.code} · {project.client_name}
						</p>
					</div>
				</div>

				{project.description && (
					<p className="mt-5 max-w-3xl border-t border-slate-100 pt-4 text-sm leading-6 text-slate-700">{project.description}</p>
				)}
			</section>

			{/* Project information */}
			<section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
					<span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Location</span>
					<strong className="mt-2 block text-sm font-semibold text-slate-900">{project.location}</strong>
				</article>

				<article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
					<span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Project type</span>
					<strong className="mt-2 block text-sm font-semibold capitalize text-slate-900">{formatLabel(project.project_type)}</strong>
				</article>

				<article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
					<span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Start date</span>
					<strong className="mt-2 block text-sm font-semibold text-slate-900">{formatDate(project.start_date)}</strong>
				</article>

				<article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
					<span className="block text-xs font-semibold uppercase tracking-wide text-slate-500">Expected completion</span>
					<strong className="mt-2 block text-sm font-semibold text-slate-900">{formatDate(project.expected_completion_date)}</strong>
				</article>
			</section>

			<ProjectStatusPanel
				projectId={project.id}
				refreshKey={project.stages
					.map((stage) => `${stage.status}:${stage.criteria_met?.length ?? 0}`)
					.join(",")}
			/>

			{/* Construction plan */}
			<section className="space-y-4">
				<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
					<div>
						<p className="text-xs font-bold tracking-[0.12em] text-slate-500">PROJECT EXECUTION</p>
						<h2 className="mt-1 text-2xl font-bold text-slate-900">Construction plan</h2>
						<p className="mt-1 text-sm text-slate-600">The project-specific stages defined by the project manager.</p>
					</div>

					<span className="w-fit rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">
						{stages.length} {stages.length === 1 ? "stage" : "stages"}
					</span>
				</div>

				<div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
					<div className="mb-3 flex items-center justify-between gap-3">
						<div>
							<strong className="block text-sm font-semibold text-slate-900">Project progress</strong>
							<span className="mt-1 block text-xs text-slate-500">
								{completedStages} of {stages.length} stages completed
								{inProgressStages > 0 && ` · ${inProgressStages} in progress`}
							</span>
						</div>

						<strong className="text-lg font-bold text-slate-900">{progress}%</strong>
					</div>

					<div
						className="h-2 overflow-hidden rounded-full bg-slate-200"
						role="progressbar"
						aria-valuenow={progress}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-label="Completed construction stages">
						<div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
					</div>

					<p className="mt-3 text-xs leading-5 text-slate-500">
						Each stage counts by the share of its completion criteria that are
						met, weighted by its planned duration. Criteria are ticked when you
						confirm AI stage assessments in daily reports, or by hand below.
					</p>
				</div>

				{stageError && (
					<div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
						{stageError}
					</div>
				)}

				{stages.length === 0 ? (
					<div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
						<h3 className="font-semibold text-slate-900">No construction stages</h3>
						<p className="mt-1 text-sm text-slate-600">This project does not have a defined construction plan yet.</p>
					</div>
				) : (
					<div className="space-y-3">
						{stages.map((stage, index) => {
							const expanded = expandedStages.includes(stage.id);

							return (
								<article
									className="flex gap-3"
									key={stage.id}>
									<div className="flex w-9 shrink-0 flex-col items-center">
										<span className={`z-10 flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold ${
											stageStatusStyles[stage.status] ?? "bg-slate-100 text-slate-600"
										}`}>
											{stage.status === "completed" ? "✓" : index + 1}
										</span>

										{index !== stages.length - 1 && (
											<span className="w-px flex-1 bg-slate-200" />
										)}
									</div>

									<div className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white shadow-sm">
										<button
											type="button"
											className="w-full rounded-xl p-4 text-left transition hover:bg-slate-50"
											onClick={() => toggleStage(stage.id)}
											aria-expanded={expanded}>
											<div className="flex items-start justify-between gap-3">
												<div>
													<span className="text-[11px] font-bold tracking-wide text-blue-700">
														STAGE {index + 1}
													</span>
													<h3 className="mt-1 font-semibold text-slate-900">{stage.name}</h3>
													{stage.description && <p className="mt-1 text-sm text-slate-600">{stage.description}</p>}
												</div>

												<div className="flex shrink-0 items-center gap-2">
													<span
														className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${
															stageStatusStyles[stage.status] ?? "bg-slate-100 text-slate-600"
														}`}>
														{formatLabel(stage.status)}
													</span>
													<span className="text-lg text-slate-500">
														{expanded ? "−" : "+"}
													</span>
												</div>
											</div>

											<div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-500">
												<span>
													Start: {formatDate(stage.planned_start_date)}
												</span>
												<span>End: {formatDate(stage.planned_end_date)}</span>
												{stage.duration_days && (
													<span>{stage.duration_days} days</span>
												)}
											</div>

											<div className="mt-3 flex items-center gap-3">
												<div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
													<div
														className={`h-full rounded-full ${
															stage.status === "completed" ? "bg-emerald-500" : "bg-blue-500"
														}`}
														style={{ width: `${stage.progress_percent ?? 0}%` }}
													/>
												</div>
												<span className="w-20 text-right text-xs font-medium text-slate-600">
													{stage.progress_percent ?? 0}%
													{stage.completion_criteria?.length > 0 &&
														` · ${stage.criteria_met?.length ?? 0}/${stage.completion_criteria.length}`}
												</span>
											</div>
										</button>

										{expanded && (
											<div className="border-t border-slate-100 p-4">
												<div className="grid gap-5 sm:grid-cols-2">
													<div>
														<h4 className="text-sm font-semibold text-slate-900">Planned activities</h4>

														{stage.activities?.length ? (
															<ul>
																{stage.activities.map((activity, i) => (
																	<li key={`${stage.id}-activity-${i}`}>
																		{activity}
																	</li>
																))}
															</ul>
														) : (
															<p className="mt-2 text-sm text-slate-500">
																No activities specified.
															</p>
														)}
													</div>

													<div>
														<h4 className="text-sm font-semibold text-slate-900">Completion criteria</h4>

														{stage.completion_criteria?.length ? (
															<ul className="mt-2 space-y-1.5">
																{stage.completion_criteria.map(
																	(criterion, i) => (
																		<li key={`${stage.id}-criteria-${i}`}>
																			<label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
																				<input
																					type="checkbox"
																					className="mt-0.5 h-4 w-4 accent-emerald-600"
																					checked={stage.criteria_met?.includes(criterion) ?? false}
																					disabled={!can.editProjects || savingStage === stage.id}
																					onChange={() => toggleCriterion(stage, criterion)}
																				/>
																				<span>{criterion}</span>
																			</label>
																		</li>
																	),
																)}
															</ul>
														) : (
															<p className="mt-2 text-sm text-slate-500">
																No completion criteria specified.
															</p>
														)}
													</div>
												</div>

												<div className="mt-5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
													<label className="flex items-center gap-2 text-sm font-medium text-slate-700">
														Stage status
														<select
															className="min-h-9 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm text-slate-900 outline-none focus:border-blue-500"
															value={stage.status === "pending" ? "planned" : stage.status}
															disabled={!can.editProjects || savingStage === stage.id}
															onChange={(e) =>
																updateStage(stage.id, { status: e.target.value })
															}>
															<option value="planned">Planned</option>
															<option value="in_progress">In progress</option>
															<option value="completed">Completed</option>
														</select>
													</label>
													{savingStage === stage.id && (
														<span className="text-xs text-slate-500">Saving...</span>
													)}
												</div>
											</div>
										)}
									</div>
								</article>
							);
						})}
					</div>
				)}
			</section>

			<ProjectMaterials
				projectId={project.id}
				stages={project.stages.map((stage) => ({
					id: stage.id,
					name: stage.name,
					planned_start_date: stage.planned_start_date,
				}))}
				canManage={can.manageMaterials}
			/>

			{user && (
				<ProjectTeam
					projectId={project.id}
					canEdit={can.editProjects}
					currentUserId={user.role === "supervisor" ? user.id : -1}
				/>
			)}

			{/* Baseline photos */}
			<section className="space-y-4">
				<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
					<div>
						<p className="text-xs font-bold tracking-[0.12em] text-slate-500">INITIAL SITE CONDITION</p>
						<h2 className="mt-1 text-2xl font-bold text-slate-900">Baseline photos</h2>
						<p className="mt-1 text-sm text-slate-600">Reference photos captured at the beginning of the project.</p>
					</div>

					<span className="w-fit rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-600">{baselinePhotos.length} photos</span>
				</div>

				{baselinePhotos.length === 0 ? (
					<div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center">
						<h3 className="font-semibold text-slate-900">No baseline photos uploaded</h3>
						<p className="mx-auto mt-1 max-w-xl text-sm text-slate-600">
							Initial site photos can help establish the starting condition,
							especially for renovation projects.
						</p>
					</div>
				) : (
					<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
						{baselinePhotos.map((photo) => (
							<article
								className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm"
								key={photo.id}>
								<a
									href={`${API}/api/v1/projects/${project.id}/baseline-photos/${photo.id}/file`}
									target="_blank"
									rel="noreferrer"
									className="block aspect-[4/3] bg-slate-100">
									<img
										src={`${API}/api/v1/projects/${project.id}/baseline-photos/${photo.id}/file`}
										alt={photo.description || photo.filename}
										loading="lazy"
										className="h-full w-full object-cover"
									/>
								</a>

								<div className="space-y-1 p-3">
									<strong className="block truncate text-sm font-semibold text-slate-900">{photo.description || photo.filename}</strong>
									<span className="block text-xs text-slate-500">{formatFileSize(photo.size_bytes)}</span>
									<span className="block text-xs text-slate-500">Uploaded {formatDateTime(photo.created_at)}</span>
								</div>
							</article>
						))}
					</div>
				)}
			</section>

			{/* Footer */}
			<div className="flex flex-col justify-between gap-4 border-t border-slate-200 pt-5 sm:flex-row sm:items-center">
				<div>
					<span className="block text-xs text-slate-500">Project created</span>
					<strong className="mt-1 block text-sm font-semibold text-slate-900">{formatDateTime(project.created_at)}</strong>
				</div>

				{can.readReports && (
					<Link
						href={`/projects/${project.id}/reports`}
						className="inline-flex min-h-10 items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800">
						Open daily reports →
					</Link>
				)}
			</div>
			{can.deleteProjects && (
				<section className="rounded-2xl border border-red-200 bg-white p-5 sm:p-6">
					<h2 className="text-lg font-semibold text-red-800">Delete project</h2>
					<p className="mt-1 text-sm text-slate-600">
						Permanently removes the project with its stages, daily reports, photos, videos and
						material orders. This can&apos;t be undone. To keep the history, archive it instead.
					</p>
					{deleteError && <p className="mt-2 text-sm text-red-700" role="alert">{deleteError}</p>}
					<button
						type="button"
						disabled={deleting}
						className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
						onClick={async () => {
							const typed = window.prompt(`This deletes ${project.name} and everything in it. Type the project code (${project.code}) to confirm.`);
							if (typed === null) return;
							if (typed.trim() !== project.code) {
								setDeleteError("The code didn't match, so nothing was deleted.");
								return;
							}
							setDeleting(true);
							setDeleteError("");
							try {
								const response = await apiFetch(`${API}/api/v1/projects/${project.id}?confirm=${encodeURIComponent(project.code)}`, { method: "DELETE" });
								if (!response.ok) {
									const data = await response.json().catch(() => ({}));
									throw new Error(typeof data.detail === "string" ? data.detail : "Could not delete the project.");
								}
								router.replace("/projects");
							} catch (err) {
								setDeleteError(err instanceof Error ? err.message : "Could not delete the project.");
								setDeleting(false);
							}
						}}>
						{deleting ? "Deleting…" : "Delete project…"}
					</button>
				</section>
			)}
		</main>
	);
}
