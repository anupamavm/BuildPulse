"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";

import { apiJson } from "../../../components/api";
import { RequirePermission, useAuth } from "../../../components/auth";
import { btnPrimary, btnSecondary, cardClass, errorBox, formatDate } from "../../../components/ui";

type WeekActivity = {
	week_start: string;
	week_end: string;
	report_days: number;
	approved_reports: number;
	work_items: number;
	issues: number;
	safety_observations: number;
	stage_updates: number;
	criteria_met: number;
	has_summary: boolean;
};

type IssueGroup = {
	category: string;
	label: string;
	occurrences: number;
	report_days: number;
	weeks: number;
	first_seen: string;
	last_seen: string;
	recurring: boolean;
	active: boolean;
	examples: { report_id: number; report_date: string; text: string }[];
};

type Health = "completed" | "overdue" | "late_start" | "stalled" | "on_track" | "upcoming" | "not_scheduled";

type StageHealth = {
	id: number;
	name: string;
	sequence: number;
	status: string;
	planned_start_date: string | null;
	planned_end_date: string | null;
	progress_percent: number;
	health: Health;
	days_late: number;
	evidence_days: number;
	first_evidence: string | null;
	last_evidence: string | null;
};

type WorkItem = { report_id: number; report_date: string; text: string };

type ActivityState = "active" | "earlier" | "not_seen";

type StageActivities = {
	id: number;
	name: string;
	sequence: number;
	status: string;
	activities_total: number;
	activities_seen: number;
	activities: {
		activity: string;
		state: ActivityState;
		confirmed_days: number;
		mentioned_days: number;
		days: number;
		first_seen: string | null;
		last_seen: string | null;
		examples: WorkItem[];
	}[];
};

type Insights = {
	project_id: number;
	today: string;
	window_start: string;
	weeks: number;
	headline: {
		progress_percent: number;
		time_elapsed_percent: number | null;
		expected_completion_date: string | null;
		report_days: number;
		days_since_last_report: number | null;
		recurring_issue_count: number;
		active_recurring_issue_count: number;
		overdue_stage_count: number;
		late_start_count: number;
		stalled_stage_count: number;
	};
	weekly_activity: WeekActivity[];
	issues: IssueGroup[];
	stages: StageHealth[];
	activities: {
		stages: StageActivities[];
		work_items: number;
		matched_work_items: number;
		unmatched_work: WorkItem[];
		unmatched_count: number;
	};
};

type WeeklySummary = {
	id: number;
	week_start: string;
	content: {
		summary: string;
		progress: string[];
		issues: string[];
		risks: string[];
		next_week_focus: string[];
	};
	report_count: number;
	generated_by: string | null;
	updated_at: string;
};

type Project = { id: number; name: string; code: string };

const WEEK_OPTIONS = [4, 8, 12, 26];

