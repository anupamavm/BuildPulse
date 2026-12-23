"use client";

import { ChangeEvent, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import MediaCapture from "./MediaCapture";
import AiTextField from "../../components/AiTextField";
import { useRole } from "../../components/useRole";
import { apiFetch } from "../../components/api";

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

type StageSummary = {
	id: number;
	name: string;
	sequence: number;
	status: string;
};

type StageAssessment = {
	id: number;
	report_id: number;
	predicted_stage_id: number;
	confirmed_stage_id: number | null;
	predicted_stage: StageSummary;
	confirmed_stage: StageSummary | null;
	confidence_score: number | null;
	observations: string[];
	progress_observations: string[];
	evidence_media_ids: number[];
	criteria_met?: string[];
	activities_seen?: string[];
	suggested_status?: string | null;
	status: "pending" | "confirmed" | "corrected" | "rejected";
	review_notes: string | null;
	reviewed_by: string | null;
	reviewed_at: string | null;
	created_at: string;
};

type Report = {
	id: number;
	project_id: number;
	report_date: string;
	author_name: string;
	weather: string | null;
	notes: string | null;
	status: "draft" | "generated" | "returned" | "submitted" | "approved";
	content: Content | null;
	transcript: string | null;
	submitted_by: string | null;
	submitted_at: string | null;
	review_comment: string | null;
	approved_by: string | null;
	approved_at: string | null;
	media: Media[];
	stage_assessments: StageAssessment[];
	project_stages?: StageSummary[];
};

type Draft = { summary: string } & Record<ListKey, string>;

const clock = (s: number) =>
	`${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

const reportStatusStyles: Record<Report["status"], string> = {
	draft: "bg-slate-100 text-slate-700",
	generated: "bg-blue-100 text-blue-800",
	returned: "bg-amber-100 text-amber-800",
	submitted: "bg-violet-100 text-violet-800",
	approved: "bg-emerald-100 text-emerald-800",
};

const assessmentStatusStyles: Record<StageAssessment["status"], string> = {
	pending: "bg-amber-100 text-amber-800",
	confirmed: "bg-emerald-100 text-emerald-800",
	corrected: "bg-blue-100 text-blue-800",
	rejected: "bg-red-100 text-red-800",
};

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

const STATUS_LABELS: Record<Report["status"], string> = {
	draft: "Draft",
	generated: "Draft ready",
	returned: "Returned for changes",
	submitted: "Awaiting approval",
	approved: "Approved",
};

const btnPrimary =
	"inline-flex min-h-11 items-center justify-center rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";
const btnSecondary =
	"inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
const card =
	"space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6";

const formatDateTime = (value: string | null) =>
	value ? new Date(value).toLocaleString() : "";

export default function ReportPage() {
	const { id } = useParams<{ id: string }>();
	const base = `${API}/api/v1/reports/${id}`;
	const { name, can } = useRole();

	const [report, setReport] = useState<Report | null>(null);
	const [notes, setNotes] = useState("");
	const [draft, setDraft] = useState<Draft>(toDraft(null));
	const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
	const [correctedStages, setCorrectedStages] = useState<
		Record<number, number>
	>({});
	const [changingStage, setChangingStage] = useState<number | null>(null);
	const [returnComment, setReturnComment] = useState("");
	const [showReturn, setShowReturn] = useState(false);
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const [success, setSuccess] = useState("");
	const [dragging, setDragging] = useState(false);
	const [view, setView] = useState<0 | 1 | null>(null);

	useEffect(() => {
		if (!success) return;

		const timer = window.setTimeout(() => setSuccess(""), 5000);
		return () => window.clearTimeout(timer);
	}, [success]);

	const apply = useCallback((data: Report) => {
		setReport(data);
		setNotes(data.notes ?? "");
		setDraft(toDraft(data.content));
	}, []);

	const request = useCallback(
		async (path: string, init?: RequestInit) => {
			const response = await apiFetch(`${base}${path}`, init);

			if (response.status === 204) return null;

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
						: Array.isArray(result?.detail)
							? result.detail.map((item: any) => item.msg).join(", ")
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
		if (!analysing) return;

		const timer = window.setInterval(() => {
			request("", { cache: "no-store" })
				.then((data: Report) =>
					setReport((prev) => (prev ? { ...prev, media: data.media } : prev)),
				)
				.catch(() => undefined);
		}, 3000);

		return () => window.clearInterval(timer);
	}, [analysing, request]);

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

	const json = (body: unknown, method = "PATCH"): RequestInit => ({
		method,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});

	const reload = async () => apply(await request("", { cache: "no-store" }));

	function requireName(action: string) {
		if (name.trim().length < 2) {
			throw new Error(`Enter your name to ${action}.`);
		}
		return name.trim();
	}

	// Notes save automatically when the field loses focus.
	const saveNotes = async () => {
		if (!report || notes === (report.notes ?? "")) return;

		try {
			const data: Report = await request("", json({ notes: notes || null }));
			setReport(data);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save notes.");
		}
	};

	const uploadFiles = (files: File[]) => {
		if (files.length === 0) return;

		void run("upload", async () => {
			for (const file of files) {
				const form = new FormData();
				form.append("file", file);
				await request("/media", { method: "POST", body: form });
			}

			await reload();
			setSuccess(`${files.length} file(s) uploaded.`);
		});
	};

	const upload = (event: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(event.target.files ?? []);
		event.target.value = "";
		uploadFiles(files);
	};

	const retryVideo = (media: Media) =>
		run("media", async () => {
			await request(`/media/${media.id}/process`, { method: "POST" });
			await reload();
		});

	const removeMedia = (media: Media) => {
		if (!window.confirm(`Delete ${media.filename}?`)) return;

		void run("media", async () => {
			await request(`/media/${media.id}`, { method: "DELETE" });
			await reload();
		});
	};

	const contentChanged =
		!!report?.content &&
		JSON.stringify(toContent(draft)) !== JSON.stringify(toContent(toDraft(report.content)));

	const generate = () => {
		if (
			contentChanged &&
			!window.confirm("Regenerating replaces your edits to the report. Continue?")
		) {
			return;
		}

		void run("generate", async () => {
			if (notes !== (report?.notes ?? "")) {
				await request("", json({ notes: notes || null }));
			}

			await request("/generate", { method: "POST" });
			await reload();
			setView(1);
			setSuccess("AI drafted the report. Check it, then submit it for approval.");
		});
	};

	const saveContent = () =>
		run("save", async () => {
			apply(await request("", json({ content: toContent(draft) })));
			setSuccess("Draft saved.");
		});

	const submit = () =>
		run("submit", async () => {
			const submittedBy = requireName("submit the report");

			if (contentChanged) {
				await request("", json({ content: toContent(draft) }));
			}

			apply(await request("/submit", json({ submitted_by: submittedBy }, "POST")));
			setSuccess("Report submitted. The admin will review and approve it.");
		});

	const approve = () =>
		run("approve", async () => {
			const approvedBy = requireName("approve the report");
			apply(await request("/approve", json({ approved_by: approvedBy }, "POST")));
			setSuccess("Report approved.");
		});

	const sendBack = () =>
		run("return", async () => {
			const returnedBy = requireName("return the report");

			if (returnComment.trim().length < 2) {
				throw new Error("Tell the site supervisor what needs to change.");
			}

			apply(
				await request(
					"/return",
					json({ returned_by: returnedBy, comment: returnComment.trim() }, "POST"),
				),
			);
			setReturnComment("");
			setShowReturn(false);
			setSuccess("Report returned to the site supervisor.");
		});

	const reviewStage = (
		assessment: StageAssessment,
		action: "confirm" | "correct" | "reject",
	) =>
		run(`stage-${assessment.id}`, async () => {
			const reviewer = requireName("review stages");

			const body: {
				action: "confirm" | "correct" | "reject";
				reviewed_by: string;
				review_notes: string | null;
				corrected_stage_id?: number;
			} = {
				action,
				reviewed_by: reviewer,
				review_notes: reviewNotes[assessment.id]?.trim() || null,
			};

			if (action === "correct") {
				const correctedStageId = correctedStages[assessment.id];

				if (!correctedStageId) {
					throw new Error("Select the correct construction stage.");
				}

				body.corrected_stage_id = correctedStageId;
			}

			apply(
				await request(
					`/stage-assessments/${assessment.id}/review`,
					json(body, "POST"),
				),
			);
			setChangingStage(null);
		});

	if (!report) {
		return (
			<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-4 sm:w-[calc(100%-3rem)]">
				{error ? (
					<p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
						{error}
					</p>
				) : (
					<p className="text-sm text-slate-600">Loading...</p>
				)}
			</main>
		);
	}

	const status = report.status;
	const editable =
		can.writeReports &&
		(status === "draft" || status === "generated" || status === "returned");
	const canReview = can.approveReports && status === "submitted";
	const mediaUrl = (m: Media) => `${base}/media/${m.id}/file`;

	const hasInput = Boolean(notes.trim()) || report.media.length > 0;
	const active: 0 | 1 = view ?? (report.content ? 1 : 0);

	const allProjectStages = report.project_stages ?? [];
	const assessments = report.stage_assessments ?? [];
	const pendingCount = assessments.filter((a) => a.status === "pending").length;

	const progressIndex =
		status === "approved"
			? 4
			: status === "submitted"
				? 2
				: report.content
					? 1
					: 0;
	const progressSteps = [
		"Notes & media",
		"Review & submit",
		"Admin approval",
		"Approved",
	];

	// ---------- Pieces shared by several views ----------

	const mediaGrid = (allowEdit: boolean) => (
		<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
			{report.media.map((m) => (
				<article
					className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-sm"
					key={m.id}>
					{m.kind === "photo" && (
						// eslint-disable-next-line @next/next/no-img-element
						<img
							src={mediaUrl(m)}
							alt={m.filename}
							className="mb-2 aspect-video w-full rounded-lg bg-slate-100 object-cover"
						/>
					)}

					{m.kind === "video" && (
						<video
							src={mediaUrl(m)}
							controls
							className="mb-2 aspect-video w-full rounded-lg bg-black"
						/>
					)}

					{m.kind === "audio" && (
						<audio src={mediaUrl(m)} controls className="mb-2 w-full" />
					)}

					<div className="flex items-start justify-between gap-2">
						<div className="min-w-0">
							<p
								className="truncate text-sm font-semibold text-slate-900"
								title={m.filename}>
								{m.filename}
							</p>
							<p className="mt-0.5 text-xs text-slate-500">
								{m.kind} · {(m.size_bytes / 1024).toFixed(0)} KB
							</p>
						</div>

						{allowEdit && (
							<button
								type="button"
								className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
								disabled={!!busy}
								aria-label={`Delete ${m.filename}`}
								onClick={() => removeMedia(m)}>
								Delete
							</button>
						)}
					</div>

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
												<strong>{clock(o.timestamp_sec)}</strong> {o.observation}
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

							{allowEdit && m.processing_status === "failed" && (
								<button
									type="button"
									className="mt-2 min-h-9 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
									disabled={!!busy}
									onClick={() => retryVideo(m)}>
									Retry analysis
								</button>
							)}
						</>
					)}
				</article>
			))}
		</div>
	);

	const readOnlyReport = report.content && (
		<section className={card}>
			<h2 className="text-lg font-semibold text-slate-900">Daily report</h2>

			{report.content.summary && (
				<p className="text-sm leading-6 text-slate-700">{report.content.summary}</p>
			)}

			<div className="grid gap-5 sm:grid-cols-2">
				{LIST_FIELDS.map(([key, label]) => {
					const items = report.content?.[key] ?? [];

					return (
						<div key={key}>
							<h3 className="text-sm font-semibold text-slate-900">{label}</h3>
							{items.length ? (
								<ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-slate-700">
									{items.map((item, index) => (
										<li key={index}>{item}</li>
									))}
								</ul>
							) : (
								<p className="mt-1.5 text-sm text-slate-400">None recorded</p>
							)}
						</div>
					);
				})}
			</div>

			{report.notes && (
				<details className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
					<summary className="cursor-pointer font-semibold">Site notes</summary>
					<p className="mt-2 whitespace-pre-line">{report.notes}</p>
				</details>
			)}

			{report.transcript && (
				<details className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
					<summary className="cursor-pointer font-semibold">Voice transcript</summary>
					<p className="mt-2 whitespace-pre-line">{report.transcript}</p>
				</details>
			)}
		</section>
	);

	const assessmentCard = (assessment: StageAssessment) => {
		const pending = assessment.status === "pending";
		const confidence =
			assessment.confidence_score === null
				? null
				: Math.round(assessment.confidence_score * 100);
		const stageBusy = busy === `stage-${assessment.id}`;

		return (
			<article
				key={assessment.id}
				className={`space-y-3 rounded-xl border p-4 ${
					pending && canReview ? "border-amber-200 bg-amber-50/40" : "border-slate-200"
				}`}>
				<div className="flex flex-wrap items-start justify-between gap-3">
					<div>
						<p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
							Stage {assessment.predicted_stage.sequence}
							{confidence !== null && ` · ${confidence}% confidence`}
						</p>
						<h3 className="mt-1 text-base font-semibold text-slate-900">
							{assessment.predicted_stage.name}
						</h3>
					</div>

					<span
						className={`rounded-full px-3 py-1 text-xs font-semibold capitalize ${assessmentStatusStyles[assessment.status]}`}>
						{pending ? "awaiting review" : assessment.status}
					</span>
				</div>

				{assessment.observations.length > 0 && (
					<ul className="list-disc space-y-1 pl-5 text-sm text-slate-600">
						{assessment.observations.map((observation, index) => (
							<li key={index}>{observation}</li>
						))}
					</ul>
				)}

				{assessment.progress_observations.length > 0 && (
					<details className="text-sm text-slate-600">
						<summary className="cursor-pointer font-semibold text-slate-800">
							Progress notes
						</summary>
						<ul className="mt-2 list-disc space-y-1 pl-5">
							{assessment.progress_observations.map((observation, index) => (
								<li key={index}>{observation}</li>
							))}
						</ul>
					</details>
				)}

				{(assessment.criteria_met?.length ?? 0) > 0 && (
					<div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">
						<p className="font-semibold">Completion criteria met today</p>
						<ul className="mt-1 space-y-0.5">
							{assessment.criteria_met!.map((criterion) => (
								<li key={criterion}>✓ {criterion}</li>
							))}
						</ul>
						{pending && canReview && (
							<p className="mt-2 text-xs text-emerald-800">
								Confirming ticks these on the project plan
								{assessment.suggested_status === "completed"
									? " and marks the stage completed."
									: " and marks the stage in progress."}
							</p>
						)}
					</div>
				)}

				{(assessment.activities_seen?.length ?? 0) > 0 && (
					<div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
						<p className="font-semibold">Planned activities worked on</p>
						<ul className="mt-1 space-y-0.5">
							{assessment.activities_seen!.map((activity) => (
								<li key={activity}>• {activity}</li>
							))}
						</ul>
						{pending && canReview && (
							<p className="mt-2 text-xs text-slate-600">
								Confirming records these in the project&apos;s activity tracking.
							</p>
						)}
					</div>
				)}

				{assessment.evidence_media_ids.length > 0 && (
					<p className="text-xs text-slate-500">
						Evidence:{" "}
						{assessment.evidence_media_ids
							.map((mediaId) => report.media.find((m) => m.id === mediaId)?.filename)
							.filter(Boolean)
							.join(", ")}
					</p>
				)}

				{!pending && (
					<p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
						{assessment.status === "corrected" && assessment.confirmed_stage
							? <>Changed to <strong>{assessment.confirmed_stage.name}</strong> by </>
							: <>{assessment.status === "rejected" ? "Rejected" : "Confirmed"} by </>}
						<strong>{assessment.reviewed_by}</strong>
						{assessment.reviewed_at && ` · ${formatDateTime(assessment.reviewed_at)}`}
						{assessment.review_notes && (
							<span className="mt-1 block text-slate-600">“{assessment.review_notes}”</span>
						)}
					</p>
				)}

				{pending && canReview && (
					<div className="space-y-3 border-t border-amber-100 pt-3">
						<input
							className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
							value={reviewNotes[assessment.id] ?? ""}
							onChange={(e) =>
								setReviewNotes({ ...reviewNotes, [assessment.id]: e.target.value })
							}
							placeholder="Note (optional)"
							aria-label="Review note"
						/>

						{changingStage === assessment.id && (
							<select
								className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
								value={correctedStages[assessment.id] ?? ""}
								aria-label="Correct stage"
								onChange={(e) =>
									setCorrectedStages({
										...correctedStages,
										[assessment.id]: Number(e.target.value),
									})
								}>
								<option value="">Which stage is this work actually in?</option>
								{allProjectStages
									.filter((stage) => stage.id !== assessment.predicted_stage_id)
									.map((stage) => (
										<option key={stage.id} value={stage.id}>
											{stage.sequence}. {stage.name}
										</option>
									))}
							</select>
						)}

						<div className="flex flex-wrap gap-2">
							{changingStage === assessment.id ? (
								<>
									<button
										type="button"
										disabled={!!busy || !correctedStages[assessment.id]}
										onClick={() => reviewStage(assessment, "correct")}
										className="min-h-10 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
										{stageBusy ? "Saving..." : "Save stage"}
									</button>
									<button
										type="button"
										className={btnSecondary}
										onClick={() => setChangingStage(null)}>
										Cancel
									</button>
								</>
							) : (
								<>
									<button
										type="button"
										disabled={!!busy}
										onClick={() => reviewStage(assessment, "confirm")}
										className="min-h-10 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
										{stageBusy ? "Saving..." : "✓ Confirm"}
									</button>
									<button
										type="button"
										disabled={!!busy || allProjectStages.length < 2}
										onClick={() => setChangingStage(assessment.id)}
										className={btnSecondary}>
										Different stage
									</button>
									<button
										type="button"
										disabled={!!busy}
										onClick={() => reviewStage(assessment, "reject")}
										className="min-h-10 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
										Reject
									</button>
								</>
							)}
						</div>
					</div>
				)}
			</article>
		);
	};

	const stageSection = (
		<section className={card}>
			<div>
				<h2 className="text-lg font-semibold text-slate-900">
					Construction stages identified by AI
				</h2>
				<p className="mt-1 text-sm text-slate-600">
					{canReview
						? "Confirm each suggestion, choose a different stage, or reject it. Confirmed criteria update the project's progress."
						: editable
							? "The admin confirms these when approving the report. Regenerate the report if they look wrong."
							: "Stage suggestions from the AI and the admin's decisions."}
				</p>
			</div>

			{assessments.length ? (
				<div className="space-y-3">{assessments.map(assessmentCard)}</div>
			) : (
				<p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">
					No stage could be identified from today's evidence.
				</p>
			)}
		</section>
	);

	// ---------- Page ----------

	return (
		<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-5 pb-24 sm:w-[calc(100%-3rem)]">
			<Link
				className="inline-flex items-center text-sm font-semibold text-blue-700 hover:text-blue-900"
				href={`/projects/${report.project_id}/reports`}>
				← Reports
			</Link>

			<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
				<div>
					<p className="text-xs font-bold tracking-[0.12em] text-slate-500">DAILY REPORT</p>
					<h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">
						{new Date(`${report.report_date}T00:00:00`).toLocaleDateString(undefined, {
							weekday: "long",
							year: "numeric",
							month: "long",
							day: "numeric",
						})}
					</h1>
					<p className="mt-1 text-sm text-slate-600">
						{report.author_name}
						{report.weather ? ` · ${report.weather}` : ""}
					</p>
				</div>

				<span
					className={`w-fit rounded-full px-3 py-1 text-sm font-semibold ${reportStatusStyles[status]}`}>
					{STATUS_LABELS[status]}
				</span>
			</div>

			{/* Where the report is in the workflow */}
			<ol className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Report progress">
				{progressSteps.map((label, index) => {
					const done = index < progressIndex;
					const current = index === progressIndex;
					const clickable = editable && index < 2 && (index === 0 || !!report.content);

					return (
						<li key={label}>
							<button
								type="button"
								disabled={!clickable}
								onClick={() => setView(index as 0 | 1)}
								className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold disabled:cursor-default ${
									editable && index === active
										? "border-blue-300 bg-blue-50 text-blue-800"
										: done
											? "border-emerald-200 bg-emerald-50 text-emerald-800"
											: current
												? "border-amber-200 bg-amber-50 text-amber-800"
												: "border-slate-200 bg-white text-slate-500"
								}`}>
								<span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/70 text-xs">
									{done ? "✓" : index + 1}
								</span>
								{label}
							</button>
						</li>
					);
				})}
			</ol>

			{status === "returned" && report.review_comment && (
				<div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
					<strong className="block">Returned for changes</strong>
					<p className="mt-1 whitespace-pre-line">{report.review_comment}</p>
					{editable && (
						<p className="mt-2 text-xs">Make the changes, then submit the report again.</p>
					)}
				</div>
			)}

			{status === "submitted" && (
				<div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
					Submitted by <strong>{report.submitted_by}</strong> on{" "}
					{formatDateTime(report.submitted_at)}.{" "}
					{can.approveReports
						? "Review the stages below, then approve or return the report."
						: "Waiting for admin approval. The report is locked until the admin approves or returns it."}
				</div>
			)}

			{!can.writeReports && ["draft", "generated", "returned"].includes(status) && (
				<div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
					The site supervisor hasn't submitted this report yet. You can view it,
					but approval opens once it is submitted.
				</div>
			)}

			{status === "approved" && (
				<div className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 sm:flex-row sm:items-center">
					<span>
						Approved by <strong>{report.approved_by}</strong> on{" "}
						{formatDateTime(report.approved_at)}.
					</span>
					<a className={btnSecondary} href={`${base}/pdf`}>
						Download PDF
					</a>
				</div>
			)}

			{error && (
				<p className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
					{error}
				</p>
			)}

			{success && (
				<p className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
					{success}
				</p>
			)}

			{/* ================= SITE SUPERVISOR: STEP 1 ================= */}

			{editable && active === 0 && (
				<>
					<section className={card}>
						<div>
							<h2 className="text-lg font-semibold text-slate-900">What happened on site today?</h2>
							<p className="mt-1 text-sm text-slate-600">
								Write a few lines or record a voice note. The AI turns it into
								the full report. Notes save automatically.
							</p>
						</div>

						<div onBlur={saveNotes}>
							<AiTextField
								rows={6}
								value={notes}
								onChange={setNotes}
								field="Daily construction site notes"
								context={`Report date: ${report.report_date}. Site stages: ${allProjectStages.map((stage) => stage.name).join(", ")}`.slice(0, 1900)}
								placeholder="Work done, crews, equipment, deliveries, delays, safety..."
								ariaLabel="Site notes"
							/>
						</div>
					</section>

					<section className={card}>
						<div>
							<h2 className="text-lg font-semibold text-slate-900">
								Photos, video and voice notes ({report.media.length})
							</h2>
							<p className="mt-1 text-sm text-slate-600">
								Photos help the AI identify which construction stage the work is in.
							</p>
						</div>

						<MediaCapture disabled={!!busy} onCapture={uploadFiles} />

						<label
							className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-5 py-6 text-center transition ${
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
								{busy === "upload" ? "Uploading..." : "Drop files here or click to browse"}
							</strong>
							<small className="text-xs text-slate-500">
								Photos, video or audio (max 100 MB each)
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

						{report.media.length > 0 && mediaGrid(true)}
					</section>

					<div className="sticky bottom-4 z-10 flex flex-col items-stretch justify-end gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center">
						{analysing && (
							<span className="text-sm text-slate-600 sm:mr-auto">
								Waiting for video analysis to finish...
							</span>
						)}
						{report.content && (
							<button type="button" className={btnSecondary} onClick={() => setView(1)}>
								Skip to review →
							</button>
						)}
						<button
							type="button"
							className={btnPrimary}
							disabled={!!busy || !hasInput || !!analysing}
							onClick={generate}>
							{busy === "generate"
								? "AI is writing the report..."
								: report.content
									? "Regenerate report with AI"
									: "Generate report with AI →"}
						</button>
					</div>
				</>
			)}

			{/* ================= SITE SUPERVISOR: STEP 2 ================= */}

			{editable && active === 1 && report.content && (
				<>
					<section className={card}>
						<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
							<div>
								<h2 className="text-lg font-semibold text-slate-900">Check the report</h2>
								<p className="mt-1 text-sm text-slate-600">
									The AI wrote this from your notes and media. Fix anything that
									is wrong; one item per line in each list.
								</p>
							</div>
							<button
								type="button"
								className={btnSecondary}
								disabled={!!busy}
								onClick={() => setView(0)}>
								← Edit notes & media
							</button>
						</div>

						<div className="space-y-1.5 text-sm font-medium text-slate-700">
							<span>Summary</span>
							<AiTextField
								rows={3}
								value={draft.summary}
								onChange={(value) => setDraft({ ...draft, summary: value })}
								field="Daily report summary"
								context={`Report date: ${report.report_date}`}
								ariaLabel="Summary"
							/>
						</div>

						<div className="grid gap-4 sm:grid-cols-2">
							{LIST_FIELDS.map(([key, label]) => (
								<div className="space-y-1.5 text-sm font-medium text-slate-700" key={key}>
									<span>{label}</span>
									<AiTextField
										rows={3}
										list
										value={draft[key]}
										onChange={(value) => setDraft({ ...draft, [key]: value })}
										field={`Daily report: ${label}`}
										context={draft.summary.slice(0, 1500)}
										ariaLabel={label}
									/>
								</div>
							))}
						</div>

						{report.transcript && (
							<details className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
								<summary className="cursor-pointer font-semibold">Voice transcript</summary>
								<p className="mt-2 whitespace-pre-line">{report.transcript}</p>
							</details>
						)}
					</section>

					{stageSection}

					<div className="sticky bottom-4 z-10 flex flex-col items-stretch gap-3 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-lg backdrop-blur sm:flex-row sm:items-center">
						<span className="text-sm text-slate-600 sm:mr-auto">
							{contentChanged ? "Unsaved edits" : "Ready to submit"}
						</span>
						{contentChanged && (
							<button
								type="button"
								className={btnSecondary}
								disabled={!!busy}
								onClick={saveContent}>
								{busy === "save" ? "Saving..." : "Save draft"}
							</button>
						)}
						<button
							type="button"
							className={btnPrimary}
							disabled={!!busy || !!analysing}
							onClick={submit}>
							{busy === "submit"
								? "Submitting..."
								: status === "returned"
									? "Resubmit for approval"
									: "Submit for approval"}
						</button>
					</div>
				</>
			)}

			{/* ================= READ-ONLY / ADMIN VIEW ================= */}

			{!editable && (
				<>
					{readOnlyReport ?? (
						<section className={card}>
							<p className="text-sm text-slate-600">
								The site supervisor hasn't generated the report yet.
							</p>
						</section>
					)}

					{report.media.length > 0 && (
						<section className={card}>
							<h2 className="text-lg font-semibold text-slate-900">
								Photos, video and voice notes ({report.media.length})
							</h2>
							{mediaGrid(false)}
						</section>
					)}

					{report.content && stageSection}

					{canReview && (
						<section className="sticky bottom-4 z-10 space-y-3 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-lg backdrop-blur">
							{showReturn && (
								<AiTextField
									rows={3}
									value={returnComment}
									onChange={setReturnComment}
									field="Comment returning a daily report to the site supervisor"
									placeholder="What should the site supervisor change?"
									ariaLabel="Return comment"
								/>
							)}

							<div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
								<span className="text-sm text-slate-600 sm:mr-auto">
									{pendingCount > 0
										? `Review ${pendingCount} stage suggestion(s) before approving.`
										: "All stages reviewed."}
								</span>
								{showReturn ? (
									<>
										<button
											type="button"
											className={btnSecondary}
											onClick={() => setShowReturn(false)}>
											Cancel
										</button>
										<button
											type="button"
											className="inline-flex min-h-11 items-center justify-center rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
											disabled={!!busy || returnComment.trim().length < 2}
											onClick={sendBack}>
											{busy === "return" ? "Returning..." : "Send back"}
										</button>
									</>
								) : (
									<>
										<button
											type="button"
											className={btnSecondary}
											disabled={!!busy}
											onClick={() => setShowReturn(true)}>
											Return for changes
										</button>
										<button
											type="button"
											className={btnPrimary}
											disabled={!!busy || pendingCount > 0}
											onClick={approve}>
											{busy === "approve" ? "Approving..." : "Approve report"}
										</button>
									</>
								)}
							</div>
						</section>
					)}
				</>
			)}
		</main>
	);
}
