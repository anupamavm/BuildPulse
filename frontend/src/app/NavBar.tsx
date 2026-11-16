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
		<header className="navbar">
			<nav
				className="navbar-inner"
				aria-label="Main">
				<Link
					className="navbar-brand"
					href="/">
					🏗️ Site Reporter
				</Link>

				<div className="navbar-links">
					{LINKS.map((link) => (
						<Link
							key={link.href}
							href={link.href}
							className={isActive(link.href) ? "active" : undefined}
							aria-current={isActive(link.href) ? "page" : undefined}>
							{link.label}
						</Link>
					))}

					<a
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
