"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { apiJson } from "./components/api";
import { ROLE_LABELS, useAuth } from "./components/auth";

type NavLink = { href: string; label: string; show: boolean };

export default function NavBar() {
	const pathname = usePathname();
	const { user, can, logout } = useAuth();
	const [alerts, setAlerts] = useState(0);
	const [menuOpen, setMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);

	// Refresh the action count on navigation and every few minutes.
	useEffect(() => {
		if (!user) return;
		let cancelled = false;

		const load = () =>
			apiJson<{ severity: string }[]>("/api/v1/notifications")
				.then((items) => {
					if (!cancelled) setAlerts(items.filter((item) => item.severity !== "info").length);
				})
				.catch(() => {});

		load();
		const timer = window.setInterval(load, 5 * 60 * 1000);
		return () => {
			cancelled = true;
			window.clearInterval(timer);
		};
	}, [user, pathname]);

	useEffect(() => {
		if (!menuOpen) return;
		const close = (event: MouseEvent) => {
			if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
		};
		document.addEventListener("mousedown", close);
		return () => document.removeEventListener("mousedown", close);
	}, [menuOpen]);

	useEffect(() => setMenuOpen(false), [pathname]);

	if (!user || pathname === "/login") return null;

	const links: NavLink[] = [
		{ href: "/", label: "Dashboard", show: true },
		{ href: "/projects", label: "Projects", show: true },
		{ href: "/portfolio", label: "Portfolio", show: can.readReports },
		{ href: "/materials", label: "Materials", show: can.manageMaterials },
		{ href: "/admin/templates", label: "Templates", show: can.manageTemplates },
		{ href: "/admin/clients", label: "Clients", show: can.manageClients },
		{ href: "/admin/users", label: "People", show: can.manageUsers },
		{ href: "/admin/digest", label: "Daily email", show: can.manageDigest },
	];

	const isActive = (href: string) =>
		href === "/"
			? pathname === "/"
			: pathname === href ||
				pathname.startsWith(`${href}/`) ||
				(href === "/projects" && pathname.startsWith("/reports/"));

	const initials = user.full_name
		.split(/\s+/)
		.map((part) => part[0])
		.join("")
		.slice(0, 2)
		.toUpperCase();

	return (
		<header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur">
			<nav
				className="mx-auto flex w-[calc(100%-40px)] max-w-[1000px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
				aria-label="Main">
				<Link className="font-bold no-underline" href="/">
					🏗️ Site Reporter
				</Link>

				<div className="flex flex-wrap items-center gap-1">
					{links
						.filter((link) => link.show)
						.map((link) => (
							<Link
								key={link.href}
								href={link.href}
								className={
									isActive(link.href)
										? "rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white no-underline"
										: "rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 no-underline hover:bg-slate-100"
								}
								aria-current={isActive(link.href) ? "page" : undefined}>
								{link.label}
							</Link>
						))}

					<Link
						href="/notifications"
						className={`relative ml-1 rounded-lg px-3 py-2 text-sm no-underline hover:bg-slate-100 ${
							isActive("/notifications") ? "bg-slate-100" : ""
						}`}
						aria-label={`Notifications${alerts ? `, ${alerts} need action` : ""}`}
						title="Notifications">
						🔔
						{alerts > 0 && (
							<span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">
								{alerts > 99 ? "99+" : alerts}
							</span>
						)}
					</Link>

					<div className="relative ml-1" ref={menuRef}>
						<button
							type="button"
							className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-100"
							aria-haspopup="menu"
							aria-expanded={menuOpen}
							onClick={() => setMenuOpen((open) => !open)}>
							<span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">
								{initials}
							</span>
							<span className="hidden text-left leading-tight sm:block">
								<span className="block text-sm font-semibold text-slate-900">{user.full_name}</span>
								<span className="block text-xs text-slate-500">{ROLE_LABELS[user.role]}</span>
							</span>
						</button>

						{menuOpen && (
							<div
								role="menu"
								className="absolute right-0 mt-1 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
								<div className="border-b border-slate-100 px-4 py-2 text-xs text-slate-500">
									{user.email}
								</div>
								<Link
									role="menuitem"
									href="/account"
									className="block px-4 py-2 text-sm text-slate-700 no-underline hover:bg-slate-50">
									My account
								</Link>
								{can.isSuperAdmin && (
									<a
										role="menuitem"
										href={`${process.env.NEXT_PUBLIC_API_URL ?? ""}/docs`}
										target="_blank"
										rel="noreferrer"
										className="block px-4 py-2 text-sm text-slate-700 no-underline hover:bg-slate-50">
										API docs ↗
									</a>
								)}
								<button
									role="menuitem"
									type="button"
									className="block w-full px-4 py-2 text-left text-sm text-red-700 hover:bg-red-50"
									onClick={logout}>
									Sign out
								</button>
							</div>
						)}
					</div>
				</div>
			</nav>
		</header>
	);
}
