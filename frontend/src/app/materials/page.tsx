"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { apiJson } from "../components/api";
import { RequirePermission, useAuth } from "../components/auth";
import {
	Material,
	MaterialOrder,
	OrderBadges,
	OrderEmailDialog,
	Vendor,
	orderTiming,
} from "../components/procurement";
import {
	blankToNull,
	btnLink,
	btnPrimary,
	btnSecondary,
	cardClass,
	errorBox,
	inputClass,
	labelClass,
	pageClass,
} from "../components/ui";

type Tab = "orders" | "materials" | "vendors";

const TABS: { id: Tab; label: string }[] = [
	{ id: "orders", label: "Order schedule" },
	{ id: "materials", label: "Materials catalog" },
	{ id: "vendors", label: "Vendors" },
];

const emptyMaterial = { name: "", unit: "", lead_time_days: "7", default_vendor_id: "", notes: "" };
const emptyVendor = { name: "", contact_person: "", email: "", phone: "", address: "", notes: "" };

export default function MaterialsPage() {
	const { can } = useAuth();
	const [tab, setTab] = useState<Tab>("orders");
	const [orders, setOrders] = useState<MaterialOrder[]>([]);
	const [materials, setMaterials] = useState<Material[]>([]);
	const [vendors, setVendors] = useState<Vendor[]>([]);
	const [showDone, setShowDone] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [emailing, setEmailing] = useState<MaterialOrder | null>(null);

	const [materialDraft, setMaterialDraft] = useState<typeof emptyMaterial | null>(null);
	const [materialId, setMaterialId] = useState<number | null>(null);
	const [vendorDraft, setVendorDraft] = useState<typeof emptyVendor | null>(null);
	const [vendorId, setVendorId] = useState<number | null>(null);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const requested = new URLSearchParams(window.location.search).get("tab");
		if (requested === "materials" || requested === "vendors") setTab(requested);
	}, []);

	const load = useCallback(async () => {
		try {
			const [orderList, materialList, vendorList] = await Promise.all([
				apiJson<MaterialOrder[]>(`/api/v1/material-orders${showDone ? "" : "?open_only=true"}`),
				apiJson<Material[]>("/api/v1/materials?include_inactive=true"),
				apiJson<Vendor[]>("/api/v1/vendors?include_inactive=true"),
			]);
			setOrders(orderList);
			setMaterials(materialList);
			setVendors(vendorList);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load materials.");
		} finally {
			setLoading(false);
		}
	}, [showDone]);

	useEffect(() => {
		if (can.manageMaterials) load();
	}, [can.manageMaterials, load]);

	const needsAction = useMemo(
		() => orders.filter((order) => ["overdue", "due_soon", "late_delivery"].includes(order.urgency)).length,
		[orders],
	);

	async function saveMaterial(event: React.FormEvent) {
		event.preventDefault();
		if (!materialDraft) return;
		setBusy(true);
		setError("");
		try {
			await apiJson(materialId ? `/api/v1/materials/${materialId}` : "/api/v1/materials", {
				method: materialId ? "PATCH" : "POST",
				body: JSON.stringify({
					name: materialDraft.name,
					unit: materialDraft.unit || "units",
					lead_time_days: Number(materialDraft.lead_time_days || 0),
					default_vendor_id: materialDraft.default_vendor_id ? Number(materialDraft.default_vendor_id) : null,
					notes: materialDraft.notes.trim() || null,
				}),
			});
			setMaterialDraft(null);
			setMaterialId(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the material.");
		} finally {
			setBusy(false);
		}
	}

	async function saveVendor(event: React.FormEvent) {
		event.preventDefault();
		if (!vendorDraft) return;
		setBusy(true);
		setError("");
		try {
			await apiJson(vendorId ? `/api/v1/vendors/${vendorId}` : "/api/v1/vendors", {
				method: vendorId ? "PATCH" : "POST",
				body: JSON.stringify(blankToNull(vendorDraft)),
			});
			setVendorDraft(null);
			setVendorId(null);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not save the vendor.");
		} finally {
			setBusy(false);
		}
	}

	async function toggleActive(kind: "materials" | "vendors", id: number, active: boolean) {
		try {
			await apiJson(`/api/v1/${kind}/${id}`, { method: "PATCH", body: JSON.stringify({ is_active: active }) });
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not update.");
		}
	}

	return (
		<RequirePermission allowed={can.manageMaterials}>
			<main className={pageClass}>
				<h1 className="text-2xl font-bold tracking-tight">Materials &amp; vendors</h1>
				<p className="mt-1 text-sm text-slate-500">
					Keep lead times and vendor contacts here; add what each project needs on the project page.
				</p>

				<div className="mt-5 flex flex-wrap gap-1 border-b border-slate-200" role="tablist">
					{TABS.map((item) => (
						<button
							key={item.id}
							type="button"
							role="tab"
							aria-selected={tab === item.id}
							onClick={() => setTab(item.id)}
							className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === item.id ? "border-blue-700 text-blue-800" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
							{item.label}
							{item.id === "orders" && needsAction > 0 && (
								<span className="ml-1.5 rounded-full bg-red-600 px-1.5 text-xs text-white">{needsAction}</span>
							)}
						</button>
					))}
				</div>

				{error && <div className={`${errorBox} mt-4`} role="alert">{error}</div>}
				{loading && <p className="mt-6 text-sm text-slate-500">Loading…</p>}

				{!loading && tab === "orders" && (
					<section className="mt-5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<p className="text-sm text-slate-600">All projects, soonest order-by date first.</p>
							<label className="flex items-center gap-2 text-sm text-slate-600">
								<input type="checkbox" className="h-4 w-4 accent-blue-700" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
								Include delivered and cancelled
							</label>
						</div>

						{orders.length === 0 ? (
							<div className={`${cardClass} mt-4 text-sm text-slate-600`}>
								No material orders yet. Open a project and use <strong>Materials &amp; orders</strong> to plan what it needs.
							</div>
						) : (
							<ul className="mt-4 divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
								{orders.map((order) => (
									<li key={order.id} className="flex flex-wrap items-start gap-3 px-5 py-4">
										<div className="min-w-0 flex-1">
											<div className="flex flex-wrap items-center gap-2">
												<strong className="text-sm font-semibold">{order.quantity} {order.unit} · {order.material_name}</strong>
												<OrderBadges order={order} />
											</div>
											<p className="mt-0.5 text-xs text-slate-500">{orderTiming(order)}</p>
											<p className="text-xs text-slate-500">
												<Link href={`/projects/${order.project_id}#materials`}>{order.project_name} ({order.project_code})</Link>
												{order.stage_name && ` · ${order.stage_name}`}
												{order.vendor ? ` · ${order.vendor.name}` : " · no vendor"}
											</p>
										</div>
										{(order.status === "planned" || order.status === "ordered") && (
											<button type="button" className={btnLink} onClick={() => setEmailing(order)}>
												✉️ {order.status === "planned" ? "Email order" : "Email again"}
											</button>
										)}
									</li>
								))}
							</ul>
						)}
					</section>
				)}

				{!loading && tab === "materials" && (
					<section className="mt-5 space-y-4">
						{!materialDraft && (
							<button type="button" className={btnPrimary} onClick={() => { setMaterialId(null); setMaterialDraft({ ...emptyMaterial }); }}>+ Add material</button>
						)}

						{materialDraft && (
							<form onSubmit={saveMaterial} className={`${cardClass} grid gap-4 border-blue-200 sm:grid-cols-2`}>
								<h2 className="text-lg font-semibold sm:col-span-2">{materialId ? "Edit material" : "New material"}</h2>
								<label className={labelClass}>
									Name *
									<input className={inputClass} required minLength={2} placeholder="e.g. Portland cement 50 kg" value={materialDraft.name} onChange={(e) => setMaterialDraft({ ...materialDraft, name: e.target.value })} />
								</label>
								<label className={labelClass}>
									Unit
									<input className={inputClass} placeholder="bags, m³, tonnes, pcs" value={materialDraft.unit} onChange={(e) => setMaterialDraft({ ...materialDraft, unit: e.target.value })} />
								</label>
								<label className={labelClass}>
									Normal lead time (days) *
									<input className={inputClass} type="number" min={0} max={730} required value={materialDraft.lead_time_days} onChange={(e) => setMaterialDraft({ ...materialDraft, lead_time_days: e.target.value })} />
									<span className="block text-xs font-normal text-slate-500">From placing the order to delivery on site.</span>
								</label>
								<label className={labelClass}>
									Usual vendor
									<select className={inputClass} value={materialDraft.default_vendor_id} onChange={(e) => setMaterialDraft({ ...materialDraft, default_vendor_id: e.target.value })}>
										<option value="">None</option>
										{vendors.filter((vendor) => vendor.is_active).map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.name}</option>)}
									</select>
								</label>
								<label className={`${labelClass} sm:col-span-2`}>
									Notes
									<input className={inputClass} value={materialDraft.notes} onChange={(e) => setMaterialDraft({ ...materialDraft, notes: e.target.value })} />
								</label>
								<div className="flex gap-2 sm:col-span-2">
									<button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Saving…" : "Save material"}</button>
									<button type="button" className={btnSecondary} onClick={() => setMaterialDraft(null)}>Cancel</button>
								</div>
							</form>
						)}

						<div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
							<table className="w-full min-w-[560px] text-left text-sm">
								<thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
									<tr>
										<th className="px-4 py-3">Material</th>
										<th className="px-4 py-3">Unit</th>
										<th className="px-4 py-3">Lead time</th>
										<th className="px-4 py-3">Usual vendor</th>
										<th className="px-4 py-3" />
									</tr>
								</thead>
								<tbody className="divide-y divide-slate-100">
									{materials.length === 0 && (
										<tr><td colSpan={5} className="px-4 py-6 text-slate-500">No materials yet.</td></tr>
									)}
									{materials.map((item) => (
										<tr key={item.id} className={item.is_active ? "" : "opacity-50"}>
											<td className="px-4 py-3 font-semibold">{item.name}{item.notes && <span className="block text-xs font-normal text-slate-500">{item.notes}</span>}</td>
											<td className="px-4 py-3">{item.unit}</td>
											<td className="px-4 py-3">{item.lead_time_days} days</td>
											<td className="px-4 py-3">{item.default_vendor?.name ?? "—"}</td>
											<td className="whitespace-nowrap px-4 py-3 text-right">
												<button type="button" className={btnLink} onClick={() => {
													setMaterialId(item.id);
													setMaterialDraft({ name: item.name, unit: item.unit, lead_time_days: String(item.lead_time_days), default_vendor_id: item.default_vendor_id ? String(item.default_vendor_id) : "", notes: item.notes ?? "" });
												}}>Edit</button>
												<button type="button" className="ml-3 text-sm font-semibold text-slate-500 hover:text-slate-800" onClick={() => toggleActive("materials", item.id, !item.is_active)}>
													{item.is_active ? "Archive" : "Restore"}
												</button>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</section>
				)}

				{!loading && tab === "vendors" && (
					<section className="mt-5 space-y-4">
						{!vendorDraft && (
							<button type="button" className={btnPrimary} onClick={() => { setVendorId(null); setVendorDraft({ ...emptyVendor }); }}>+ Add vendor</button>
						)}

						{vendorDraft && (
							<form onSubmit={saveVendor} className={`${cardClass} grid gap-4 border-blue-200 sm:grid-cols-2`}>
								<h2 className="text-lg font-semibold sm:col-span-2">{vendorId ? "Edit vendor" : "New vendor"}</h2>
								{([
									["name", "Company name *", "text"],
									["contact_person", "Contact person", "text"],
									["email", "Order email", "email"],
									["phone", "Phone", "tel"],
								] as const).map(([key, label, type]) => (
									<label key={key} className={labelClass}>
										{label}
										<input className={inputClass} type={type} required={key === "name"} value={vendorDraft[key]} onChange={(e) => setVendorDraft({ ...vendorDraft, [key]: e.target.value })} />
									</label>
								))}
								<label className={`${labelClass} sm:col-span-2`}>
									Address
									<input className={inputClass} value={vendorDraft.address} onChange={(e) => setVendorDraft({ ...vendorDraft, address: e.target.value })} />
								</label>
								<label className={`${labelClass} sm:col-span-2`}>
									Notes
									<input className={inputClass} placeholder="Account number, delivery days…" value={vendorDraft.notes} onChange={(e) => setVendorDraft({ ...vendorDraft, notes: e.target.value })} />
								</label>
								<div className="flex gap-2 sm:col-span-2">
									<button type="submit" className={btnPrimary} disabled={busy}>{busy ? "Saving…" : "Save vendor"}</button>
									<button type="button" className={btnSecondary} onClick={() => setVendorDraft(null)}>Cancel</button>
								</div>
							</form>
						)}

						<div className="grid gap-4 sm:grid-cols-2">
							{vendors.length === 0 && <p className="text-sm text-slate-500">No vendors yet.</p>}
							{vendors.map((vendor) => (
								<article key={vendor.id} className={`${cardClass} ${vendor.is_active ? "" : "opacity-50"}`}>
									<h3 className="font-semibold">{vendor.name}</h3>
									<div className="mt-1 space-y-0.5 text-sm text-slate-600">
										{vendor.contact_person && <p>👤 {vendor.contact_person}</p>}
										{vendor.email ? <p>✉️ <a href={`mailto:${vendor.email}`}>{vendor.email}</a></p> : <p className="text-amber-700">No email — can&apos;t send orders</p>}
										{vendor.phone && <p>📞 <a href={`tel:${vendor.phone}`}>{vendor.phone}</a></p>}
										<p className="text-xs text-slate-500">
											Supplies: {materials.filter((item) => item.default_vendor_id === vendor.id).map((item) => item.name).join(", ") || "—"}
										</p>
									</div>
									<div className="mt-3 flex gap-4">
										<button type="button" className={btnLink} onClick={() => {
											setVendorId(vendor.id);
											setVendorDraft({ name: vendor.name, contact_person: vendor.contact_person ?? "", email: vendor.email ?? "", phone: vendor.phone ?? "", address: vendor.address ?? "", notes: vendor.notes ?? "" });
										}}>Edit</button>
										<button type="button" className="text-sm font-semibold text-slate-500 hover:text-slate-800" onClick={() => toggleActive("vendors", vendor.id, !vendor.is_active)}>
											{vendor.is_active ? "Archive" : "Restore"}
										</button>
									</div>
								</article>
							))}
						</div>
					</section>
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
			</main>
		</RequirePermission>
	);
}
