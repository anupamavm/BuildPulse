"use client";

import { useCallback, useEffect, useState } from "react";

import { apiJson } from "../../../components/api";
import {
	btnPrimary,
	btnSecondary,
	cardClass,
	errorBox,
	formatDate,
	inputClass,
	successBox,
} from "../../../components/ui";

export type WeeklySummaryContent = {
	summary: string;
	progress: string[];
	issues: string[];
	risks: string[];
	next_week_focus: string[];
};

export type WeeklySummary = {
	id: number;
	week_start: string;
	content: WeeklySummaryContent;
	report_count: number;
	generated_by: string | null;
	edited_by: string | null;
	sent_at: string | null;
	sent_by: string | null;
	sent_to: string[];
	updated_at: string;
};

export type ReportedWeek = { week_start: string; week_end: string; report_days: number };

type EmailPreview = {
	subject: string;
	html: string;
	default_recipients: { name: string; email: string }[];
	mail_configured: boolean;
	reply_to: string;
};

const LISTS: { key: Exclude<keyof WeeklySummaryContent, "summary">; title: string }[] = [
	{ key: "progress", title: "Progress" },
	{ key: "issues", title: "Issues" },
	{ key: "risks", title: "Risks" },
	{ key: "next_week_focus", title: "Focus next week" },
];

