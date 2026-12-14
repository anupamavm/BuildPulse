"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

import { useRole } from "../../../components/useRole";
import { apiFetch } from "../../../components/api";

const API = (
	process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

type StageAssessment = {
	id: number;
	predicted_stage_id: number;
	confirmed_stage_id: number | null;
	predicted_stage: {
		id: number;
		name: string;
		sequence: number;
		status: string;
	};
	confirmed_stage: {
		id: number;
		name: string;
		sequence: number;
		status: string;
	} | null;
	confidence_score: number | null;
	observations: string[];
	progress_observations: string[];
	evidence_media_ids: number[];
	status: string;
	review_notes: string | null;
	reviewed_by: string | null;
	reviewed_at: string | null;
};

type Project = {
	id: number;
	name: string;
	code: string;
	location: string;
};

type Report = {
	id: number;
	report_date: string;
	author_name: string;
	weather: string | null;
	status: string;
	media: { id: number }[];
	stage_assessments: StageAssessment[];
};

function getToday() {
	const now = new Date();
	const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);

	return localDate.toISOString().slice(0, 10);
}

const STATUS_LABELS: Record<string, string> = {
	draft: "Draft",
	generated: "Draft ready",
	returned: "Returned for changes",
	submitted: "Awaiting approval",
	approved: "Approved",
};

function reportStatusClasses(status: string) {
	switch (status) {
		case "approved":
			return "bg-green-100 text-green-700";
		case "generated":
			return "bg-blue-100 text-blue-700";
		case "submitted":
			return "bg-violet-100 text-violet-800";
		case "returned":
			return "bg-amber-100 text-amber-800";
		default:
			return "bg-gray-100 text-gray-700";
	}
}

