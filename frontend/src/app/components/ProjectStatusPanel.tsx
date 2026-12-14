"use client";

import { useEffect, useState } from "react";

import { apiJson } from "./api";
import { formatDate } from "./ui";

type StageInfo = {
	id: number;
	name: string;
	status: string;
	description: string | null;
	planned_start_date: string | null;
	planned_end_date: string | null;
	activities: string[];
	remaining_criteria: string[];
	progress_percent: number;
};

type Overview = {
	progress_percent: number;
	stages_completed: number;
	stages_total: number;
	current_stages: StageInfo[];
	next_stages: StageInfo[];
	latest_next_steps: { report_date: string; items: string[] } | null;
};

/** Where the project stands and what the team does next. */
export default function ProjectStatusPanel({ projectId, refreshKey }: { projectId: number; refreshKey?: unknown }) {
	const [overview, setOverview] = useState<Overview | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		apiJson<Overview>(`/api/v1/projects/${projectId}/overview`)
			.then(setOverview)
			.catch((err) => setError(err instanceof Error ? err.message : "Could not load the status."));
	}, [projectId, refreshKey]);

	if (error) return null;
	if (!overview) return <div className="h-32 animate-pulse rounded-2xl bg-slate-100" />;

	const nothingStarted = overview.current_stages.length === 0;

	return (
		<section className="rounded-2xl border border-blue-100 bg-gradient-to-b from-blue-50/60 to-white p-5 sm:p-6" aria-labelledby="status-heading">
			<div className="flex flex-wrap items-end justify-between gap-3">
				<div>
					<p className="text-xs font-bold tracking-[0.12em] text-blue-800">STATUS &amp; NEXT STEPS</p>
					<h2 id="status-heading" className="mt-1 text-xl font-bold text-slate-900">
						{overview.progress_percent}% complete · {overview.stages_completed} of {overview.stages_total} stages done
					</h2>
				</div>
			</div>
			<div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuenow={overview.progress_percent} aria-valuemin={0} aria-valuemax={100}>
				<div className="h-full rounded-full bg-blue-600 transition-all" style={{ width: `${overview.progress_percent}%` }} />
			</div>

			<div className="mt-5 grid gap-5 md:grid-cols-2">
				<div>
					<h3 className="text-sm font-semibold text-slate-900">{nothingStarted ? "Up next" : "Working on now"}</h3>
					<ul className="mt-2 space-y-3">
						{(nothingStarted ? overview.next_stages.slice(0, 1) : overview.current_stages).map((stage) => (
							<li key={stage.id} className="rounded-xl border border-slate-200 bg-white p-3">
								<div className="flex items-center justify-between gap-2">
									<strong className="text-sm">{stage.name}</strong>
									<span className="text-xs text-slate-500">{stage.progress_percent}%</span>
								</div>
								{stage.planned_end_date && (
									<p className="text-xs text-slate-500">
										{stage.status === "planned" && stage.planned_start_date ? `Starts ${formatDate(stage.planned_start_date)} · ` : ""}
										Due {formatDate(stage.planned_end_date)}
									</p>
								)}
								{stage.remaining_criteria.length > 0 && (
									<>
										<p className="mt-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Still to finish</p>
										<ul className="mt-1 space-y-0.5 text-sm text-slate-700">
											{stage.remaining_criteria.map((item) => <li key={item}>☐ {item}</li>)}
										</ul>
									</>
								)}
								{stage.remaining_criteria.length === 0 && stage.activities.length > 0 && (
									<ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
										{stage.activities.slice(0, 5).map((item) => <li key={item}>{item}</li>)}
									</ul>
								)}
							</li>
						))}
						{nothingStarted && overview.next_stages.length === 0 && (
							<li className="text-sm text-slate-500">All stages are complete.</li>
						)}
					</ul>
				</div>

				<div className="space-y-4">
					{overview.latest_next_steps && overview.latest_next_steps.items.length > 0 && (
						<div>
							<h3 className="text-sm font-semibold text-slate-900">
								Next steps from the {formatDate(overview.latest_next_steps.report_date)} site report
							</h3>
							<ul className="mt-2 space-y-1 text-sm text-slate-700">
								{overview.latest_next_steps.items.map((item) => <li key={item}>→ {item}</li>)}
							</ul>
						</div>
					)}
					{!nothingStarted && overview.next_stages.length > 0 && (
						<div>
							<h3 className="text-sm font-semibold text-slate-900">Coming up</h3>
							<ul className="mt-2 space-y-1 text-sm text-slate-700">
								{overview.next_stages.map((stage) => (
									<li key={stage.id}>
										{stage.name}
										{stage.planned_start_date && <span className="text-slate-500"> · from {formatDate(stage.planned_start_date)}</span>}
									</li>
								))}
							</ul>
						</div>
					)}
				</div>
			</div>
		</section>
	);
}
