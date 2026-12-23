"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { apiJson } from "./api";
import { errorBox } from "./ui";

export type Notification = {
	id: string;
	severity: "overdue" | "warning" | "info";
	kind: "order" | "delivery" | "report" | "stage" | "project" | "client_update";
	title: string;
	detail: string;
	link: string;
	due_date: string | null;
	project_id: number | null;
	project_name: string | null;
};

const SEVERITY = {
	overdue: { dot: "bg-red-500", label: "Overdue" },
	warning: { dot: "bg-amber-500", label: "Action needed" },
	info: { dot: "bg-blue-400", label: "Coming up" },
};

const ICONS = { order: "📦", delivery: "🚚", report: "📝", stage: "🧱", project: "👷", client_update: "✉️" };

export function useNotifications() {
	const [items, setItems] = useState<Notification[] | null>(null);
	const [error, setError] = useState("");

	useEffect(() => {
		apiJson<Notification[]>("/api/v1/notifications")
			.then(setItems)
			.catch((err) => setError(err instanceof Error ? err.message : "Could not load notifications."));
	}, []);

	return { items, error };
}

export default function NotificationList({
	items,
	error,
	limit,
	emptyText = "Nothing needs your attention right now. 🎉",
}: {
	items: Notification[] | null;
	error: string;
	limit?: number;
	emptyText?: string;
}) {
	if (error) return <div className={errorBox}>{error}</div>;
	if (!items) return <p className="text-sm text-slate-500">Loading…</p>;
	if (items.length === 0) return <p className="text-sm text-slate-500">{emptyText}</p>;

	const shown = limit ? items.slice(0, limit) : items;

	return (
		<ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
			{shown.map((item) => (
				<li key={item.id}>
					<Link href={item.link} className="flex items-start gap-3 px-4 py-3 text-inherit no-underline hover:bg-slate-50">
						<span className="mt-0.5 text-lg" aria-hidden>{ICONS[item.kind]}</span>
						<span className="min-w-0 flex-1">
							<span className="flex flex-wrap items-center gap-2">
								<span className={`h-2 w-2 shrink-0 rounded-full ${SEVERITY[item.severity].dot}`} title={SEVERITY[item.severity].label} />
								<strong className="text-sm font-semibold text-slate-900">{item.title}</strong>
							</span>
							<span className="mt-0.5 block text-sm text-slate-600">{item.detail}</span>
							{item.project_name && <span className="mt-0.5 block text-xs text-slate-400">{item.project_name}</span>}
						</span>
						<span className="self-center text-slate-300" aria-hidden>›</span>
					</Link>
				</li>
			))}
		</ul>
	);
}
