"use client";

import { ChangeEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import MediaCapture from "./MediaCapture";

const API = process.env.NEXT_PUBLIC_API_URL ?? "";

const LIST_FIELDS = [
	["work_completed", "Work completed"],
	["workforce", "Workforce"],
	["equipment", "Equipment"],
	["materials", "Materials"],
	["delays_and_issues", "Delays and issues"],
	["safety_observations", "Safety observations"],
	["next_steps", "Next steps"],
] as const;

type ListKey = (typeof LIST_FIELDS)[number][0];

type Content = { summary: string } & Record<ListKey, string[]>;

type Media = {
	id: number;
	kind: "photo" | "video" | "audio";
	filename: string;
	size_bytes: number;
	processing_status: "none" | "pending" | "processing" | "done" | "failed";
	processing_error: string | null;
	analysis: {
		duration_sec: number;
		transcript: string;
		observations: { timestamp_sec: number; observation: string }[];
	} | null;
};

const clock = (s: number) =>
	`${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

type Report = {
	id: number;
	project_id: number;
	report_date: string;
	author_name: string;
	weather: string | null;
	notes: string | null;
	status: "draft" | "generated" | "approved";
	content: Content | null;
	transcript: string | null;
	approved_by: string | null;
	approved_at: string | null;
	media: Media[];
};

type Draft = { summary: string } & Record<ListKey, string>;

const toDraft = (content: Content | null): Draft => {
	const draft = { summary: content?.summary ?? "" } as Draft;

	for (const [key] of LIST_FIELDS) {
		draft[key] = (content?.[key] ?? []).join("\n");
	}

	return draft;
};

const toContent = (draft: Draft): Content => {
	const content = { summary: draft.summary.trim() } as Content;

	for (const [key] of LIST_FIELDS) {
		content[key] = draft[key]
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean);
	}

	return content;
};

export default function ReportPage() {
	const { id } = useParams<{ id: string }>();
	const base = `${API}/api/v1/reports/${id}`;

	const [report, setReport] = useState<Report | null>(null);
	const [notes, setNotes] = useState("");
	const [draft, setDraft] = useState<Draft>(toDraft(null));
	const [approver, setApprover] = useState("");
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");
	const [dragging, setDragging] = useState(false);
	const [view, setView] = useState<number | null>(null);

	useEffect(() => {
		if (!success) {
			return;
		}

		const timer = window.setTimeout(() => setSuccess(""), 4000);
		return () => window.clearTimeout(timer);
	}, [success]);
	const apply = useCallback((data: Report) => {
		setReport(data);
		setNotes(data.notes ?? "");
		setDraft(toDraft(data.content));
	}, []);

	const request = useCallback(
		async (path: string, init?: RequestInit) => {
			const response = await fetch(`${base}${path}`, init);

			if (response.status === 204) {
				return null;
			}

			const responseText = await response.text();

			let result: any = null;

			if (responseText) {
				try {
					result = JSON.parse(responseText);
				} catch {
					if (!response.ok) {
						throw new Error(
							`Server error (${response.status}): ${responseText.slice(0, 300)}`,
						);
					}

					throw new Error(
						`Invalid server response (${response.status}). Expected JSON.`,
					);
				}
			}

			if (!response.ok) {
				throw new Error(
					typeof result?.detail === "string"
						? result.detail
						: typeof result?.message === "string"
							? result.message
							: `Request failed (${response.status}).`,
				);
			}

			return result;
		},
		[base],
	);

	useEffect(() => {
		request("", { cache: "no-store" })
			.then(apply)
			.catch((err: Error) => setError(err.message));
	}, [request, apply]);

	const analysing = report?.media.some(
		(m) =>
			m.kind === "video" &&
			(m.processing_status === "pending" ||
				m.processing_status === "processing"),
	);

	useEffect(() => {
		if (!analysing) {
			return;
		}

		const timer = window.setInterval(() => {
			request("", { cache: "no-store" })
				.then((data: Report) =>
					setReport((prev) => (prev ? { ...prev, media: data.media } : prev)),
				)
				.catch(() => undefined);
		}, 3000);

		return () => window.clearInterval(timer);
	}, [analysing, request]);

	const retryVideo = (media: Media) =>
		run("media", async () => {
			await request(`/media/${media.id}/process`, { method: "POST" });
			apply(await request("", { cache: "no-store" }));
		});

	async function run(label: string, action: () => Promise<void>) {
		setBusy(label);
		setError("");
		setSuccess("");

		try {
			await action();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong.");
		} finally {
			setBusy("");
		}
	}

	const json = (body: unknown): RequestInit => ({
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	const saveNotes = () =>
		run("notes", async () => {
			apply(await request("", json({ notes: notes || null })));
			setSuccess("Notes saved.");
		});

	const uploadFiles = (files: File[]) => {
		if (files.length === 0) {
			return;
		}

		void run("upload", async () => {
			for (const file of files) {
				const form = new FormData();
				form.append("file", file);
				await request("/media", { method: "POST", body: form });
			}

			apply(await request("", { cache: "no-store" }));
			setSuccess(`${files.length} file(s) uploaded.`);
		});
	};

	const upload = (event: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(event.target.files ?? []);
		event.target.value = "";
		uploadFiles(files);
	};

	const removeMedia = (media: Media) => {
		if (!window.confirm(`Delete ${media.filename}?`)) {
			return;
		}

		void run("media", async () => {
			await request(`/media/${media.id}`, { method: "DELETE" });
			apply(await request("", { cache: "no-store" }));
		});
	};

	const generate = () =>
		run("generate", async () => {
			if (notes !== (report?.notes ?? "")) {
				await request("", json({ notes: notes || null }));
			}

			await request("/generate", { method: "POST" });

			// Fetch the latest persisted report.
			const updatedReport: Report = await request("", {
				cache: "no-store",
			});

			apply(updatedReport);
			setView(1);
			setSuccess("Report generated. Review and edit before approving.");
		});

	const saveContent = () =>
		run("save", async () => {
			apply(await request("", json({ content: toContent(draft) })));
			setSuccess("Report saved.");
		});

	const approve = () =>
		run("approve", async () => {
			if (report?.status !== "approved") {
				await request("", json({ content: toContent(draft) }));
			}

			apply(
				await request("/approve", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ approved_by: approver }),
				}),
			);
			setSuccess("Report approved.");
			setView(2);
		});

	if (!report) {
		return (
			<main className="page projects-page">
				{error ? <p className="message error">{error}</p> : <p>Loading...</p>}
			</main>
		);
	}

	const locked = report.status === "approved";
	const mediaUrl = (m: Media) => `${base}/media/${m.id}/file`;

	const hasInput = Boolean(report.notes?.trim()) || report.media.length > 0;
	const autoStep = report.content ? 1 : 0;
	const active = view ?? autoStep;
	const steps = ["Notes & media", "Generate & edit", "Review & approve"];
	const stepDone = [hasInput, Boolean(report.content), locked];
	const stepEnabled = [
		true,
		hasInput || Boolean(report.content),
		Boolean(report.content),
	];
	const notesChanged = notes !== (report.notes ?? "");

	return (
		<main className="page projects-page">
			<Link
				className="back-link"
				href={`/projects/${report.project_id}/reports`}>
				← Reports
			</Link>

			<div className="eyebrow">DAILY REPORT</div>
			<h1>{report.report_date}</h1>
			<p className="intro">
				{report.author_name}
				{report.weather ? ` · ${report.weather}` : ""} ·{" "}
				<span className={`project-status ${report.status}`}>
					{report.status}
				</span>
			</p>

			<ol className="stepper">
				{steps.map((label, index) => (
					<li
						key={label}
						className={
							index === active
								? "current"
								: stepDone[index]
									? "done"
									: undefined
						}>
						<button
							type="button"
							disabled={!stepEnabled[index]}
							onClick={() => setView(index)}>
							{stepDone[index] && index !== active ? "✓ " : `${index + 1}. `}
							{label}
						</button>
					</li>
				))}
			</ol>

			{error && <p className="message error">{error}</p>}
			{success && <p className="message success">{success}</p>}

			{active === 0 && (
				<>
					<section className="panel">
						<h2>Site notes</h2>

						<div className="project-form">
							<label className="full-width">
								<textarea
									rows={5}
									disabled={locked}
									value={notes}
									onChange={(e) => setNotes(e.target.value)}
									placeholder="Work done, crews, equipment, delays, safety..."
								/>
							</label>

							{!locked && (
								<div className="form-actions full-width">
									{notesChanged && (
										<span
											className="hint"
											style={{ marginRight: 12, alignSelf: "center" }}>
											Unsaved changes
										</span>
									)}
									<button
										type="button"
										className="secondary-button"
										disabled={!!busy || !notesChanged}
										onClick={saveNotes}>
										{busy === "notes" ? "Saving..." : "Save notes"}
									</button>
								</div>
							)}
						</div>
					</section>

					<section className="panel">
						<h2>Photos, video and audio ({report.media.length})</h2>

						{!locked && (
							<MediaCapture
								disabled={!!busy}
								onCapture={uploadFiles}
							/>
						)}

						{!locked && (
							<label
								className={`dropzone${dragging ? " dragging" : ""}`}
								onDragOver={(e) => {
									e.preventDefault();
									setDragging(true);
								}}
								onDragLeave={() => setDragging(false)}
								onDrop={(e) => {
									e.preventDefault();
									setDragging(false);
									uploadFiles(Array.from(e.dataTransfer.files));
								}}>
								<strong>
									{busy === "upload"
										? "Uploading..."
										: "Drop files here or click to browse"}
								</strong>
								<small>
									Photos, video or audio voice notes (max 100 MB each)
								</small>
								<input
									type="file"
									multiple
									accept="image/jpeg,image/png,image/webp,image/gif,video/*,audio/*"
									disabled={!!busy}
									onChange={upload}
								/>
							</label>
						)}

						{report.media.length === 0 && locked && (
							<p className="hint">No media was attached.</p>
						)}

						<div className="media-grid">
							{report.media.map((m) => (
								<article
									className="project-card"
									key={m.id}>
									{m.kind === "photo" && (
										// eslint-disable-next-line @next/next/no-img-element
										<img
											src={mediaUrl(m)}
											alt={m.filename}
										/>
									)}
									{m.kind === "video" && (
										<video
											src={mediaUrl(m)}
											controls
										/>
									)}
									{m.kind === "audio" && (
										<audio
											src={mediaUrl(m)}
											controls
										/>
									)}

									<p
										className="media-name"
										title={m.filename}>
										{m.filename}
									</p>
									<p className="hint">
										{m.kind} · {(m.size_bytes / 1024).toFixed(0)} KB
									</p>

									{m.kind === "video" && (
										<>
											<p className="hint">
												{(m.processing_status === "pending" ||
													m.processing_status === "processing") &&
													"Analysing video (frames + audio)..."}
												{m.processing_status === "done" &&
													`Analysed · ${m.analysis?.observations.length ?? 0} observations`}
												{m.processing_status === "failed" &&
													`Failed: ${m.processing_error ?? "unknown error"}`}
											</p>
											{m.processing_status === "done" && m.analysis && (
												<details>
													<summary>Timeline</summary>
													<ul>
														{m.analysis.observations.map((o) => (
															<li key={o.timestamp_sec}>
																<strong>{clock(o.timestamp_sec)}</strong>{" "}
																{o.observation}
															</li>
														))}
													</ul>
													{m.analysis.transcript && (
														<p className="hint">
															Speech: {m.analysis.transcript}
														</p>
													)}
												</details>
											)}
											{!locked && m.processing_status === "failed" && (
												<button
													type="button"
													className="secondary-button"
													disabled={!!busy}
													onClick={() => retryVideo(m)}>
													Retry analysis
												</button>
											)}
										</>
									)}

									{!locked && (
										<div className="card-actions">
											<button
												type="button"
												className="secondary-button"
												disabled={!!busy}
												onClick={() => removeMedia(m)}>
												Delete
											</button>
										</div>
									)}
								</article>
							))}
						</div>
					</section>

					<div className="step-nav">
						<span />
						<button
							type="button"
							disabled={!stepEnabled[1]}
							onClick={() => setView(1)}>
							Next: Generate →
						</button>
					</div>
				</>
			)}

			{active === 1 && (
				<>
					<section className="panel">
						<h2>Structured report</h2>

						{!locked && (
							<div className="form-actions">
								<button
									type="button"
									disabled={!!busy}
									onClick={generate}>
									{busy === "generate"
										? "Generating..."
										: report.content
											? "Regenerate with AI"
											: "Generate with AI"}
								</button>
							</div>
						)}

						{(report.content || locked) && (
							<div className="project-form">
								<label className="full-width">
									Summary
									<textarea
										rows={3}
										disabled={locked}
										value={draft.summary}
										onChange={(e) =>
											setDraft({ ...draft, summary: e.target.value })
										}
									/>
								</label>

								{LIST_FIELDS.map(([key, label]) => (
									<label
										className="full-width"
										key={key}>
										{label} (one per line)
										<textarea
											rows={3}
											disabled={locked}
											value={draft[key]}
											onChange={(e) =>
												setDraft({ ...draft, [key]: e.target.value })
											}
										/>
									</label>
								))}

								{report.transcript && (
									<label className="full-width">
										Voice transcript
										<textarea
											rows={4}
											readOnly
											value={report.transcript}
										/>
									</label>
								)}
							</div>
						)}

						{!report.content && !locked && (
							<p>Add notes or media, then generate the report with AI.</p>
						)}
					</section>

					<div className="step-nav">
						<button
							type="button"
							className="secondary-button"
							onClick={() => setView(0)}>
							← Back to media
						</button>
						<button
							type="button"
							disabled={!stepEnabled[2]}
							onClick={() => setView(2)}>
							Next: Review →
						</button>
					</div>
				</>
			)}

			{active === 2 && report.content && (
				<>
					<section className="panel">
						<h2>Review</h2>

						{locked ? (
							<p>
								Approved by {report.approved_by} on{" "}
								{report.approved_at
									? new Date(report.approved_at).toLocaleString()
									: ""}
								.
							</p>
						) : (
							<div className="project-form">
								<label>
									Approver name *
									<input
										value={approver}
										minLength={2}
										onChange={(e) => setApprover(e.target.value)}
									/>
								</label>

								<div className="form-actions full-width">
									<button
										type="button"
										className="secondary-button"
										disabled={!!busy}
										onClick={saveContent}>
										{busy === "save" ? "Saving..." : "Save edits"}
									</button>

									<button
										type="button"
										disabled={!!busy || approver.trim().length < 2}
										onClick={approve}>
										{busy === "approve" ? "Approving..." : "Approve report"}
									</button>
								</div>
							</div>
						)}

						<div className="card-actions">
							<a
								className="primary-link"
								href={`${base}/pdf`}>
								Download PDF
							</a>
						</div>
					</section>
					<div className="step-nav">
						<button
							type="button"
							className="secondary-button"
							onClick={() => setView(1)}>
							← Back to edit
						</button>
						<span />
					</div>
				</>
			)}
		</main>
	);
}
