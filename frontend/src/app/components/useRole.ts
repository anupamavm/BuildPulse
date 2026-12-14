"use client";

import { useAuth } from "./auth";

/**
 * Report workflow view of the signed-in user.
 *
 * "admin" means the user approves reports; "supervisor" means they write
 * them. A super admin can do both, so the report page also checks `can`.
 */
export type Role = "supervisor" | "admin";

export function useRole() {
	const { user, can } = useAuth();
	const role: Role = can.approveReports && !can.writeReports ? "admin" : "supervisor";

	return {
		role,
		name: user?.full_name ?? "",
		can,
		// Names come from the account now; kept so older callers compile.
		setName: (_: string) => {},
	};
}