// Status colours always come with a text label, never colour alone.
const HEALTH: Record<Health, { label: string; className: string }> = {
	completed: { label: "Completed", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
	on_track: { label: "In progress", className: "bg-blue-50 text-blue-800 ring-blue-200" },
	upcoming: { label: "Upcoming", className: "bg-slate-50 text-slate-700 ring-slate-200" },
	not_scheduled: { label: "No dates", className: "bg-slate-50 text-slate-500 ring-slate-200" },
	stalled: { label: "No recent work", className: "bg-amber-50 text-amber-800 ring-amber-200" },
	late_start: { label: "Late start", className: "bg-amber-50 text-amber-800 ring-amber-200" },
	overdue: { label: "Overdue", className: "bg-red-50 text-red-800 ring-red-200" },
};

const ACTIVITY_STATE: Record<ActivityState, { label: string; className: string }> = {
	active: { label: "This week", className: "bg-blue-50 text-blue-800 ring-blue-200" },
	earlier: { label: "Seen earlier", className: "bg-slate-50 text-slate-700 ring-slate-200" },
	not_seen: { label: "Not seen", className: "bg-white text-slate-500 ring-slate-200" },
};

function shortDate(value: string) {
	return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function weekLabel(start: string, end: string) {
	return `${shortDate(start)} – ${shortDate(end)}`;
}

function plural(n: number, word: string) {
	return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function StatTile({ label, value, note, tone = "default" }: { label: string; value: string; note?: string; tone?: "default" | "warn" | "bad" }) {
	const valueClass = tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : "text-slate-900";
	return (
		<div className="rounded-xl border border-slate-200 bg-white p-4">
			<p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
			<p className={`mt-1 text-2xl font-bold tabular-nums ${valueClass}`}>{value}</p>
			{note && <p className="mt-0.5 text-xs text-slate-500">{note}</p>}
		</div>
	);
}

/** One-series weekly bar chart with a hover tooltip per bar. */
function WeeklyBars({
	title,
	weeks,
	value,
	max,
	unit,
	tooltip,
}: {
	title: string;
	weeks: WeekActivity[];
	value: (w: WeekActivity) => number;
	max: number;
	unit: string;
	tooltip: (w: WeekActivity) => string[];
}) {
	const top = Math.max(max, ...weeks.map(value), 1);
	return (
		<figure className="min-w-0">
			<figcaption className="mb-3 flex items-baseline justify-between gap-2">
				<span className="text-sm font-semibold text-slate-800">{title}</span>
				<span className="text-xs text-slate-500">max {top} {unit}</span>
			</figcaption>
			<div className="relative h-40 border-b border-slate-300">
				{/* Recessive grid: half and full height. */}
				<div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-slate-200" />
				<div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-slate-200" />
				<div className="absolute inset-0 flex items-end gap-[2px]">
					{weeks.map((week) => {
						const v = value(week);
						return (
							<div key={week.week_start} className="group relative flex h-full flex-1 items-end justify-center" tabIndex={0}>
								<div
									className="w-full max-w-10 rounded-t bg-blue-600 transition group-hover:bg-blue-800 group-focus:bg-blue-800"
									style={{ height: v ? `${(v / top) * 100}%` : 0 }}
								/>
								<div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-max max-w-56 -translate-x-1/2 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus:block">
									<p className="font-semibold">{weekLabel(week.week_start, week.week_end)}</p>
									{tooltip(week).map((line) => (
										<p key={line} className="text-slate-200">{line}</p>
									))}
								</div>
							</div>
						);
					})}
				</div>
			</div>
			<div className="mt-1.5 flex gap-[2px]">
				{weeks.map((week, index) => (
					<span key={week.week_start} className="flex-1 truncate text-center text-[11px] text-slate-500">
						{/* Label every other week when there are many. */}
						{weeks.length <= 8 || index % 2 === weeks.length % 2 ? shortDate(week.week_start) : ""}
					</span>
				))}
			</div>
		</figure>
	);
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

export default function ProjectInsightsPage() {
	const params = useParams<{ id: string }>();
	const projectId = params.id;
	const { can } = useAuth();

	const [weeks, setWeeks] = useState(8);
	const [project, setProject] = useState<Project | null>(null);
	const [data, setData] = useState<Insights | null>(null);
	const [summaries, setSummaries] = useState<WeeklySummary[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [showTable, setShowTable] = useState(false);
	const [openIssue, setOpenIssue] = useState<string | null>(null);

	const [summaryWeek, setSummaryWeek] = useState("");
	const [generating, setGenerating] = useState(false);
	const [summaryError, setSummaryError] = useState("");

	const load = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			const [proj, insights, list] = await Promise.all([
				apiJson<Project>(`/api/v1/projects/${projectId}`),
				apiJson<Insights>(`/api/v1/projects/${projectId}/insights?weeks=${weeks}`),
				apiJson<WeeklySummary[]>(`/api/v1/projects/${projectId}/weekly-summaries?limit=26`),
			]);
			setProject(proj);
			setData(insights);
			setSummaries(list);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load the insights.");
		} finally {
			setLoading(false);
		}
	}, [projectId, weeks]);

	useEffect(() => {
		if (can.readReports) load();
	}, [load, can.readReports]);

	// Weeks with reports, newest first: the ones a summary can be written for.
	const reportedWeeks = useMemo(
		() => (data?.weekly_activity ?? []).filter((w) => w.report_days > 0).reverse(),
		[data],
	);

	useEffect(() => {
		if (!summaryWeek && reportedWeeks.length) setSummaryWeek(reportedWeeks[0].week_start);
	}, [reportedWeeks, summaryWeek]);

	const selectedSummary = summaries.find((s) => s.week_start === summaryWeek) ?? null;

	async function generateSummary() {
		if (!summaryWeek) return;
		setGenerating(true);
		setSummaryError("");
		try {
			const saved = await apiJson<WeeklySummary>(`/api/v1/projects/${projectId}/weekly-summaries`, {
				method: "POST",
				body: JSON.stringify({ week_start: summaryWeek }),
			});
			setSummaries((current) =>
				[saved, ...current.filter((s) => s.week_start !== saved.week_start)].sort((a, b) =>
					b.week_start.localeCompare(a.week_start),
				),
			);
			setData((current) =>
				current && {
					...current,
					weekly_activity: current.weekly_activity.map((w) =>
						w.week_start === saved.week_start ? { ...w, has_summary: true } : w,
					),
				},
			);
		} catch (err) {
			setSummaryError(err instanceof Error ? err.message : "Could not write the summary.");
		} finally {
			setGenerating(false);
		}
	}

	if (!can.readReports) {
		return <RequirePermission allowed={false}>{null}</RequirePermission>;
	}

	const h = data?.headline;
	const behind =
		h && h.time_elapsed_percent !== null ? h.time_elapsed_percent - h.progress_percent : null;
	const flaggedStages = (data?.stages ?? []).filter((s) => ["overdue", "late_start", "stalled"].includes(s.health));

	return (
		<main className="mx-auto my-10 w-[calc(100%-2rem)] max-w-5xl space-y-6 sm:w-[calc(100%-3rem)]">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<Link href={`/projects/${projectId}`} className="text-sm font-semibold text-blue-700 hover:text-blue-900">
					← Project overview
				</Link>
				<Link href={`/projects/${projectId}/reports`} className="text-sm font-semibold text-blue-700 hover:text-blue-900">
					Daily reports →
				</Link>
			</div>

			<header className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
				<div>
					<p className="text-xs font-bold tracking-[0.12em] text-slate-500">PROGRESS &amp; TRENDS</p>
					<h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">{project?.name ?? "Project"}</h1>
					{data && (
						<p className="mt-1 text-sm text-slate-600">
							{formatDate(data.window_start)} to {formatDate(data.today)} · from daily reports and confirmed stage reviews
						</p>
					)}
				</div>
				<label className="flex items-center gap-2 text-sm text-slate-700">
					Period
					<select
						className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
						value={weeks}
						onChange={(e) => setWeeks(Number(e.target.value))}>
						{WEEK_OPTIONS.map((n) => (
							<option key={n} value={n}>
								Last {n} weeks
							</option>
						))}
					</select>
				</label>
			</header>

			{error && (
				<div className={errorBox}>
					{error}{" "}
					<button className="font-semibold underline" onClick={load}>
						Try again
					</button>
				</div>
			)}

			{loading && !data && (
				<div className="space-y-4">
					<div className="h-24 animate-pulse rounded-2xl bg-slate-200" />
					<div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
				</div>
			)}

			{data && h && (
				<>
					{/* Headline */}
					<section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Headline figures">
						<StatTile
							label="Progress"
							value={`${h.progress_percent}%`}
							tone={behind !== null && behind >= 15 ? "warn" : "default"}
							note={
								h.time_elapsed_percent === null
									? "No completion date set"
									: `${h.time_elapsed_percent}% of planned time used${behind !== null && behind >= 15 ? " · behind plan" : ""}`
							}
						/>
						<StatTile
							label="Days reported"
							value={String(h.report_days)}
							note={
								h.days_since_last_report === null
									? "No reports yet"
									: h.days_since_last_report === 0
										? "Last report today"
										: `Last report ${plural(h.days_since_last_report, "day")} ago`
							}
							tone={h.days_since_last_report !== null && h.days_since_last_report > 3 ? "warn" : "default"}
						/>
						<StatTile
							label="Recurring delays"
							value={String(h.recurring_issue_count)}
							note={`${h.active_recurring_issue_count} seen in the last 7 days`}
							tone={h.active_recurring_issue_count > 0 ? "warn" : "default"}
						/>
						<StatTile
							label="Stages needing attention"
							value={String(h.overdue_stage_count + h.late_start_count + h.stalled_stage_count)}
							note={`${h.overdue_stage_count} overdue · ${h.late_start_count} late start · ${h.stalled_stage_count} no recent work`}
							tone={h.overdue_stage_count > 0 ? "bad" : h.late_start_count + h.stalled_stage_count > 0 ? "warn" : "default"}
						/>
					</section>

					{/* Weekly activity */}
					<section className={cardClass}>
						<div className="mb-5 flex flex-wrap items-center justify-between gap-2">
							<div>
								<h2 className="text-lg font-semibold text-slate-900">Week by week</h2>
								<p className="text-sm text-slate-500">Hover or tab to a bar for the week&apos;s details.</p>
							</div>
							<button className={btnSecondary} onClick={() => setShowTable((v) => !v)}>
								{showTable ? "Show charts" : "Show as table"}
							</button>
						</div>

						{showTable ? (
							<div className="overflow-x-auto">
								<table className="w-full min-w-[640px] text-left text-sm">
									<thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
										<tr>
											<th className="py-2 pr-3 font-semibold">Week</th>
											<th className="py-2 pr-3 text-right font-semibold">Days reported</th>
											<th className="py-2 pr-3 text-right font-semibold">Approved</th>
											<th className="py-2 pr-3 text-right font-semibold">Work items</th>
											<th className="py-2 pr-3 text-right font-semibold">Issues</th>
											<th className="py-2 pr-3 text-right font-semibold">Safety notes</th>
											<th className="py-2 pr-3 text-right font-semibold">Stage updates</th>
											<th className="py-2 text-right font-semibold">Criteria met</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-slate-100 tabular-nums">
										{[...data.weekly_activity].reverse().map((w) => (
											<tr key={w.week_start}>
												<td className="py-2 pr-3 text-slate-800">{weekLabel(w.week_start, w.week_end)}</td>
												<td className="py-2 pr-3 text-right">{w.report_days}</td>
												<td className="py-2 pr-3 text-right">{w.approved_reports}</td>
												<td className="py-2 pr-3 text-right">{w.work_items}</td>
												<td className="py-2 pr-3 text-right">{w.issues}</td>
												<td className="py-2 pr-3 text-right">{w.safety_observations}</td>
												<td className="py-2 pr-3 text-right">{w.stage_updates}</td>
												<td className="py-2 text-right">{w.criteria_met}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						) : (
							<div className="grid gap-8 md:grid-cols-2">
								<WeeklyBars
									title="Days reported"
									unit="days"
									weeks={data.weekly_activity}
									value={(w) => w.report_days}
									max={7}
									tooltip={(w) => [
										`${plural(w.report_days, "day")} reported (${w.approved_reports} approved)`,
										`${plural(w.work_items, "work item")} completed`,
										`${plural(w.stage_updates, "confirmed stage update")}`,
									]}
								/>
								<WeeklyBars
									title="Delays and issues reported"
									unit="issues"
									weeks={data.weekly_activity}
									value={(w) => w.issues}
									max={1}
									tooltip={(w) => [
										plural(w.issues, "issue"),
										plural(w.safety_observations, "safety note"),
									]}
								/>
							</div>
						)}
					</section>

					{/* Recurring delays */}
					<section className={cardClass}>
						<h2 className="text-lg font-semibold text-slate-900">Delays and issues by cause</h2>
						<p className="text-sm text-slate-500">
							Issues from the reports, grouped by likely cause. Recurring means reported on more than one day.
						</p>
						{data.issues.length === 0 ? (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
								No delays or issues were reported in this period.
							</p>
						) : (
							<ul className="mt-4 divide-y divide-slate-100">
								{data.issues.map((group) => {
									const open = openIssue === group.category;
									return (
										<li key={group.category} className="py-3">
											<button
												className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
												aria-expanded={open}
												onClick={() => setOpenIssue(open ? null : group.category)}>
												<span className="flex flex-wrap items-center gap-2">
													<span className="font-semibold text-slate-900">{group.label}</span>
													{group.recurring && (
														<span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
															Recurring
														</span>
													)}
													{group.recurring && group.active && (
														<span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800 ring-1 ring-red-200">
															Still happening
														</span>
													)}
												</span>
												<span className="text-sm text-slate-600">
													{plural(group.report_days, "day")} · {plural(group.weeks, "week")} · last {shortDate(group.last_seen)}
													<span className="ml-2 text-slate-400">{open ? "▲" : "▼"}</span>
												</span>
											</button>
											{open && (
												<ul className="mt-3 space-y-2 border-l-2 border-slate-200 pl-4">
													{group.examples.map((example, i) => (
														<li key={i} className="text-sm">
															<Link href={`/reports/${example.report_id}`} className="font-semibold text-blue-700 hover:text-blue-900">
																{formatDate(example.report_date)}
															</Link>
															<span className="text-slate-700"> — {example.text}</span>
														</li>
													))}
													{group.occurrences > group.examples.length && (
														<li className="text-xs text-slate-500">
															Showing the latest {group.examples.length} of {group.occurrences}.
														</li>
													)}
												</ul>
											)}
										</li>
									);
								})}
							</ul>
						)}
					</section>

					{/* Stage schedule */}
					<section className={cardClass}>
						<h2 className="text-lg font-semibold text-slate-900">Stage schedule</h2>
						<p className="text-sm text-slate-500">
							Planned dates against confirmed work.{" "}
							{flaggedStages.length > 0
								? `${plural(flaggedStages.length, "stage")} need${flaggedStages.length === 1 ? "s" : ""} attention.`
								: "Nothing is behind schedule."}
						</p>
						{data.stages.length === 0 ? (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">This project has no stages yet.</p>
						) : (
							<div className="mt-4 overflow-x-auto">
								<table className="w-full min-w-[680px] text-left text-sm">
									<thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
										<tr>
											<th className="py-2 pr-3 font-semibold">Stage</th>
											<th className="py-2 pr-3 font-semibold">Schedule</th>
											<th className="py-2 pr-3 font-semibold">Planned</th>
											<th className="py-2 pr-3 font-semibold">Progress</th>
											<th className="py-2 font-semibold">Confirmed work</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-slate-100">
										{data.stages.map((stage) => {
											const health = HEALTH[stage.health];
											return (
												<tr key={stage.id} className="align-top">
													<td className="py-2.5 pr-3 font-medium text-slate-900">
														{stage.sequence}. {stage.name}
													</td>
													<td className="py-2.5 pr-3">
														<span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${health.className}`}>
															{health.label}
															{stage.days_late > 0 && ` · ${plural(stage.days_late, "day")}`}
														</span>
													</td>
													<td className="py-2.5 pr-3 text-slate-600">
														{stage.planned_start_date || stage.planned_end_date
															? `${stage.planned_start_date ? shortDate(stage.planned_start_date) : "?"} – ${stage.planned_end_date ? shortDate(stage.planned_end_date) : "?"}`
															: "—"}
													</td>
													<td className="py-2.5 pr-3">
														<div className="flex items-center gap-2">
															<div className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
																<div className="h-full rounded-full bg-blue-600" style={{ width: `${stage.progress_percent}%` }} />
															</div>
															<span className="tabular-nums text-slate-700">{stage.progress_percent}%</span>
														</div>
													</td>
													<td className="py-2.5 text-slate-600">
														{stage.evidence_days === 0
															? "None in this period"
															: `${plural(stage.evidence_days, "day")}, last ${shortDate(stage.last_evidence!)}`}
													</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						)}
					</section>

					{/* Activity tracking */}
					<section className={cardClass}>
						<h2 className="text-lg font-semibold text-slate-900">Planned activities</h2>
						<p className="text-sm text-slate-500">
							Each stage&apos;s planned activities against the work reported in this period.{" "}
							<strong className="font-semibold text-slate-700">Confirmed</strong> days come from stage suggestions a
							reviewer confirmed; <strong className="font-semibold text-slate-700">mentioned</strong> days are work items
							whose wording matches the activity.
						</p>
						{data.activities.stages.every((st) => st.activities_total === 0) ? (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
								No stage has planned activities. Add them to the stages on the project page.
							</p>
						) : (
							<div className="mt-4 space-y-2">
								{data.activities.stages
									.filter((st) => st.activities_total > 0)
									.map((st) => {
										const coverage = Math.round((100 * st.activities_seen) / st.activities_total);
										return (
											<details
												key={st.id}
												open={st.status === "in_progress"}
												className="group rounded-xl border border-slate-200 open:bg-slate-50/40">
												<summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 px-4 py-3">
													<span className="font-medium text-slate-900">
														{st.sequence}. {st.name}
														{st.status === "completed" && (
															<span className="ml-2 text-xs font-semibold text-emerald-700">Stage completed</span>
														)}
													</span>
													<span className="flex items-center gap-2 text-sm text-slate-600">
														<span className="h-2 w-20 overflow-hidden rounded-full bg-slate-100">
															<span className="block h-full rounded-full bg-blue-600" style={{ width: `${coverage}%` }} />
														</span>
														<span className="tabular-nums">
															{st.activities_seen} of {st.activities_total} seen
														</span>
														<span className="text-slate-400 group-open:rotate-180">▼</span>
													</span>
												</summary>
												<ul className="divide-y divide-slate-100 border-t border-slate-200 px-4">
													{st.activities.map((a) => {
														const state = ACTIVITY_STATE[a.state];
														return (
															<li key={a.activity} className="py-2.5 text-sm">
																<div className="flex flex-wrap items-center justify-between gap-2">
																	<span className="text-slate-800">{a.activity}</span>
																	<span className="flex flex-wrap items-center gap-2">
																		{a.days > 0 && (
																			<span className="text-xs text-slate-500">
																				{a.confirmed_days > 0 && `${a.confirmed_days} confirmed · `}
																				{plural(a.mentioned_days, "day")} mentioned · last {shortDate(a.last_seen!)}
																			</span>
																		)}
																		<span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${state.className}`}>
																			{state.label}
																		</span>
																	</span>
																</div>
																{a.examples.length > 0 && (
																	<ul className="mt-1 space-y-0.5 pl-3 text-xs text-slate-500">
																		{a.examples.map((ex, i) => (
																			<li key={i}>
																				<Link href={`/reports/${ex.report_id}`} className="font-semibold text-blue-700 hover:text-blue-900">
																					{shortDate(ex.report_date)}
																				</Link>{" "}
																				{ex.text}
																			</li>
																		))}
																	</ul>
																)}
															</li>
														);
													})}
												</ul>
											</details>
										);
									})}
							</div>
						)}

						{data.activities.unmatched_count > 0 && (
							<details className="mt-4 rounded-xl border border-amber-200 bg-amber-50/40">
								<summary className="cursor-pointer list-none px-4 py-3 text-sm">
									<span className="font-semibold text-slate-900">Work not matched to a planned activity</span>{" "}
									<span className="text-slate-600">
										· {data.activities.unmatched_count} of {plural(data.activities.work_items, "work item")}. Could be
										extra work, a variation, or an activity missing from the plan.
									</span>
								</summary>
								<ul className="space-y-1 border-t border-amber-200 px-4 py-3 text-sm">
									{data.activities.unmatched_work.map((ex, i) => (
										<li key={i}>
											<Link href={`/reports/${ex.report_id}`} className="font-semibold text-blue-700 hover:text-blue-900">
												{shortDate(ex.report_date)}
											</Link>
											<span className="text-slate-700"> — {ex.text}</span>
										</li>
									))}
									{data.activities.unmatched_count > data.activities.unmatched_work.length && (
										<li className="text-xs text-slate-500">
											Showing the latest {data.activities.unmatched_work.length}.
										</li>
									)}
								</ul>
							</details>
						)}
					</section>

					{/* Weekly summary */}
					<section className={cardClass}>
						<div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
							<div>
								<h2 className="text-lg font-semibold text-slate-900">Weekly summary</h2>
								<p className="text-sm text-slate-500">An AI-written summary of a week&apos;s daily reports, for the client or the team.</p>
							</div>
							{reportedWeeks.length > 0 && (
								<div className="flex flex-wrap items-center gap-2">
									<select
										className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm"
										value={summaryWeek}
										onChange={(e) => {
											setSummaryWeek(e.target.value);
											setSummaryError("");
										}}>
										{reportedWeeks.map((w) => (
											<option key={w.week_start} value={w.week_start}>
												{weekLabel(w.week_start, w.week_end)} ({plural(w.report_days, "report")})
												{w.has_summary ? " ✓" : ""}
											</option>
										))}
									</select>
									<button className={btnPrimary} disabled={generating || !summaryWeek} onClick={generateSummary}>
										{generating ? "Writing…" : selectedSummary ? "Rewrite" : "Write summary"}
									</button>
								</div>
							)}
						</div>

						{summaryError && <div className={`mt-4 ${errorBox}`}>{summaryError}</div>}

						{reportedWeeks.length === 0 ? (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
								No daily reports in this period, so there is nothing to summarise.
							</p>
						) : selectedSummary ? (
							<article className="mt-5 space-y-4">
								<p className="text-sm leading-relaxed text-slate-800">{selectedSummary.content.summary}</p>
								<div className="grid gap-5 md:grid-cols-2">
									<SummaryList title="Progress" items={selectedSummary.content.progress} />
									<SummaryList title="Issues" items={selectedSummary.content.issues} />
									<SummaryList title="Risks" items={selectedSummary.content.risks} />
									<SummaryList title="Focus next week" items={selectedSummary.content.next_week_focus} />
								</div>
								<p className="text-xs text-slate-500">
									Written from {plural(selectedSummary.report_count, "daily report")}
									{selectedSummary.generated_by ? ` for ${selectedSummary.generated_by}` : ""} on{" "}
									{formatDate(selectedSummary.updated_at)}. Rewrite it if reports for this week changed since.
								</p>
							</article>
						) : (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
								No summary for this week yet. Choose <strong>Write summary</strong> to create one.
							</p>
						)}
					</section>
				</>
			)}
		</main>
	);
}
