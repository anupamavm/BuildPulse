"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

import { apiJson } from "../components/api";
import { RequirePermission, useAuth } from "../components/auth";
import { cardClass, errorBox, formatDate, inputClass, pageClass } from "../components/ui";

type Health = "at_risk" | "watch" | "on_track";

type ProjectRow = {
	id: number;
	name: string;
	code: string;
	client_name: string;
	location: string;
	status: "active" | "on_hold";
	expected_completion_date: string | null;
	progress_percent: number;
	time_elapsed_percent: number | null;
	behind_points: number | null;
	current_stages: string[];
	last_report_date: string | null;
	days_since_last_report: number | null;
	report_days_last_7: number;
	reports_awaiting_approval: number;
	overdue_stages: number;
	late_start_stages: number;
	stalled_stages: number;
	active_recurring_delays: string[];
	health: Health;
	reasons: string[];
};

type Portfolio = {
	today: string;
	window_days: number;
	totals: {
		projects: number;
		at_risk: number;
		watch: number;
		on_track: number;
		reports_awaiting_approval: number;
		not_reporting: number;
		overdue_stages: number;
	};
	delay_causes: { category: string; label: string; projects: number; report_days: number }[];
	projects: ProjectRow[];
};

// Status colours always come with a text label, never colour alone.
const HEALTH: Record<Health, { label: string; className: string }> = {
	at_risk: { label: "At risk", className: "bg-red-50 text-red-800 ring-red-200" },
	watch: { label: "Watch", className: "bg-amber-50 text-amber-800 ring-amber-200" },
	on_track: { label: "On track", className: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
};

const FILTERS: { key: Health | "all"; label: string }[] = [
	{ key: "all", label: "All" },
	{ key: "at_risk", label: "At risk" },
	{ key: "watch", label: "Watch" },
	{ key: "on_track", label: "On track" },
];

function plural(n: number, word: string) {
	return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function lastReport(row: ProjectRow) {
	if (row.days_since_last_report === null) return "No reports yet";
	if (row.days_since_last_report === 0) return "Today";
	if (row.days_since_last_report === 1) return "Yesterday";
	return `${row.days_since_last_report} days ago`;
}

function Tile({ label, value, note, tone = "default" }: { label: string; value: number; note: string; tone?: "default" | "warn" | "bad" }) {
	const valueClass = tone === "bad" && value ? "text-red-700" : tone === "warn" && value ? "text-amber-700" : "text-slate-900";
	return (
		<div className="rounded-xl border border-slate-200 bg-white p-4">
			<p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
			<p className={`mt-1 text-2xl font-bold tabular-nums ${valueClass}`}>{value}</p>
			<p className="mt-0.5 text-xs text-slate-500">{note}</p>
		</div>
	);
}

/** Progress fill with a tick where planned time used stands. */
function ProgressVsTime({ row }: { row: ProjectRow }) {
	const label =
		row.time_elapsed_percent === null
			? `${row.progress_percent}% done · no completion date`
			: `${row.progress_percent}% done · ${row.time_elapsed_percent}% of time used`;
	return (
		<div className="min-w-36" title={label}>
			<div className="relative h-2 rounded-full bg-slate-100">
				<div className="h-full rounded-full bg-blue-600" style={{ width: `${row.progress_percent}%` }} />
				{row.time_elapsed_percent !== null && (
					<div
						className="absolute -top-1 h-4 w-0.5 rounded bg-slate-800 ring-2 ring-white"
						style={{ left: `calc(${row.time_elapsed_percent}% - 1px)` }}
						aria-hidden
					/>
				)}
			</div>
			<p className="mt-1.5 text-xs tabular-nums text-slate-600">{label}</p>
		</div>
	);
}

export default function PortfolioPage() {
	const { can } = useAuth();
	const [data, setData] = useState<Portfolio | null>(null);
	const [error, setError] = useState("");
	const [loading, setLoading] = useState(true);
	const [filter, setFilter] = useState<Health | "all">("all");
	const [search, setSearch] = useState("");

	const load = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			setData(await apiJson<Portfolio>("/api/v1/portfolio"));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load the portfolio.");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (can.readReports) load();
	}, [load, can.readReports]);

	const rows = useMemo(() => {
		const term = search.trim().toLowerCase();
		return (data?.projects ?? []).filter(
			(row) =>
				(filter === "all" || row.health === filter) &&
				(!term || `${row.name} ${row.code} ${row.client_name} ${row.location}`.toLowerCase().includes(term)),
		);
	}, [data, filter, search]);

	if (!can.readReports) {
		return <RequirePermission allowed={false}>{null}</RequirePermission>;
	}

	const t = data?.totals;
	const maxCause = Math.max(1, ...(data?.delay_causes ?? []).map((c) => c.projects));

	return (
		<main className={`${pageClass} max-w-[1200px] space-y-6`}>
			<header>
				<p className="text-xs font-bold tracking-[0.12em] text-slate-500">PORTFOLIO</p>
				<h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900">All projects at a glance</h1>
				<p className="mt-1 text-sm text-slate-600">
					Active and on-hold projects{can.approveReports ? "" : " you're on"}. Delays and stalled work are from the last{" "}
					{data?.window_days ?? 28} days.
				</p>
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
					<div className="h-72 animate-pulse rounded-2xl bg-slate-200" />
				</div>
			)}

			{data && t && (
				<>
					<section className="grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Totals">
						<Tile label="Projects" value={t.projects} note={`${t.on_track} on track`} />
						<Tile label="At risk" value={t.at_risk} note={`${t.watch} more to watch`} tone="bad" />
						<Tile label="Awaiting approval" value={t.reports_awaiting_approval} note="Submitted daily reports" tone="warn" />
						<Tile
							label="Not reporting"
							value={t.not_reporting}
							note="Active, no report in 3+ days"
							tone="warn"
						/>
					</section>

					<section className={cardClass}>
						<div className="mb-4 flex flex-col justify-between gap-3 md:flex-row md:items-center">
							<div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by health">
								{FILTERS.map((f) => {
									const count = f.key === "all" ? t.projects : t[f.key];
									const active = filter === f.key;
									return (
										<button
											key={f.key}
											aria-pressed={active}
											onClick={() => setFilter(f.key)}
											className={`min-h-9 rounded-full px-3.5 text-sm font-semibold transition ${
												active ? "bg-slate-900 text-white" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
											}`}>
											{f.label} <span className="tabular-nums opacity-75">{count}</span>
										</button>
									);
								})}
							</div>
							<input
								className={`${inputClass} md:max-w-64`}
								placeholder="Search projects, clients…"
								value={search}
								onChange={(e) => setSearch(e.target.value)}
								aria-label="Search projects"
							/>
						</div>

						{data.projects.length === 0 ? (
							<p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">
								No active projects yet. <Link href="/projects">Go to projects</Link>.
							</p>
						) : rows.length === 0 ? (
							<p className="rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">No projects match.</p>
						) : (
							<div className="overflow-x-auto">
								<div className="mb-2 flex items-center gap-4 text-xs text-slate-500">
									<span className="flex items-center gap-1.5">
										<span className="inline-block h-2 w-5 rounded-full bg-blue-600" /> Progress
									</span>
									<span className="flex items-center gap-1.5">
										<span className="inline-block h-3.5 w-0.5 rounded bg-slate-800" /> Planned time used
									</span>
								</div>
								<table className="w-full min-w-[900px] text-left text-sm">
									<thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
										<tr>
											<th className="py-2 pr-4 font-semibold">Project</th>
											<th className="py-2 pr-4 font-semibold">Health</th>
											<th className="py-2 pr-4 font-semibold">Progress vs time</th>
											<th className="py-2 pr-4 font-semibold">Last report</th>
											<th className="py-2 pr-4 text-right font-semibold">To approve</th>
											<th className="py-2 font-semibold">Completion</th>
										</tr>
									</thead>
									<tbody className="divide-y divide-slate-100">
										{rows.map((row) => {
											const health = HEALTH[row.health];
											return (
												<tr key={row.id} className="align-top hover:bg-slate-50/60">
													<td className="py-3 pr-4">
														<Link href={`/projects/${row.id}/insights`} className="font-semibold text-slate-900 hover:text-blue-700">
															{row.name}
														</Link>
														<p className="text-xs text-slate-500">
															{row.code} · {row.client_name}
															{row.status === "on_hold" && <span className="ml-1 font-semibold text-slate-700">· On hold</span>}
														</p>
														{row.current_stages.length > 0 && (
															<p className="mt-0.5 text-xs text-slate-600">Now: {row.current_stages.join(", ")}</p>
														)}
													</td>
													<td className="max-w-64 py-3 pr-4">
														<span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${health.className}`}>
															{health.label}
														</span>
														{row.reasons.length > 0 && (
															<ul className="mt-1 space-y-0.5 text-xs text-slate-600">
																{row.reasons.slice(0, 3).map((reason) => (
																	<li key={reason}>{reason}</li>
																))}
																{row.reasons.length > 3 && (
																	<li className="text-slate-400" title={row.reasons.slice(3).join("\n")}>
																		+{row.reasons.length - 3} more
																	</li>
																)}
															</ul>
														)}
													</td>
													<td className="py-3 pr-4">
														<ProgressVsTime row={row} />
													</td>
													<td className="py-3 pr-4">
														<p className="text-slate-800">{lastReport(row)}</p>
														<p className="text-xs text-slate-500">{row.report_days_last_7} of last 7 days</p>
													</td>
													<td className="py-3 pr-4 text-right tabular-nums">
														{row.reports_awaiting_approval > 0 ? (
															<Link href={`/projects/${row.id}/reports`} className="font-semibold text-blue-700 hover:text-blue-900">
																{row.reports_awaiting_approval}
															</Link>
														) : (
															<span className="text-slate-400">0</span>
														)}
													</td>
													<td className="py-3 text-slate-700">{formatDate(row.expected_completion_date)}</td>
												</tr>
											);
										})}
									</tbody>
								</table>
							</div>
						)}
					</section>

					<section className={cardClass}>
						<h2 className="text-lg font-semibold text-slate-900">Delay causes across projects</h2>
						<p className="text-sm text-slate-500">
							How many projects reported each kind of delay in the last {data.window_days} days. A cause on many sites
							usually needs a company-level fix (a supplier, a crew, a permit process).
						</p>
						{data.delay_causes.length === 0 ? (
							<p className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm text-slate-600">No delays reported.</p>
						) : (
							<ul className="mt-4 space-y-2.5">
								{data.delay_causes.map((cause) => (
									<li
										key={cause.category}
										className="grid grid-cols-[minmax(8rem,12rem)_1fr] items-center gap-3 text-sm"
										title={`${cause.label}: ${plural(cause.projects, "project")}, reported on ${plural(cause.report_days, "day")}`}>
										<span className="truncate text-slate-700">{cause.label}</span>
										<span className="flex items-center gap-2">
											<span
												className="h-3 rounded-r bg-blue-600"
												style={{ width: `${(cause.projects / maxCause) * 100}%`, minWidth: 4 }}
											/>
											<span className="shrink-0 text-xs tabular-nums text-slate-600">
												{plural(cause.projects, "project")} · {plural(cause.report_days, "day")}
											</span>
										</span>
									</li>
								))}
							</ul>
						)}
					</section>
				</>
			)}
		</main>
	);
}
