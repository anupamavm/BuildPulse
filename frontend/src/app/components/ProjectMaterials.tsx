"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { apiJson } from "./api";
import { Material, MaterialOrder, OrderBadges, OrderEmailDialog, Vendor, orderTiming } from "./procurement";
import { btnLink, btnPrimary, btnSecondary, errorBox, inputClass, labelClass } from "./ui";

type StageOption = { id: number; name: string; planned_start_date: string | null };

const emptyForm = { material_id: "", quantity: "", stage_id: "", needed_by: "", vendor_id: "", notes: "" };

/** Materials a project needs, when to order them, and ordering by email. */
export default function ProjectMaterials({
	projectId,
	stages,
	canManage,
}: {
	projectId: number;
	stages: StageOption[];
	canManage: boolean;
}) {
	const [orders, setOrders] = useState<MaterialOrder[]>([]);
	const [materials, setMaterials] = useState<Material[]>([]);
	const [vendors, setVendors] = useState<Vendor[]>([]);
	const [loading, setLoading] = useState(true);
	const [adding, setAdding] = useState(false);
	const [form, setForm] = useState(emptyForm);
	const [emailing, setEmailing] = useState<MaterialOrder | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");

	const load = useCallback(async () => {
		try {
			setOrders(await apiJson<MaterialOrder[]>(`/api/v1/projects/${projectId}/material-orders`));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load materials.");
		} finally {
			setLoading(false);
		}
	}, [projectId]);

	useEffect(() => {
		load();
	}, [load]);

	useEffect(() => {
		if (!adding || materials.length) return;
		Promise.all([apiJson<Material[]>("/api/v1/materials"), apiJson<Vendor[]>("/api/v1/vendors")])
			.then(([materialList, vendorList]) => {
				setMaterials(materialList);
				setVendors(vendorList);
			})
			.catch((err) => setError(err instanceof Error ? err.message : "Could not load the catalog."));
	}, [adding, materials.length]);

	const material = materials.find((item) => String(item.id) === form.material_id);
	const stage = stages.find((item) => String(item.id) === form.stage_id);

	async function add(event: React.FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError("");
		try {
			await apiJson(`/api/v1/projects/${projectId}/material-orders`, {
				method: "POST",
				body: JSON.stringify({
					material_id: Number(form.material_id),
					quantity: Number(form.quantity),
					stage_id: form.stage_id ? Number(form.stage_id) : null,
					needed_by: form.needed_by || null,
					vendor_id: form.vendor_id ? Number(form.vendor_id) : null,
					notes: form.notes.trim() || null,
				}),
			});
			setForm(emptyForm);
			setAdding(false);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not add the material.");
		} finally {
			setBusy(false);
		}
	}

	async function setStatus(order: MaterialOrder, status: MaterialOrder["status"]) {
		setError("");
		try {
			const updated = await apiJson<MaterialOrder>(`/api/v1/material-orders/${order.id}`, {
				method: "PATCH",
				body: JSON.stringify({ status }),
			});
			setOrders((current) => current.map((item) => (item.id === order.id ? updated : item)));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update.");
		}
	}

	async function remove(order: MaterialOrder) {
		if (!window.confirm(`Remove ${order.material_name} from this project?`)) return;
		try {
			await apiJson(`/api/v1/material-orders/${order.id}`, { method: "DELETE" });
			setOrders((current) => current.filter((item) => item.id !== order.id));
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not remove.");
		}
	}

	return (
		<section id="materials" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 className="text-lg font-semibold">Materials &amp; orders</h2>
					<p className="text-sm text-slate-500">Order-by date = date needed on site − the vendor&apos;s lead time.</p>
				</div>
				{canManage && !adding && (
					<button type="button" className={btnSecondary} onClick={() => setAdding(true)}>+ Add material</button>
				)}
			</div>

			{error && <div className={`${errorBox} mt-3`} role="alert">{error}</div>}

			{adding && (
				<form onSubmit={add} className="mt-4 grid gap-3 rounded-xl border border-blue-100 bg-blue-50/40 p-4 sm:grid-cols-2">
					<label className={labelClass}>
						Material *
						<select className={inputClass} required value={form.material_id} onChange={(e) => setForm({ ...form, material_id: e.target.value })}>
							<option value="">Choose…</option>
							{materials.map((item) => (
								<option key={item.id} value={item.id}>{item.name} ({item.lead_time_days}-day lead)</option>
							))}
						</select>
						{materials.length === 0 && (
							<span className="block text-xs font-normal text-slate-500">
								No materials yet. <Link href="/materials?tab=materials">Add them to the catalog</Link>.
							</span>
						)}
					</label>
					<label className={labelClass}>
						Quantity *{material ? ` (${material.unit})` : ""}
						<input className={inputClass} type="number" min="0" step="any" required value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
					</label>
					<label className={labelClass}>
						For stage
						<select className={inputClass} value={form.stage_id} onChange={(e) => setForm({ ...form, stage_id: e.target.value })}>
							<option value="">Not linked</option>
							{stages.map((item) => (
								<option key={item.id} value={item.id}>{item.name}{item.planned_start_date ? ` (starts ${item.planned_start_date})` : ""}</option>
							))}
						</select>
					</label>
					<label className={labelClass}>
						Needed on site by
						<input className={inputClass} type="date" value={form.needed_by} onChange={(e) => setForm({ ...form, needed_by: e.target.value })} />
						<span className="block text-xs font-normal text-slate-500">
							{form.needed_by ? "" : stage?.planned_start_date ? `Leave empty to use the stage start (${stage.planned_start_date}).` : "Or link a scheduled stage."}
						</span>
					</label>
					<label className={labelClass}>
						Vendor
						<select className={inputClass} value={form.vendor_id} onChange={(e) => setForm({ ...form, vendor_id: e.target.value })}>
							<option value="">{material?.default_vendor ? `Default: ${material.default_vendor.name}` : "Material's default vendor"}</option>
							{vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
						</select>
					</label>
					<label className={labelClass}>
						Notes
						<input className={inputClass} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Grade, size, delivery instructions…" />
					</label>
					<div className="flex gap-2 sm:col-span-2">
						<button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Adding…" : "Add to project"}</button>
						<button type="button" className={btnSecondary} onClick={() => setAdding(false)}>Cancel</button>
					</div>
				</form>
			)}

			{loading ? (
				<p className="mt-4 text-sm text-slate-500">Loading…</p>
			) : orders.length === 0 ? (
				<p className="mt-4 text-sm text-slate-500">No materials planned for this project yet.</p>
			) : (
				<ul className="mt-4 divide-y divide-slate-100">
					{orders.map((order) => (
						<li key={order.id} className="flex flex-wrap items-start gap-3 py-3">
							<div className="min-w-0 flex-1">
								<div className="flex flex-wrap items-center gap-2">
									<strong className="text-sm font-semibold text-slate-900">
										{order.quantity} {order.unit} · {order.material_name}
									</strong>
									<OrderBadges order={order} />
								</div>
								<p className="mt-0.5 text-xs text-slate-500">
									{orderTiming(order)}
									{order.stage_name && ` · for ${order.stage_name}`}
									{order.vendor && ` · ${order.vendor.name}`}
								</p>
								{order.last_email_at && <p className="text-xs text-slate-400">Order email sent {new Date(order.last_email_at).toLocaleString()}</p>}
							</div>

							{canManage && (
								<div className="flex flex-wrap items-center gap-3">
									{(order.status === "planned" || order.status === "ordered") && (
										<button type="button" className={btnLink} onClick={() => setEmailing(order)}>
											✉️ {order.status === "planned" ? "Email order" : "Email again"}
										</button>
									)}
									{order.status === "planned" && <button type="button" className={btnLink} onClick={() => setStatus(order, "ordered")}>Mark ordered</button>}
									{order.status === "ordered" && <button type="button" className={btnLink} onClick={() => setStatus(order, "delivered")}>Mark delivered</button>}
									<select
										className="rounded-md border border-slate-200 bg-white px-1.5 py-1 text-xs text-slate-600"
										value=""
										aria-label="More actions"
										onChange={(e) => {
											const value = e.target.value;
											e.target.value = "";
											if (value === "delete") remove(order);
											else if (value) setStatus(order, value as MaterialOrder["status"]);
										}}>
										<option value="">More…</option>
										{order.status !== "planned" && <option value="planned">Back to planned</option>}
										{order.status !== "cancelled" && <option value="cancelled">Cancel order</option>}
										<option value="delete">Remove</option>
									</select>
								</div>
							)}
						</li>
					))}
				</ul>
			)}

			{emailing && (
				<OrderEmailDialog
					order={emailing}
					onClose={() => setEmailing(null)}
					onSent={(updated) => {
						setOrders((current) => current.map((item) => (item.id === updated.id ? updated : item)));
						setEmailing(null);
					}}
				/>
			)}
		</section>
	);
}
