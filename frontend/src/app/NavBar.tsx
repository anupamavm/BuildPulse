"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
	{ href: "/", label: "Dashboard" },
	{ href: "/projects", label: "Projects" },
];

export default function NavBar() {
	const pathname = usePathname();

	const isActive = (href: string) =>
		href === "/"
			? pathname === "/"
			: pathname === href ||
				pathname.startsWith(`${href}/`) ||
				// Report pages belong to a project.
				(href === "/projects" && pathname.startsWith("/reports/"));

	return (
		<header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
			<nav
				className="mx-auto flex w-[calc(100%-40px)] max-w-[1000px] items-center justify-between gap-4 py-3 max-sm:flex-col max-sm:items-start max-sm:gap-1"
				aria-label="Main">
				<Link
					className="font-bold no-underline"
					href="/">
					🏗️ Site Reporter
				</Link>

				<div className="flex items-center gap-1.5">
					{LINKS.map((link) => (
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

					<a
						className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 no-underline hover:bg-slate-100"
						href={`${process.env.NEXT_PUBLIC_API_URL ?? ""}/docs`}
						target="_blank"
						rel="noreferrer">
						API Docs ↗
					</a>
				</div>
			</nav>
		</header>
	);
}
