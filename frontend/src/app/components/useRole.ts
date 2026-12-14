"use client";

import { useAuth } from "./auth";

/**
 * Report workflow view of the signed-in user.
 *
 * "admin" means the user only approves reports; "supervisor" means they
 * write them. Admins and the super admin do both, so pages check `can`.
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
