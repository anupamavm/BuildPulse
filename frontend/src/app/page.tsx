"use client";

import Link from "next/link";

import { ROLE_LABELS, useAuth } from "./components/auth";
import NotificationList, { useNotifications } from "./components/NotificationList";
import { pageClass } from "./components/ui";

type Shortcut = { href: string; title: string; text: string };

export default function Dashboard() {
	const { user, can } = useAuth();
	const { items, error } = useNotifications();

	if (!user) return null;

	const shortcuts: Shortcut[] = [
		{
			href: "/projects",
			title: "Projects",
			text: can.createProjects
				? "Open a project or create one from a template."
				: "See the projects you're assigned to, their progress and next steps.",
		},
		...(can.readReports
			? [{ href: "/portfolio", title: "Portfolio", text: "Every active project's health: schedule, reporting, approvals and delays." }]
			: []),
		...(can.manageMaterials
			? [{ href: "/materials", title: "Materials & vendors", text: "Lead times, vendor contacts and the order schedule." }]
			: []),
		...(can.manageTemplates
			? [{ href: "/admin/templates", title: "Templates", text: "Starting plans for new construction and renovation projects." }]
			: []),
		...(can.manageUsers
			? [{ href: "/admin/users", title: "People", text: can.manageAdmins ? "Admins, supervisors and employees." : "Supervisors and employees." }]
			: []),
		...(can.manageClients ? [{ href: "/admin/clients", title: "Clients", text: "Client companies and contacts." }] : []),
	];

	const urgent = items?.filter((item) => item.severity !== "info").length ?? 0;

	return (
		<main className={pageClass}>
			<div className="text-xs font-bold tracking-[0.12em] text-slate-500">{ROLE_LABELS[user.role].toUpperCase()}</div>
			<h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
				Hello, {user.full_name.split(" ")[0]}
			</h1>
			<p className="mt-2 text-sm text-slate-500">
				{items === null
					? "Checking what needs doing…"
					: urgent
						? `${urgent} item${urgent === 1 ? "" : "s"} need${urgent === 1 ? "s" : ""} your attention.`
						: "You're all caught up."}
			</p>

			<section className="mt-6">
				<div className="mb-3 flex items-center justify-between">
					<h2 className="text-lg font-semibold">Next steps</h2>
					{items && items.length > 6 && <Link href="/notifications" className="text-sm font-semibold">See all {items.length} →</Link>}
				</div>
				<NotificationList items={items} error={error} limit={6} />
			</section>

			<section className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
				{shortcuts.map((shortcut) => (
					<Link key={shortcut.href} href={shortcut.href} className="rounded-2xl border border-slate-200 bg-white p-5 text-inherit no-underline transition hover:border-blue-300 hover:shadow-sm">
						<h3 className="font-semibold text-slate-900">{shortcut.title} →</h3>
						<p className="mt-1 text-sm text-slate-500">{shortcut.text}</p>
					</Link>
				))}
			</section>
		</main>
	);
}
