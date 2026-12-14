"use client";

import { useMemo, useState } from "react";

import NotificationList, { Notification, useNotifications } from "../components/NotificationList";
import { pageClass } from "../components/ui";

const FILTERS: { id: Notification["kind"] | "all"; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "order", label: "Orders" },
	{ id: "delivery", label: "Deliveries" },
	{ id: "report", label: "Reports" },
	{ id: "stage", label: "Schedule" },
];

export default function NotificationsPage() {
	const { items, error } = useNotifications();
	const [filter, setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");

	const filtered = useMemo(
		() => items && items.filter((item) => filter === "all" || item.kind === filter),
		[items, filter],
	);

	const kinds = new Set(items?.map((item) => item.kind));

	return (
		<main className={`${pageClass} max-w-[760px]`}>
			<h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
			<p className="mt-1 text-sm text-slate-500">
				What needs doing across your projects. Items clear themselves once the work is done.
			</p>

			<div className="mt-5 flex flex-wrap gap-2">
				{FILTERS.filter((item) => item.id === "all" || kinds.has(item.id)).map((item) => (
					<button
						key={item.id}
						type="button"
						onClick={() => setFilter(item.id)}
						className={`rounded-full px-3 py-1.5 text-sm font-semibold ${filter === item.id ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"}`}>
						{item.label}
					</button>
				))}
			</div>

			<div className="mt-4">
				<NotificationList items={filtered} error={error} />
			</div>
		</main>
	);
}