export default function ProjectReportsPage() {
	const params = useParams<{ id: string }>();
	const projectId = params.id;
	const router = useRouter();
	const { role, name, can } = useRole();

	const [project, setProject] = useState<Project | null>(null);
	const [reports, setReports] = useState<Report[]>([]);

	const [form, setForm] = useState({
		report_date: getToday(),
		author_name: "",
		weather: "",
		notes: "",
	});

	// Prefill the author with the name remembered for the current role.
	useEffect(() => {
		if (role === "supervisor" && name) {
			setForm((current) =>
				current.author_name ? current : { ...current, author_name: name },
			);
		}
	}, [role, name]);

	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [showForm, setShowForm] = useState(false);

	const load = useCallback(async () => {
		setLoading(true);
		setError("");

		try {
			const [projectResponse, reportsResponse] = await Promise.all([
				apiFetch(`${API}/api/v1/projects/${projectId}`, {
					cache: "no-store",
				}),
				apiFetch(`${API}/api/v1/projects/${projectId}/reports`, {
					cache: "no-store",
				}),
			]);

			if (!projectResponse.ok || !reportsResponse.ok) {
				throw new Error("Could not load project reports.");
			}

			const [projectData, reportsData] = await Promise.all([
				projectResponse.json(),
				reportsResponse.json(),
			]);

			setProject(projectData);
			setReports(reportsData);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong.");
		} finally {
			setLoading(false);
		}
	}, [projectId]);

	useEffect(() => {
		void load();
	}, [load]);

	function resetForm() {
		setForm({
			report_date: getToday(),
			author_name: "",
			weather: "",
			notes: "",
		});
	}

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();

		setSaving(true);
		setError("");

		try {
			const response = await apiFetch(
				`${API}/api/v1/projects/${projectId}/reports`,
				{
					method: "POST",
					headers: {
						"Content-Type": "application/json",
					},
					body: JSON.stringify({
						...form,
						author_name: form.author_name.trim(),
						weather: form.weather.trim() || null,
						notes: form.notes.trim() || null,
					}),
				},
			);

			const result = await response.json();

			if (!response.ok) {
				throw new Error(
					typeof result.detail === "string"
						? result.detail
						: "Please check the report details.",
				);
			}

			router.push(`/reports/${result.id}`);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not create report.");
			setSaving(false);
		}
	}

	return (
		<main className="min-h-screen bg-gray-50 px-4 py-6 sm:px-6 lg:px-8">
			<div className="mx-auto max-w-5xl">
				<Link
					href="/projects"
					className="inline-flex items-center text-sm font-medium text-gray-600 transition hover:text-gray-900">
					<span
						className="mr-2"
						aria-hidden="true">
						←
					</span>
					Projects
				</Link>

				<header className="mt-6">
					<p className="text-xs font-semibold uppercase tracking-widest text-blue-600">
						Daily reporting
					</p>

					<h1 className="mt-2 text-2xl font-bold tracking-tight text-gray-900 sm:text-3xl">
						{project?.name ?? "Project reports"}
					</h1>

					{project && (
						<p className="mt-2 text-sm text-gray-500">
							{project.code}
							<span className="mx-2">·</span>
							{project.location}
						</p>
					)}
				</header>

				{error && !showForm && (
					<div
						role="alert"
						className="mt-6 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
						{error}
					</div>
				)}

				<div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
					<div>
						<h2 className="text-lg font-semibold text-gray-900">
							{showForm
								? "Create daily report"
								: `Daily reports (${reports.length})`}
						</h2>
						<p className="mt-1 text-sm text-gray-500">
							Record site activities and upload evidence. AI will identify the
							relevant construction stages.
						</p>
					</div>

					{can.writeReports && (
					<button
						type="button"
						onClick={() => {
							setShowForm((current) => !current);
							setError("");

							if (showForm) {
								resetForm();
							}
						}}
						className="inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2">
						{showForm ? "Cancel" : "+ New report"}
					</button>
					)}
				</div>

				{showForm && (
					<section className="mt-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
						<form
							onSubmit={handleSubmit}
							className="space-y-5">
							<div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
								<div>
									<label
										htmlFor="report_date"
										className="mb-2 block text-sm font-medium text-gray-700">
										Report date <span className="text-red-500">*</span>
									</label>

									<input
										id="report_date"
										required
										type="date"
										value={form.report_date}
										onChange={(event) =>
											setForm({
												...form,
												report_date: event.target.value,
											})
										}
										className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
									/>
								</div>

								<div>
									<label
										htmlFor="author_name"
										className="mb-2 block text-sm font-medium text-gray-700">
										Site executive name <span className="text-red-500">*</span>
									</label>

									<input
										id="author_name"
										required
										minLength={2}
										maxLength={120}
										value={form.author_name}
										onChange={(event) =>
											setForm({
												...form,
												author_name: event.target.value,
											})
										}
										placeholder="Enter your name"
										className="min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
									/>
								</div>
							</div>

							<div>
								<label
									htmlFor="weather"
									className="mb-2 block text-sm font-medium text-gray-700">
									Weather
								</label>

								<input
									id="weather"
									value={form.weather}
									onChange={(event) =>
										setForm({
											...form,
											weather: event.target.value,
										})
									}
									placeholder="Sunny, 24°C"
									className="min-h-11 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
								/>
							</div>

							<div>
								<label
									htmlFor="notes"
									className="mb-2 block text-sm font-medium text-gray-700">
									Site notes
								</label>

								<textarea
									id="notes"
									rows={5}
									maxLength={20000}
									value={form.notes}
									onChange={(event) =>
										setForm({
											...form,
											notes: event.target.value,
										})
									}
									placeholder="Describe today's site activities, work completed, workforce, materials, equipment, delays or issues..."
									className="w-full rounded-lg border border-gray-300 px-3 py-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
								/>
							</div>

							<div className="rounded-lg border border-blue-100 bg-blue-50 p-4">
								<div className="flex items-start gap-3">
									<div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700">
										<span aria-hidden="true">✦</span>
									</div>

									<div>
										<h3 className="text-sm font-semibold text-blue-900">
											AI construction-stage identification
										</h3>
										<p className="mt-1 text-sm leading-6 text-blue-800">
											You do not need to select a construction stage. AI will
											analyze your notes, photos, videos and voice recordings
											against this project's construction plan.
										</p>
									</div>
								</div>
							</div>

							{error && (
								<div
									role="alert"
									className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
									{error}
								</div>
							)}

							<div className="flex flex-col-reverse gap-3 border-t border-gray-100 pt-5 sm:flex-row sm:justify-end">
								<button
									type="button"
									onClick={() => {
										setShowForm(false);
										resetForm();
										setError("");
									}}
									disabled={saving}
									className="min-h-11 rounded-lg border border-gray-300 px-5 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-50">
									Cancel
								</button>

								<button
									type="submit"
									disabled={saving}
									className="min-h-11 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60">
									{saving ? "Creating report..." : "Create report"}
								</button>
							</div>
						</form>
					</section>
				)}

				<section className="mt-6">
					{loading ? (
						<div className="space-y-3">
							{[1, 2].map((item) => (
								<div
									key={item}
									className="h-32 animate-pulse rounded-xl bg-gray-200"
								/>
							))}
						</div>
					) : reports.length === 0 ? (
						<div className="rounded-xl border border-dashed border-gray-300 bg-white px-5 py-12 text-center">
							<h3 className="text-base font-semibold text-gray-900">
								No reports yet
							</h3>

							<p className="mt-2 text-sm text-gray-500">
								Create the first daily report for this project.
							</p>

							{!showForm && can.writeReports && (
								<button
									type="button"
									onClick={() => setShowForm(true)}
									className="mt-5 min-h-11 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-700">
									+ New report
								</button>
							)}
						</div>
					) : (
						<div className="space-y-3">
							{reports.map((report) => (
								<article
									key={report.id}
									className={`rounded-xl border bg-white p-4 shadow-sm transition hover:border-gray-300 sm:p-5 ${
										can.approveReports && report.status === "submitted"
											? "border-violet-300 ring-2 ring-violet-100"
											: "border-gray-200"
									}`}>
									<div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
										<div>
											<h3 className="font-semibold text-gray-900">
												{report.report_date}
											</h3>

											<p className="mt-1 text-sm text-gray-500">
												{report.author_name}
												{report.weather ? ` · ${report.weather}` : ""}
											</p>
										</div>

										<span
											className={`w-fit rounded-full px-3 py-1 text-xs font-semibold ${reportStatusClasses(report.status)}`}>
											{STATUS_LABELS[report.status] ?? report.status}
										</span>
									</div>

									<div className="mt-4 flex flex-wrap gap-2 text-xs text-gray-500">
										<span className="rounded-md bg-gray-100 px-2.5 py-1.5">
											{report.media.length} media file(s)
										</span>

										<span className="rounded-md bg-gray-100 px-2.5 py-1.5">
											{report.stage_assessments?.length ?? 0} AI stage
											assessment(s)
										</span>
									</div>

									{report.stage_assessments?.length > 0 ? (
										<div className="mt-4">
											<p className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
												AI-identified stages
											</p>

											<div className="space-y-2">
												{report.stage_assessments.map((assessment) => (
													<div
														key={assessment.id}
														className="flex flex-col gap-2 rounded-lg border border-gray-100 bg-gray-50 p-3 sm:flex-row sm:items-center sm:justify-between">
														<div>
															<p className="text-sm font-medium text-gray-900">
																{assessment.predicted_stage.sequence}.{" "}
																{assessment.predicted_stage.name}
															</p>

															{assessment.status === "corrected" &&
																assessment.confirmed_stage && (
																	<p className="mt-1 text-xs text-blue-700">
																		PM corrected to:{" "}
																		{assessment.confirmed_stage.name}
																	</p>
																)}
														</div>

														<div className="flex flex-wrap items-center gap-2">
															{assessment.confidence_score !== null && (
																<span className="text-xs text-gray-500">
																	{Math.round(
																		assessment.confidence_score * 100,
																	)}
																	% confidence
																</span>
															)}

															<span
																className={`w-fit rounded-full px-2.5 py-1 text-xs font-medium ${
																	assessment.status === "confirmed"
																		? "bg-green-100 text-green-700"
																		: assessment.status === "corrected"
																			? "bg-blue-100 text-blue-700"
																			: assessment.status === "rejected"
																				? "bg-red-100 text-red-700"
																				: "bg-amber-100 text-amber-700"
																}`}>
																{assessment.status}
															</span>
														</div>
													</div>
												))}
											</div>
										</div>
									) : (
										<p className="mt-3 text-xs text-gray-500">
											AI stage assessment has not been generated yet.
										</p>
									)}

									<div className="mt-4 border-t border-gray-100 pt-3">
										<Link
											href={`/reports/${report.id}`}
											className="inline-flex min-h-10 items-center text-sm font-semibold text-blue-600 transition hover:text-blue-800">
											Open report <span className="ml-2">→</span>
										</Link>
									</div>
								</article>
							))}
						</div>
					)}
				</section>
			</div>
		</main>
	);
}
