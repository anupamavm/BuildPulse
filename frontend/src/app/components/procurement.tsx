"use client";

import { useEffect, useState } from "react";

import AiTextField from "./AiTextField";
import { apiJson } from "./api";
import { btnPrimary, btnSecondary, errorBox, formatDate, inputClass, labelClass } from "./ui";

export type Vendor = {
	id: number;
	name: string;
	contact_person: string | null;
	email: string | null;
	phone: string | null;
	address: string | null;
	notes: string | null;
	is_active: boolean;
};

export type Material = {
	id: number;
	name: string;
	unit: string;
	lead_time_days: number;
	default_vendor_id: number | null;
	default_vendor: Vendor | null;
	notes: string | null;
	is_active: boolean;
};

export type Urgency = "overdue" | "due_soon" | "scheduled" | "unscheduled" | "late_delivery" | "done";

export type MaterialOrder = {
	id: number;
	project_id: number;
	project_name: string | null;
	project_code: string | null;
	stage_id: number | null;
	stage_name: string | null;
	material_id: number;
	material_name: string;
	unit: string;
	quantity: number;
	vendor_id: number | null;
	vendor: { id: number; name: string; email: string | null; contact_person: string | null; phone: string | null } | null;
	needed_by: string | null;
	needed_on_site: string | null;
	lead_time_days: number;
	lead_time_override: number | null;
	order_by: string | null;
	urgency: Urgency;
	status: "planned" | "ordered" | "delivered" | "cancelled";
	notes: string | null;
	ordered_at: string | null;
	delivered_at: string | null;
	last_email_at: string | null;
};

export const URGENCY_STYLES: Record<Urgency, { label: string; className: string }> = {
	overdue: { label: "Order now — late", className: "bg-red-100 text-red-800" },
	due_soon: { label: "Order soon", className: "bg-amber-100 text-amber-800" },
	scheduled: { label: "Scheduled", className: "bg-slate-100 text-slate-700" },
	unscheduled: { label: "No date", className: "bg-slate-100 text-slate-500" },
	late_delivery: { label: "Delivery late", className: "bg-red-100 text-red-800" },
	done: { label: "", className: "" },
};

export const STATUS_STYLES: Record<MaterialOrder["status"], string> = {
	planned: "bg-blue-50 text-blue-800",
	ordered: "bg-indigo-100 text-indigo-800",
	delivered: "bg-emerald-100 text-emerald-800",
	cancelled: "bg-slate-100 text-slate-500 line-through",
};

export function OrderBadges({ order }: { order: MaterialOrder }) {
	const urgency = URGENCY_STYLES[order.urgency];
	return (
		<span className="flex flex-wrap gap-1.5">
			<span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLES[order.status]}`}>{order.status}</span>
			{urgency.label && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${urgency.className}`}>{urgency.label}</span>}
		</span>
	);
}

export function orderTiming(order: MaterialOrder) {
	if (order.status === "ordered") {
		return `Ordered ${formatDate(order.ordered_at)} · needed ${formatDate(order.needed_on_site)}`;
	}
	if (order.status === "delivered") return `Delivered ${formatDate(order.delivered_at)}`;
	if (!order.order_by) return `Needs a date · lead time ${order.lead_time_days} days`;
	return `Order by ${formatDate(order.order_by)} · on site ${formatDate(order.needed_on_site)} · ${order.lead_time_days}-day lead time`;
}

type Draft = { to: string; cc: string; subject: string; body: string; mail_configured: boolean; vendor_has_email: boolean };

/** Compose and send the order email to the vendor from inside the app. */
export function OrderEmailDialog({
	order,
	onClose,
	onSent,
}: {
	order: MaterialOrder;
	onClose: () => void;
	onSent: (order: MaterialOrder) => void;
}) {
	const [draft, setDraft] = useState<Draft | null>(null);
	const [markOrdered, setMarkOrdered] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	useEffect(() => {
		apiJson<{ to: string[]; cc: string[]; subject: string; body: string; mail_configured: boolean; vendor_has_email: boolean }>(
			`/api/v1/material-orders/${order.id}/email-draft`,
		)
			.then((data) => setDraft({ ...data, to: data.to.join(", "), cc: data.cc.join(", ") }))
			.catch((err) => setError(err instanceof Error ? err.message : "Could not prepare the email."));
	}, [order.id]);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [onClose]);

	const split = (value: string) => value.split(/[,;\s]+/).map((item) => item.trim()).filter(Boolean);

	async function send() {
		if (!draft) return;
		setBusy(true);
		setError("");
		try {
			const updated = await apiJson<MaterialOrder>(`/api/v1/material-orders/${order.id}/send-email`, {
				method: "POST",
				body: JSON.stringify({ to: split(draft.to), cc: split(draft.cc), subject: draft.subject, body: draft.body, mark_ordered: markOrdered }),
			});
			onSent(updated);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not send the email.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="fixed inset-0 z-30 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="order-email-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
			<div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6">
				<div className="flex items-start justify-between gap-3">
					<div>
						<h2 id="order-email-title" className="text-lg font-semibold">Email order to vendor</h2>
						<p className="text-sm text-slate-500">
							{order.quantity} {order.unit} {order.material_name} · {order.project_name}
						</p>
					</div>
					<button type="button" className="text-2xl leading-none text-slate-400 hover:text-slate-700" aria-label="Close" onClick={onClose}>×</button>
				</div>

				{error && <div className={`${errorBox} mt-4`} role="alert">{error}</div>}

				{!draft ? (
					!error && <p className="mt-6 text-sm text-slate-500">Preparing the email…</p>
				) : (
					<div className="mt-4 space-y-4">
						{!draft.mail_configured && (
							<div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
								Email isn&apos;t set up on the server (SMTP_HOST / MAIL_FROM in .env), so sending will fail.
							</div>
						)}
						{!draft.vendor_has_email && (
							<div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
								This vendor has no email address saved. Type one below, or add it on the Materials → Vendors page.
							</div>
						)}
						<label className={`block ${labelClass}`}>
							To
							<input className={inputClass} value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} placeholder="vendor@example.com" />
						</label>
						<label className={`block ${labelClass}`}>
							Cc <span className="font-normal text-slate-400">(optional, comma-separated)</span>
							<input className={inputClass} value={draft.cc} onChange={(e) => setDraft({ ...draft, cc: e.target.value })} />
						</label>
						<label className={`block ${labelClass}`}>
							Subject
							<input className={inputClass} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} />
						</label>
						<div className={labelClass}>
							<span>Message</span>
							<AiTextField value={draft.body} onChange={(body) => setDraft({ ...draft, body })} field="Purchase order email to a construction materials vendor" context={`Order: ${order.quantity} ${order.unit} ${order.material_name} for project ${order.project_name}`} rows={12} ariaLabel="Email message" />
							<span className="block text-xs font-normal text-slate-500">Vendor replies go to your email address.</span>
						</div>
						<label className="flex items-center gap-2 text-sm text-slate-700">
							<input type="checkbox" className="h-4 w-4 accent-blue-700" checked={markOrdered} onChange={(e) => setMarkOrdered(e.target.checked)} />
							Mark as ordered once sent
						</label>
						<div className="flex flex-wrap gap-2">
							<button type="button" className={btnPrimary} disabled={busy || split(draft.to).length === 0} onClick={send}>{busy ? "Sending…" : "Send email"}</button>
							<button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}