function shortDate(value: string) {
	return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function plural(n: number, word: string) {
	return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function SummaryList({ title, items }: { title: string; items: string[] }) {
	if (!items.length) return null;
	return (
		<div>
			<h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">{title}</h4>
			<ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-slate-700">
				{items.map((item, i) => (
					<li key={i}>{item}</li>
				))}
			</ul>
		</div>
	);
}

/** Edit the summary text: one list item per line. */
function SummaryEditor({
	initial,
	saving,
	onSave,
	onCancel,
}: {
	initial: WeeklySummaryContent;
	saving: boolean;
	onSave: (content: WeeklySummaryContent) => void;
	onCancel: () => void;
}) {
	const [summary, setSummary] = useState(initial.summary);
	const [lists, setLists] = useState(() =>
		Object.fromEntries(LISTS.map(({ key }) => [key, initial[key].join("\n")])) as Record<string, string>,
	);

	return (
		<form
			className="mt-5 space-y-4"
			onSubmit={(e) => {
				e.preventDefault();
				onSave({
					summary,
					...(Object.fromEntries(
						LISTS.map(({ key }) => [key, lists[key].split("\n").map((l) => l.trim()).filter(Boolean)]),
					) as Omit<WeeklySummaryContent, "summary">),
				});
			}}>
			<label className="block space-y-1.5 text-sm font-medium text-slate-700">
				Summary
				<textarea className={`${inputClass} min-h-24`} value={summary} maxLength={4000} onChange={(e) => setSummary(e.target.value)} />
			</label>
			<div className="grid gap-4 md:grid-cols-2">
				{LISTS.map(({ key, title }) => (
					<label key={key} className="block space-y-1.5 text-sm font-medium text-slate-700">
						{title} <span className="font-normal text-slate-500">(one per line)</span>
						<textarea
							className={`${inputClass} min-h-28`}
							value={lists[key]}
							onChange={(e) => setLists((current) => ({ ...current, [key]: e.target.value }))}
						/>
					</label>
				))}
			</div>
			<div className="flex gap-2">
				<button type="submit" className={btnPrimary} disabled={saving}>
					{saving ? "Saving…" : "Save changes"}
				</button>
				<button type="button" className={btnSecondary} onClick={onCancel} disabled={saving}>
					Cancel
				</button>
			</div>
		</form>
	);
}

/** Preview and send the client email for one summary (managers). */
function ClientEmailPanel({
	projectId,
	summary,
	onSent,
	onClose,
}: {
	projectId: string;
	summary: WeeklySummary;
	onSent: (summary: WeeklySummary) => void;
	onClose: () => void;
}) {
	const [includeIssues, setIncludeIssues] = useState(true);
	const [includeRisks, setIncludeRisks] = useState(false);
	const [preview, setPreview] = useState<EmailPreview | null>(null);
	const [recipients, setRecipients] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [sending, setSending] = useState(false);
	const [result, setResult] = useState("");

	const loadPreview = useCallback(async () => {
		setError("");
		try {
			const data = await apiJson<EmailPreview>(
				`/api/v1/projects/${projectId}/weekly-summaries/${summary.id}/email?include_issues=${includeIssues}&include_risks=${includeRisks}`,
			);
			setPreview(data);
			// Pre-fill once; keep the user's edits when toggles change.
			setRecipients((current) => current ?? data.default_recipients.map((r) => r.email).join(", "));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load the preview.");
		}
	}, [projectId, summary.id, includeIssues, includeRisks]);

	useEffect(() => {
		loadPreview();
	}, [loadPreview]);

	const emails = (recipients ?? "")
		.split(/[,;\s]+/)
		.map((e) => e.trim())
		.filter(Boolean);

	async function send() {
		if (!emails.length) return;
		if (!window.confirm(`Send this update to ${emails.join(", ")}?`)) return;
		setSending(true);
		setError("");
		setResult("");
		try {
			const data = await apiJson<{ sent: string[]; failed: { email: string; error: string }[]; summary: WeeklySummary }>(
				`/api/v1/projects/${projectId}/weekly-summaries/${summary.id}/send`,
				{
					method: "POST",
					body: JSON.stringify({ recipients: emails, include_issues: includeIssues, include_risks: includeRisks }),
				},
			);
			onSent(data.summary);
			setResult(
				`Sent to ${data.sent.join(", ")}.` +
					(data.failed.length ? ` Not sent to ${data.failed.map((f) => f.email).join(", ")}.` : ""),
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not send the email.");
		} finally {
			setSending(false);
		}
	}

	return (
		<div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
			<div className="flex items-center justify-between gap-2">
				<h3 className="font-semibold text-slate-900">Email to the client</h3>
				<button className="text-sm font-semibold text-slate-600 hover:text-slate-900" onClick={onClose}>
					Close
				</button>
			</div>

			{preview && !preview.mail_configured && (
				<div className={`mt-3 ${errorBox}`}>Email is not set up. Add SMTP_HOST and MAIL_FROM to .env.</div>
			)}

			<div className="mt-3 grid gap-4 md:grid-cols-[1fr_auto]">
				<label className="block space-y-1.5 text-sm font-medium text-slate-700">
					To <span className="font-normal text-slate-500">(separate addresses with commas; each gets their own copy)</span>
					<input
						className={inputClass}
						value={recipients ?? ""}
						placeholder="client@example.com"
						onChange={(e) => setRecipients(e.target.value)}
					/>
					{preview && preview.default_recipients.length === 0 && (
						<span className="block text-xs font-normal text-amber-700">
							This project&apos;s client has no email address. Add one under Clients, or type addresses here.
						</span>
					)}
				</label>
				<fieldset className="space-y-1.5 text-sm text-slate-700">
					<legend className="mb-1.5 font-medium">Include</legend>
					<label className="flex items-center gap-2">
						<input type="checkbox" checked={includeIssues} onChange={(e) => setIncludeIssues(e.target.checked)} />
						Issues and delays
					</label>
					<label className="flex items-center gap-2">
						<input type="checkbox" checked={includeRisks} onChange={(e) => setIncludeRisks(e.target.checked)} />
						Risks (usually internal)
					</label>
				</fieldset>
			</div>

			{error && <div className={`mt-3 ${errorBox}`}>{error}</div>}
			{result && <div className={`mt-3 ${successBox}`}>{result}</div>}

			{preview && (
				<div className="mt-4">
					<p className="text-sm">
						<span className="text-slate-500">Subject:</span> <strong>{preview.subject}</strong>
					</p>
					<p className="text-xs text-slate-500">Replies go to {preview.reply_to}.</p>
					<iframe
						title="Client email preview"
						sandbox=""
						srcDoc={preview.html}
						className="mt-2 h-[420px] w-full rounded-xl border border-slate-200 bg-white"
					/>
				</div>
			)}

			<div className="mt-4 flex flex-wrap items-center gap-3">
				<button
					className={btnPrimary}
					disabled={sending || !emails.length || !preview?.mail_configured}
					onClick={send}>
					{sending ? "Sending…" : summary.sent_at ? "Send again" : `Send to ${plural(emails.length, "recipient")}`}
				</button>
				<span className="text-xs text-slate-500">Check the text first: it goes out exactly as previewed.</span>
			</div>
		</div>
	);
}

export default function WeeklySummarySection({
	projectId,
	reportedWeeks,
	summaries,
	canSend,
	onSaved,
}: {
	projectId: string;
	reportedWeeks: ReportedWeek[];
	summaries: WeeklySummary[];
	canSend: boolean;
	onSaved: (summary: WeeklySummary) => void;
}) {
	const [week, setWeek] = useState("");
	const [busy, setBusy] = useState<"" | "generate" | "save">("");
	const [error, setError] = useState("");
	const [mode, setMode] = useState<"view" | "edit" | "email">("view");

	useEffect(() => {
		if (!week && reportedWeeks.length) setWeek(reportedWeeks[0].week_start);
	}, [reportedWeeks, week]);

	const selected = summaries.find((s) => s.week_start === week) ?? null;

	async function generate() {
		if (!week) return;
		if (selected?.edited_by && !window.confirm("Rewriting replaces the hand edits in this summary. Continue?")) return;
		setBusy("generate");
		setError("");
		try {
			onSaved(
				await apiJson<WeeklySummary>(`/api/v1/projects/${projectId}/weekly-summaries`, {
					method: "POST",
					body: JSON.stringify({ week_start: week }),
				}),
			);
			setMode("view");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not write the summary.");
		} finally {
			setBusy("");
		}
	}

	async function save(content: WeeklySummaryContent) {
		if (!selected) return;
		setBusy("save");
		setError("");
		try {
			onSaved(
				await apiJson<WeeklySummary>(`/api/v1/projects/${projectId}/weekly-summaries/${selected.id}`, {
					method: "PUT",
					body: JSON.stringify(content),
				}),
			);
			setMode("view");
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the summary.");
		} finally {
			setBusy("");
		}
	}

	return (
		<section id="weekly-summary" className={`${cardClass} scroll-mt-6`}>
			<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
				<div>
					<h2 className="text-lg font-semibold text-slate-900">Weekly summary</h2>
					<p className="text-sm text-slate-500">
						An AI-written summary of a week&apos;s daily reports. Review and edit it, then email it to the client.
					</p>
				</div>
				{reportedWeeks.length > 0 && (
					<div className="flex flex-wrap items-center gap-2">
						<select
							className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
							value={week}
							onChange={(e) => {
								setWeek(e.target.value);
								setError("");
								setMode("view");
							}}>
							{reportedWeeks.map((w) => {
								const s = summaries.find((x) => x.week_start === w.week_start);
								return (
									<option key={w.week_start} value={w.week_start}>
										{shortDate(w.week_start)} – {shortDate(w.week_end)} ({plural(w.report_days, "report")})
										{s?.sent_at ? " · sent" : s ? " · written" : ""}
									</option>
								);
							})}
						</select>
						<button className={selected ? btnSecondary : btnPrimary} disabled={!!busy || !week} onClick={generate}>
							{busy === "generate" ? "Writing…" : selected ? "Rewrite" : "Write summary"}
						</button>
					</div>
				)}
			</div>

			{error && <div className={`mt-4 ${errorBox}`}>{error}</div>}

			{reportedWeeks.length === 0 ? (
				<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
					No daily reports in this period, so there is nothing to summarise.
				</p>
			) : !selected ? (
				<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
					No summary for this week yet. Choose <strong>Write summary</strong> to create one.
				</p>
			) : mode === "edit" ? (
				<SummaryEditor initial={selected.content} saving={busy === "save"} onSave={save} onCancel={() => setMode("view")} />
			) : (
				<>
					<article className="mt-5 space-y-4">
						<p className="text-sm leading-relaxed text-slate-800">{selected.content.summary}</p>
						<div className="grid gap-5 md:grid-cols-2">
							{LISTS.map(({ key, title }) => (
								<SummaryList key={key} title={title} items={selected.content[key]} />
							))}
						</div>
						<p className="text-xs text-slate-500">
							Written from {plural(selected.report_count, "daily report")}
							{selected.generated_by ? ` for ${selected.generated_by}` : ""}
							{selected.edited_by ? `, edited by ${selected.edited_by}` : ""} · updated {formatDate(selected.updated_at)}.
							{selected.sent_at && (
								<>
									{" "}
									<strong className="font-semibold text-emerald-700">
										Sent to {selected.sent_to.join(", ")} by {selected.sent_by} on {formatDate(selected.sent_at)}.
									</strong>
								</>
							)}
						</p>
					</article>
					<div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
						<button className={btnSecondary} onClick={() => setMode("edit")}>
							Edit text
						</button>
						{canSend && mode !== "email" && (
							<button className={btnPrimary} onClick={() => setMode("email")}>
								{selected.sent_at ? "Email to client again…" : "Email to client…"}
							</button>
						)}
					</div>
					{canSend && mode === "email" && (
						<ClientEmailPanel projectId={projectId} summary={selected} onSent={onSaved} onClose={() => setMode("view")} />
					)}
				</>
			)}
		</section>
	);
}
