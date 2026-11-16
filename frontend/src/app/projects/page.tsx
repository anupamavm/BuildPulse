"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";

const API = process.env.NEXT_PUBLIC_API_URL ?? "";

type Project = {
	id: number;
	name: string;
	code: string;
	client_name: string;
	location: string;
	project_type: string;
	start_date: string;
	expected_completion_date: string | null;
	status: string;
	description: string | null;
};

const initialForm = {
	name: "",
	code: "",
	client_name: "",
	location: "",
	project_type: "commercial",
	start_date: "",
	expected_completion_date: "",
	description: "",
};

export default function ProjectsPage() {
	const [projects, setProjects] = useState<Project[]>([]);
	const [form, setForm] = useState(initialForm);
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");
	const [showForm, setShowForm] = useState(false);

	useEffect(() => {
		if (!success) {
			return;
		}

		const timer = window.setTimeout(() => setSuccess(""), 4000);
		return () => window.clearTimeout(timer);
	}, [success]);
	const loadProjects = useCallback(async () => {
		setLoading(true);
		setError("");

		try {
			const response = await fetch(`${API}/api/v1/projects`, {
				cache: "no-store",
			});

			if (!response.ok) {
				throw new Error("Could not load projects.");
			}

			setProjects(await response.json());
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadProjects();
	}, [loadProjects]);

	function updateField(field: keyof typeof initialForm, value: string) {
		setForm((current) => ({
			...current,
			[field]: value,
		}));
	}

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();

		setSaving(true);
		setError("");
		setSuccess("");

		try {
			const payload = {
				...form,
				expected_completion_date: form.expected_completion_date || null,
				description: form.description || null,
			};

			const response = await fetch(`${API}/api/v1/projects`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify(payload),
			});

			const result = await response.json();

			if (!response.ok) {
				throw new Error(
					typeof result.detail === "string"
						? result.detail
						: "Please check the project details.",
				);
			}

			setForm(initialForm);
			setShowForm(false);
			setSuccess(`Project "${result.name}" created successfully.`);

			await loadProjects();
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "Could not create project.",
			);
		} finally {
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
				href="/">
				← Dashboard
			</Link>

			<div className="eyebrow">PROJECT MANAGEMENT</div>

			<h1>Projects</h1>

			<p className="intro">Create and manage construction projects.</p>

			{success && <p className="message success">{success}</p>}
			{!showForm && error && <p className="message error">{error}</p>}

			<div
				className="section-header"
				style={{ marginTop: 26 }}>
				<h2>{showForm ? "Create a project" : "Your projects"}</h2>

				<button
					type="button"
					className={showForm ? "secondary-button" : undefined}
					onClick={() => {
						setShowForm((open) => !open);
						setError("");
					}}>
					{showForm ? "Cancel" : "+ New project"}
				</button>
			</div>

			{showForm && (
			<section className="panel">

				<form
					onSubmit={handleSubmit}
					className="project-form">
					<label>
						Project name *
						<input
							required
							minLength={2}
							value={form.name}
							onChange={(e) => updateField("name", e.target.value)}
							placeholder="Commercial Building A"
						/>
					</label>

					<label>
						Project code *
						<input
							required
							minLength={2}
							pattern="[A-Za-z0-9_-]+"
							value={form.code}
							onChange={(e) => updateField("code", e.target.value)}
							placeholder="PRJ-001"
						/>
					</label>

					<label>
						Client name *
						<input
							required
							value={form.client_name}
							onChange={(e) => updateField("client_name", e.target.value)}
							placeholder="ABC Construction"
						/>
					</label>

					<label>
						Project location *
						<input
							required
							value={form.location}
							onChange={(e) => updateField("location", e.target.value)}
							placeholder="Little Rock, Arkansas"
						/>
					</label>

					<label>
						Project type *
						<select
							value={form.project_type}
							onChange={(e) => updateField("project_type", e.target.value)}>
							<option value="commercial">Commercial</option>
							<option value="residential">Residential</option>
							<option value="industrial">Industrial</option>
							<option value="infrastructure">Infrastructure</option>
							<option value="other">Other</option>
						</select>
					</label>

					<label>
						Start date *
						<input
							required
							type="date"
							value={form.start_date}
							onChange={(e) => updateField("start_date", e.target.value)}
						/>
					</label>

					<label>
						Expected completion
						<input
							type="date"
							min={form.start_date || undefined}
							value={form.expected_completion_date}
							onChange={(e) =>
								updateField("expected_completion_date", e.target.value)
							}
						/>
					</label>

					<label className="full-width">
						Description
						<textarea
							rows={3}
							value={form.description}
							onChange={(e) => updateField("description", e.target.value)}
							placeholder="Optional project description..."
						/>
					</label>

					<div className="form-actions full-width">
						<button
							type="submit"
							disabled={saving}>
							{saving ? "Creating..." : "Create project"}
						</button>
					</div>
				</form>

				{error && <p className="message error">{error}</p>}
			</section>
			)}

			<section className="projects-section">
				<h2>All active projects ({projects.length})</h2>

				{loading ? (
					<div className="project-list">
						<div className="skeleton" />
						<div className="skeleton" />
					</div>
				) : projects.length === 0 ? (
					<div className="empty-state">
						<h3>No projects yet</h3>
						<p>Create your first construction project.</p>
						<button
							type="button"
							onClick={() => setShowForm(true)}>
							+ New project
						</button>
					</div>
				) : (
					<div className="project-list">
						{projects.map((project) => (
							<article
								className="project-card"
								key={project.id}>
								<div className="project-card-top">
									<div>
										<span className="project-code">{project.code}</span>

										<h3>{project.name}</h3>

										<p>
											{project.client_name} · {project.location}
										</p>
									</div>

									<span className={`project-status ${project.status}`}>
										{project.status.replace("_", " ")}
									</span>
								</div>

								<div className="project-meta">
									<span>{project.project_type}</span>
									<span>Started {project.start_date}</span>
									<span>
										{project.expected_completion_date
											? `Due ${project.expected_completion_date}`
											: "No completion date"}
									</span>
								</div>

								<div className="card-actions">
									<Link
										className="primary-link"
										href={`/projects/${project.id}/reports`}>
										Daily reports
									</Link>
									<button
										className="secondary-button"
										type="button"
										onClick={() => archiveProject(project)}>
										Archive
									</button>
								</div>
							</article>
						))}
					</div>
				)}
			</section>
		</main>
	);
}
