"use client";

import type { Material } from "./procurement";
import { formatDate, inputClass } from "./ui";

/** One material in a template or a new project's plan. */
export type PlanMaterial = {
	uid: string;
	material_id: number;
	quantity: string;
	// Key of the stage it is for ("" = no stage). Stage names in templates,
	// draft stage ids in the project wizard.
	stage: string;
	notes: string;
	// Shown when the material is no longer in the catalog.
	fallbackName?: string;
};

export type PlanStageOption = { key: string; label: string; start?: string | null };

export function newPlanMaterial(material: Material, stage = ""): PlanMaterial {
	return { uid: crypto.randomUUID(), material_id: material.id, quantity: "1", stage, notes: "" };
}

function minusDays(isoDate: string, days: number) {
	const date = new Date(`${isoDate}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() - days);
	return date.toISOString().slice(0, 10);
}

/** Quantity must be a positive number. Returns the first problem, if any. */
export function planMaterialsProblem(items: PlanMaterial[], catalog: Material[]): string | null {
	for (const item of items) {
		const material = catalog.find((entry) => entry.id === item.material_id);
		const name = material?.name ?? item.fallbackName ?? "A material";
		if (!material || !material.is_active) return `${name} is no longer in the materials catalog. Remove it.`;
		const quantity = Number(item.quantity);
		if (!Number.isFinite(quantity) || quantity <= 0) return `Enter a quantity for ${name}.`;
	}
	return null;
}

export default function PlanMaterials({
	items,
	onChange,
	catalog,
	stages,
	emptyText,
	canAddToCatalog,
}: {
	items: PlanMaterial[];
	onChange: (items: PlanMaterial[]) => void;
	catalog: Material[];
	stages: PlanStageOption[];
	emptyText: string;
	canAddToCatalog?: boolean;
}) {
	const active = catalog.filter((material) => material.is_active);
	const update = (uid: string, changes: Partial<PlanMaterial>) =>
		onChange(items.map((item) => (item.uid === uid ? { ...item, ...changes } : item)));

	return (
		<div className="space-y-3">
			{items.length === 0 ? (
				<p className="rounded-xl border border-dashed border-slate-300 px-4 py-4 text-sm text-slate-500">{emptyText}</p>
			) : (
				<ul className="space-y-2">
					{items.map((item) => {
						const material = catalog.find((entry) => entry.id === item.material_id);
						const missing = !material || !material.is_active;
						const stage = stages.find((option) => option.key === item.stage);
						const orderBy = material && stage?.start ? minusDays(stage.start, material.lead_time_days) : null;

						return (
							<li key={item.uid} className={`rounded-xl border px-3 py-3 ${missing ? "border-red-200 bg-red-50" : "border-slate-200 bg-white"}`}>
								<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
									<strong className="text-sm text-slate-900">{material?.name ?? item.fallbackName ?? "Removed material"}</strong>
									{material && (
										<span className="text-xs text-slate-500">
											Lead time {material.lead_time_days} days
											{material.default_vendor ? ` · ${material.default_vendor.name}` : ""}
										</span>
									)}
									{missing && <span className="text-xs font-semibold text-red-700">Not in the catalog any more</span>}
									<button type="button" className="ml-auto text-xs font-semibold text-red-700 hover:text-red-900" onClick={() => onChange(items.filter((entry) => entry.uid !== item.uid))}>
										Remove
									</button>
								</div>
								<div className="mt-2 grid gap-2 sm:grid-cols-[140px_1fr_1fr]">
									<label className="flex items-center gap-2 text-xs text-slate-600">
										<input
											className={inputClass}
											type="number"
											min="0"
											step="any"
											value={item.quantity}
											aria-label={`Quantity of ${material?.name ?? "material"}`}
											onChange={(e) => update(item.uid, { quantity: e.target.value })}
										/>
										<span className="shrink-0">{material?.unit ?? ""}</span>
									</label>
									<select className={inputClass} value={stage ? item.stage : ""} aria-label="Needed for stage" onChange={(e) => update(item.uid, { stage: e.target.value })}>
										<option value="">No stage (set a date later)</option>
										{stages.map((option) => (
											<option key={option.key} value={option.key}>
												For: {option.label}
											</option>
										))}
									</select>
									<input className={inputClass} value={item.notes} placeholder="Notes (spec, grade…)" maxLength={2000} onChange={(e) => update(item.uid, { notes: e.target.value })} />
								</div>
								{orderBy && stage?.start && (
									<p className="mt-1.5 text-xs text-slate-500">
										Needed on site {formatDate(stage.start)} · order by <strong className="text-slate-700">{formatDate(orderBy)}</strong>
									</p>
								)}
							</li>
						);
					})}
				</ul>
			)}

			<div className="flex flex-wrap items-center gap-3">
				<select
					className="min-h-10 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-blue-500"
					value=""
					aria-label="Add a material"
					disabled={active.length === 0}
					onChange={(e) => {
						const material = active.find((entry) => entry.id === Number(e.target.value));
						if (material) onChange([...items, newPlanMaterial(material)]);
					}}>
					<option value="">{active.length === 0 ? "No materials in the catalog yet" : "+ Add material…"}</option>
					{active.map((material) => (
						<option key={material.id} value={material.id}>
							{material.name} ({material.unit}, {material.lead_time_days} days)
						</option>
					))}
				</select>
				{canAddToCatalog && (
					<a className="text-sm font-semibold text-blue-700 hover:text-blue-900" href="/materials?tab=materials" target="_blank" rel="noreferrer">
						Manage the catalog ↗
					</a>
				)}
			</div>
		</div>
	);
}
