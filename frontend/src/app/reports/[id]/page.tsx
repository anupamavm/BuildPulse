// reports/[id]/page.tsx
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

const reportStatusStyles: Record<Report["status"], string> = {
	draft: "bg-slate-100 text-slate-700",
	generated: "bg-blue-100 text-blue-800",
	approved: "bg-emerald-100 text-emerald-800",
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
			<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-4 sm:w-[calc(100%-3rem)]">
				{error ? <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p> : <p className="text-sm text-slate-600">Loading...</p>}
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
		<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-5 sm:w-[calc(100%-3rem)]">
			<Link
				className="inline-flex items-center text-sm font-semibold text-blue-700 hover:text-blue-900"
				href={`/projects/${report.project_id}/reports`}>
				← Reports
			</Link>

			<div className="text-xs font-bold tracking-[0.12em] text-slate-500">DAILY REPORT</div>
			<h1 className="text-3xl font-bold tracking-tight text-slate-900">{report.report_date}</h1>
			<p className="text-sm text-slate-600">
				{report.author_name}
				{report.weather ? ` · ${report.weather}` : ""} ·{" "}
				<span className={`rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${reportStatusStyles[report.status]}`}>
					{report.status}
				</span>
			</p>

			<ol className="grid gap-2 sm:grid-cols-3">
				{steps.map((label, index) => (
					<li
						key={label}
						className={`rounded-lg border ${
							index === active
								? "border-blue-200 bg-blue-50 text-blue-800"
								: stepDone[index]
									? "border-emerald-200 bg-emerald-50 text-emerald-800"
									: "border-slate-200 bg-white text-slate-500"
						}`}>
						<button
							type="button"
							className="w-full rounded-lg px-3 py-3 text-left text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
							disabled={!stepEnabled[index]}
							onClick={() => setView(index)}>
							{stepDone[index] && index !== active ? "✓ " : `${index + 1}. `}
							{label}
						</button>
					</li>
				))}
			</ol>

			{error && <p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
			{success && <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}

			{active === 0 && (
				<>
					<section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
						<h2 className="text-lg font-semibold text-slate-900">Site notes</h2>

						<div className="space-y-3">
							<label className="block text-sm font-medium text-slate-700">
								<textarea
									className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
									rows={5}
									disabled={locked}
									value={notes}
									onChange={(e) => setNotes(e.target.value)}
									placeholder="Work done, crews, equipment, delays, safety..."
								/>
							</label>

							{!locked && (
								<div className="flex flex-wrap items-center justify-end gap-3">
									{notesChanged && (
										<span
											className="text-sm text-slate-500"
											style={{ marginRight: 12, alignSelf: "center" }}>
											Unsaved changes
										</span>
									)}
									<button
										type="button"
										className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
										disabled={!!busy || !notesChanged}
										onClick={saveNotes}>
										{busy === "notes" ? "Saving..." : "Save notes"}
									</button>
								</div>
							)}
						</div>
					</section>

					<section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
						<h2 className="text-lg font-semibold text-slate-900">Photos, video and audio ({report.media.length})</h2>

						{!locked && (
							<MediaCapture
								disabled={!!busy}
								onCapture={uploadFiles}
							/>
						)}

						{!locked && (
							<label
								className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-5 py-8 text-center transition ${
									dragging
										? "border-blue-500 bg-blue-50"
										: "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50"
								}`}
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
								<strong className="text-sm font-semibold text-slate-900">
									{busy === "upload"
										? "Uploading..."
										: "Drop files here or click to browse"}
								</strong>
								<small className="text-xs text-slate-500">
									Photos, video or audio voice notes (max 100 MB each)
								</small>
								<input
									type="file"
									multiple
									accept="image/jpeg,image/png,image/webp,image/gif,video/*,audio/*"
									disabled={!!busy}
									className="sr-only"
									onChange={upload}
								/>
							</label>
						)}

						{report.media.length === 0 && locked && (
							<p className="text-sm text-slate-500">No media was attached.</p>
						)}

						<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
							{report.media.map((m) => (
								<article
									className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
									key={m.id}>
									{m.kind === "photo" && (
										// eslint-disable-next-line @next/next/no-img-element
										<img
											src={mediaUrl(m)}
											alt={m.filename}
											className="mb-3 aspect-video w-full rounded-lg bg-slate-100 object-cover"
										/>
									)}
									{m.kind === "video" && (
										<video
											src={mediaUrl(m)}
											controls
											className="mb-3 aspect-video w-full rounded-lg bg-black"
										/>
									)}
									{m.kind === "audio" && (
										<audio
											src={mediaUrl(m)}
											controls
											className="mb-3 w-full"
										/>
									)}

									<p
										className="truncate text-sm font-semibold text-slate-900"
										title={m.filename}>
										{m.filename}
									</p>
									<p className="mt-1 text-xs text-slate-500">
										{m.kind} · {(m.size_bytes / 1024).toFixed(0)} KB
									</p>

									{m.kind === "video" && (
										<>
											<p className="mt-2 text-xs text-slate-500">
												{(m.processing_status === "pending" ||
													m.processing_status === "processing") &&
													"Analysing video (frames + audio)..."}
												{m.processing_status === "done" &&
													`Analysed · ${m.analysis?.observations.length ?? 0} observations`}
												{m.processing_status === "failed" &&
													`Failed: ${m.processing_error ?? "unknown error"}`}
											</p>
											{m.processing_status === "done" && m.analysis && (
												<details className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
													<summary className="cursor-pointer font-semibold">Timeline</summary>
													<ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
														{m.analysis.observations.map((o) => (
															<li key={o.timestamp_sec}>
																<strong>{clock(o.timestamp_sec)}</strong>{" "}
																{o.observation}
															</li>
														))}
													</ul>
													{m.analysis.transcript && (
														<p className="mt-2 text-xs text-slate-500">
															Speech: {m.analysis.transcript}
														</p>
													)}
												</details>
											)}
											{!locked && m.processing_status === "failed" && (
												<button
													type="button"
													className="mt-3 min-h-9 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
													disabled={!!busy}
													onClick={() => retryVideo(m)}>
													Retry analysis
												</button>
											)}
										</>
									)}

									{!locked && (
										<div className="mt-3 flex justify-end border-t border-slate-100 pt-3">
											<button
												type="button"
												className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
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

					<div className="flex justify-between gap-3">
						<span />
						<button
							type="button"
							className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={!stepEnabled[1]}
							onClick={() => setView(1)}>
							Next: Generate →
						</button>
					</div>
				</>
			)}

			{active === 1 && (
				<>
					<section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
						<h2 className="text-lg font-semibold text-slate-900">Structured report</h2>

						{!locked && (
							<div className="flex flex-wrap gap-3">
								<button
									type="button"
									className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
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
							<div className="grid gap-4 sm:grid-cols-2">
								<label className="block space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
									Summary
									<textarea
										className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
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
										className="block space-y-1.5 text-sm font-medium text-slate-700"
										key={key}>
										{label} (one per line)
										<textarea
											className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50"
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
									<label className="block space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
										Voice transcript
										<textarea
											className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700 outline-none"
											rows={4}
											readOnly
											value={report.transcript}
										/>
									</label>
								)}
							</div>
						)}

						{!report.content && !locked && (
							<p className="text-sm text-slate-600">Add notes or media, then generate the report with AI.</p>
						)}
					</section>

					<div className="flex justify-between gap-3">
						<button
							type="button"
							className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
							onClick={() => setView(0)}>
							← Back to media
						</button>
						<button
							type="button"
							className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
							disabled={!stepEnabled[2]}
							onClick={() => setView(2)}>
							Next: Review →
						</button>
					</div>
				</>
			)}

			{active === 2 && report.content && (
				<>
					<section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
						<h2 className="text-lg font-semibold text-slate-900">Review</h2>

						{locked ? (
							<p className="text-sm text-slate-700">
								Approved by {report.approved_by} on{" "}
								{report.approved_at
									? new Date(report.approved_at).toLocaleString()
									: ""}
								.
							</p>
						) : (
							<div className="grid gap-4 sm:grid-cols-2">
								<label className="block space-y-1.5 text-sm font-medium text-slate-700">
									Approver name *
									<input
										className="min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
										value={approver}
										minLength={2}
										onChange={(e) => setApprover(e.target.value)}
									/>
								</label>

								<div className="flex flex-wrap gap-3 sm:col-span-2">
									<button
										type="button"
										className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
										disabled={!!busy}
										onClick={saveContent}>
										{busy === "save" ? "Saving..." : "Save edits"}
									</button>

									<button
										type="button"
										className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50"
										disabled={!!busy || approver.trim().length < 2}
										onClick={approve}>
										{busy === "approve" ? "Approving..." : "Approve report"}
									</button>
								</div>
							</div>
						)}

						<div className="flex justify-end border-t border-slate-100 pt-3">
							<a
								className="inline-flex min-h-10 items-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
								href={`${base}/pdf`}>
								Download PDF
							</a>
						</div>
					</section>
					<div className="flex justify-between gap-3">
						<button
							type="button"
							className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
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
