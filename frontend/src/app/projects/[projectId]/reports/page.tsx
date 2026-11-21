"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

const API = process.env.NEXT_PUBLIC_API_URL ?? "";

type Project = { id: number; name: string; code: string; location: string };

type Report = {
	id: number;
	report_date: string;
	author_name: string;
	weather: string | null;
	status: string;
	media: { id: number }[];
};

const today = () => new Date().toISOString().slice(0, 10);

export default function ProjectReportsPage() {
	const { projectId } = useParams<{ projectId: string }>();
	const router = useRouter();

	const [project, setProject] = useState<Project | null>(null);
	const [reports, setReports] = useState<Report[]>([]);
	const [form, setForm] = useState({
		report_date: today(),
		author_name: "",
		weather: "",
		notes: "",
	});
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [showForm, setShowForm] = useState(false);
	const load = useCallback(async () => {
		setLoading(true);
		setError("");

		try {
			const [p, r] = await Promise.all([
				fetch(`${API}/api/v1/projects/${projectId}`, { cache: "no-store" }),
				fetch(`${API}/api/v1/projects/${projectId}/reports`, {
					cache: "no-store",
				}),
			]);

			if (!p.ok || !r.ok) {
				throw new Error("Could not load project reports.");
			}

			setProject(await p.json());
			setReports(await r.json());
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong.");
		} finally {
			setLoading(false);
		}
	}, [projectId]);

	useEffect(() => {
		void load();
	}, [load]);

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setSaving(true);
		setError("");

		try {
			const response = await fetch(
				`${API}/api/v1/projects/${projectId}/reports`,
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						...form,
						weather: form.weather || null,
						notes: form.notes || null,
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
	async function archiveProject(project: Project) {
		if (!window.confirm(`Archive "${project.name}"?`)) {
			return;
		}

		try {
			const response = await fetch(
				`${API}/api/v1/projects/${project.id}/archive`,
				{ method: "POST" },
			);

			if (!response.ok) {
				throw new Error("Could not archive project.");
			}

			setSuccess(`Project "${project.name}" archived.`);
			await loadProjects();
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not archive project.",
			);
		}
	}
	return (
		<main className="page projects-page">
			<Link
				className="back-link"
				href="/projects">
				← Projects
			</Link>

			<div className="eyebrow">DAILY REPORTING</div>
			<h1>{project ? project.name : "Project"}</h1>
			<p className="intro">
				{project ? `${project.code} · ${project.location}` : ""}
			</p>

			<div
				className="section-header"
				style={{ marginTop: 26 }}>
				<h2>{showForm ? "New daily report" : `Reports (${reports.length})`}</h2>

				<button
					type="button"
					className={showForm ? "secondary-button" : undefined}
					onClick={() => {
						setShowForm((open) => !open);
						setError("");
					}}>
					{showForm ? "Cancel" : "+ New report"}
				</button>
			</div>

			{!showForm && error && <p className="message error">{error}</p>}

			{showForm && (
				<section className="panel">
					<form
						onSubmit={handleSubmit}
						className="project-form">
						<label>
							Report date *
							<input
								required
								type="date"
								value={form.report_date}
								onChange={(e) =>
									setForm({ ...form, report_date: e.target.value })
								}
							/>
						</label>

						<label>
							Supervisor name *
							<input
								required
								minLength={2}
								value={form.author_name}
								onChange={(e) =>
									setForm({ ...form, author_name: e.target.value })
								}
							/>
						</label>

						<label className="full-width">
							Weather
							<input
								value={form.weather}
								onChange={(e) => setForm({ ...form, weather: e.target.value })}
								placeholder="Sunny, 24°C"
							/>
						</label>

						<label className="full-width">
							Site notes
							<textarea
								rows={4}
								value={form.notes}
								onChange={(e) => setForm({ ...form, notes: e.target.value })}
								placeholder="What happened on site today?"
							/>
						</label>

						<div className="form-actions full-width">
							<button
								type="submit"
								disabled={saving}>
								{saving ? "Creating..." : "Create report"}
							</button>
						</div>
					</form>

					{error && <p className="message error">{error}</p>}
				</section>
			)}

			<section className="projects-section">
				{loading ? (
					<div className="project-list">
						<div className="skeleton" />
						<div className="skeleton" />
					</div>
				) : reports.length === 0 ? (
					<div className="empty-state">
						<h3>No reports yet</h3>
						<p>Create the first daily report for this project.</p>
						<button
							type="button"
							onClick={() => setShowForm(true)}>
							+ New report
						</button>
					</div>
				) : (
					<div className="project-list">
						{reports.map((report) => (
							<article
								className="project-card"
								key={report.id}>
								<div className="project-card-top">
									<div>
										<h3>{report.report_date}</h3>
										<p>
											{report.author_name}
											{report.weather ? ` · ${report.weather}` : ""}
										</p>
									</div>
									<span className={`project-status ${report.status}`}>
										{report.status}
									</span>
								</div>

								<div className="project-meta">
									<span>{report.media.length} media file(s)</span>
								</div>

								<div className="card-actions">
									<Link
										className="primary-link"
										href={`/reports/${report.id}`}>
										Open report
									</Link>
								</div>
							</article>
						))}
					</div>
				)}
			</section>
			<button
				className="secondary-button"
				type="button"
				onClick={() => archiveProject(project)}>
				Archive Project
			</button>
		</main>
	);
}
