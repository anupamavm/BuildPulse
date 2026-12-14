"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { SESSION_EXPIRED_EVENT, apiFetch, readJson } from "./api";

export type UserRole = "super_admin" | "admin" | "supervisor" | "employee";

export type User = {
	id: number;
	email: string;
	full_name: string;
	phone: string | null;
	job_title: string | null;
	role: UserRole;
	is_active: boolean;
	must_change_password: boolean;
	receive_digest: boolean;
	last_login_at: string | null;
	created_at: string;
};

export const ROLE_LABELS: Record<UserRole, string> = {
	super_admin: "Super admin",
	admin: "Admin",
	supervisor: "Site supervisor",
	employee: "Employee",
};

/** What each role can do in the UI. The API enforces the same rules. */
export function permissionsFor(role: UserRole | undefined) {
	const manager = role === "super_admin" || role === "admin";
	return {
		isManager: manager,
		isSuperAdmin: role === "super_admin",
		manageAdmins: role === "super_admin",
		manageUsers: manager,
		manageClients: manager,
		manageTemplates: manager,
		manageMaterials: manager,
		approveReports: manager,
		createProjects: manager || role === "supervisor",
		editProjects: manager || role === "supervisor",
		writeReports: manager || role === "supervisor",
		readReports: manager || role === "supervisor",
		archiveProjects: manager,
		deleteProjects: role === "super_admin",
		manageDigest: manager,
	};
}

type AuthState = {
	user: User | null;
	loading: boolean;
	setUser: (user: User | null) => void;
	refresh: () => Promise<void>;
	logout: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

const PUBLIC_PATHS = ["/login"];

export function AuthProvider({ children }: { children: React.ReactNode }) {
	const [user, setUser] = useState<User | null>(null);
	const [loading, setLoading] = useState(true);
	const pathname = usePathname();
	const router = useRouter();
	const isPublic = PUBLIC_PATHS.includes(pathname);

	const refresh = useCallback(async () => {
		try {
			const response = await apiFetch("/api/v1/auth/me");
			setUser(response.ok ? await readJson<User>(response) : null);
		} catch {
			setUser(null);
		} finally {
			setLoading(false);
		}
	}, []);

	const logout = useCallback(async () => {
		try {
			await apiFetch("/api/v1/auth/logout", { method: "POST" });
		} finally {
			setUser(null);
			router.replace("/login");
		}
	}, [router]);

	useEffect(() => {
		refresh();
	}, [refresh]);

	useEffect(() => {
		const expired = () => setUser(null);
		window.addEventListener(SESSION_EXPIRED_EVENT, expired);
		return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
	}, []);

	useEffect(() => {
		if (loading) return;

		if (!user && !isPublic) {
			const next = pathname && pathname !== "/" ? `?next=${encodeURIComponent(pathname)}` : "";
			router.replace(`/login${next}`);
		} else if (user?.must_change_password && pathname !== "/account") {
			router.replace("/account?first=1");
		}
	}, [loading, user, isPublic, pathname, router]);

	const value = useMemo(
		() => ({ user, loading, setUser, refresh, logout }),
		[user, loading, refresh, logout],
	);

	let content: React.ReactNode = children;
	if (!isPublic && (loading || !user)) {
		content = (
			<main className="flex min-h-[60vh] items-center justify-center text-sm text-slate-500">
				Loading…
			</main>
		);
	}

	return <AuthContext.Provider value={value}>{content}</AuthContext.Provider>;
}

export function useAuth() {
	const context = useContext(AuthContext);
	if (!context) throw new Error("useAuth must be used inside AuthProvider");
	return { ...context, can: permissionsFor(context.user?.role) };
}

/** Shows a message instead of the page for users without access. */
export function RequirePermission({
	allowed,
	children,
}: {
	allowed: boolean;
	children: React.ReactNode;
}) {
	if (!allowed) {
		return (
			<main className="mx-auto mt-16 w-[calc(100%-40px)] max-w-[600px] rounded-2xl border border-slate-200 bg-white p-8 text-center">
				<h1 className="text-xl font-bold">No access</h1>
				<p className="mt-2 text-sm text-slate-600">
					Your role doesn&apos;t include this page. Ask an admin if you need it.
				</p>
			</main>
		);
	}
	return <>{children}</>;
}
