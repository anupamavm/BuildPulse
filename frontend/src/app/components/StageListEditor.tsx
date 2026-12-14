"use client";

import { useState } from "react";

import AiTextField from "./AiTextField";

export type EditableStage = {
	key: string;
	name: string;
	duration_days: string;
	description: string;
	activities: string;
	completion_criteria: string;
};

export type StageData = {
	name: string;
	duration_days: number;
	description: string;
	activities: string[];
	completion_criteria: string[];
};

export function toEditable(stage?: Partial<StageData>): EditableStage {
	return {
		key: crypto.randomUUID(),
		name: stage?.name ?? "",
		duration_days: String(stage?.duration_days ?? 7),
		description: stage?.description ?? "",
		activities: (stage?.activities ?? []).join("\n"),
		completion_criteria: (stage?.completion_criteria ?? []).join("\n"),
	};
}

const lines = (value: string) =>
	value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

export function fromEditable(stage: EditableStage): StageData {
	return {
		name: stage.name.trim(),
		duration_days: Math.max(1, parseInt(stage.duration_days, 10) || 1),
		description: stage.description.trim(),
		activities: lines(stage.activities),
		completion_criteria: lines(stage.completion_criteria),
	};
}

const iconButton =
	"flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40";

/** Reorderable list of construction stages (drag the ⠿ handle or use ↑ ↓). */
export default function StageListEditor({
	stages,
	onChange,
	context,
}: {
	stages: EditableStage[];
	onChange: (stages: EditableStage[]) => void;
	context: string;
}) {
	const [expanded, setExpanded] = useState<string[]>([]);
	const [dragKey, setDragKey] = useState<string | null>(null);

	const update = (key: string, field: keyof Omit<EditableStage, "key">, value: string) =>
		onChange(stages.map((stage) => (stage.key === key ? { ...stage, [field]: value } : stage)));

	const move = (from: number, to: number) => {
		if (to < 0 || to >= stages.length) return;
		const next = [...stages];
		const [moved] = next.splice(from, 1);
		next.splice(to, 0, moved);
		onChange(next);
	};

	function dragOver(event: React.DragEvent<HTMLElement>, overKey: string) {
		if (!dragKey) return;
		event.preventDefault();
		if (dragKey === overKey) return;
		const from = stages.findIndex((stage) => stage.key === dragKey);
		const to = stages.findIndex((stage) => stage.key === overKey);
		const rect = event.currentTarget.getBoundingClientRect();
		const middle = rect.top + rect.height / 2;
		// Swap only past the middle of the card, so it doesn't flicker.
		if ((from < to && event.clientY < middle) || (from > to && event.clientY > middle)) return;
		move(from, to);
	}

	const total = stages.reduce((sum, stage) => sum + (parseInt(stage.duration_days, 10) || 0), 0);
	const stageContext = (stage: EditableStage) => `${context}\nStage: ${stage.name || "unnamed"}`.slice(0, 1900);

	return (
		<div className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
				<span>
					<strong>{stages.length}</strong> stages · <strong>{total}</strong> working days
				</span>
				<button
					type="button"
					className="font-semibold text-blue-700 hover:text-blue-900"
					onClick={() => setExpanded(expanded.length === stages.length ? [] : stages.map((stage) => stage.key))}>
					{expanded.length === stages.length ? "Collapse all" : "Expand all"}
				</button>
			</div>

			<ol className="space-y-2">
				{stages.map((stage, index) => {
					const open = expanded.includes(stage.key);
					return (
						<li
							key={stage.key}
							onDragOver={(e) => dragOver(e, stage.key)}
							onDrop={(e) => e.preventDefault()}
							className={`rounded-xl border bg-white transition ${dragKey === stage.key ? "border-blue-400 opacity-60 shadow-lg" : "border-slate-200"}`}>
							<div className="flex flex-wrap items-center gap-2 p-3">
								<span
									draggable
									onDragStart={(e) => {
										setDragKey(stage.key);
										e.dataTransfer.effectAllowed = "move";
										e.dataTransfer.setData("text/plain", stage.key);
										const card = e.currentTarget.closest("li");
										if (card) e.dataTransfer.setDragImage(card, 24, 24);
									}}
									onDragEnd={() => setDragKey(null)}
									className="cursor-grab select-none px-1 text-lg leading-none text-slate-400 hover:text-slate-700 active:cursor-grabbing"
									title="Drag to reorder"
									aria-hidden>
									⠿
								</span>
								<span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-800">{index + 1}</span>
								<input
									className="min-h-9 min-w-0 flex-1 rounded-md border border-transparent px-2 py-1 text-sm font-semibold text-slate-900 outline-none hover:border-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
									value={stage.name}
									placeholder="Stage name"
									aria-label={`Stage ${index + 1} name`}
									onChange={(e) => update(stage.key, "name", e.target.value)}
								/>
								<label className="flex items-center gap-1 text-xs text-slate-500">
									<input
										type="number"
										min={1}
										className="h-9 w-16 rounded-md border border-slate-300 px-2 text-sm text-slate-900 outline-none focus:border-blue-500"
										value={stage.duration_days}
										aria-label={`Stage ${index + 1} duration in days`}
										onChange={(e) => update(stage.key, "duration_days", e.target.value)}
									/>
									days
								</label>
								<div className="flex gap-1">
									<button type="button" className={iconButton} title={open ? "Close" : "Edit details"} aria-expanded={open} onClick={() => setExpanded(open ? expanded.filter((key) => key !== stage.key) : [...expanded, stage.key])}>
										{open ? "▴" : "▾"}
									</button>
									<button type="button" className={iconButton} aria-label="Move stage up" disabled={index === 0} onClick={() => move(index, index - 1)}>↑</button>
									<button type="button" className={iconButton} aria-label="Move stage down" disabled={index === stages.length - 1} onClick={() => move(index, index + 1)}>↓</button>
									<button
										type="button"
										className="flex h-9 w-9 items-center justify-center rounded-lg border border-red-200 bg-white text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
										aria-label="Remove stage"
										disabled={stages.length === 1}
										onClick={() => onChange(stages.filter((item) => item.key !== stage.key))}>
										×
									</button>
								</div>
							</div>

							{!open ? (
								<p className="-mt-1 px-3 pb-3 pl-[4.25rem] text-xs text-slate-500">
									{lines(stage.activities).length} activities · {lines(stage.completion_criteria).length} completion criteria
								</p>
							) : (
								<div className="grid gap-4 border-t border-slate-100 p-4 sm:grid-cols-2">
									<div className="space-y-1.5 text-sm font-medium text-slate-700 sm:col-span-2">
										<span>Description</span>
										<AiTextField value={stage.description} onChange={(value) => update(stage.key, "description", value)} field="Construction stage description" context={stageContext(stage)} rows={2} ariaLabel={`Stage ${index + 1} description`} />
									</div>
									<div className="space-y-1.5 text-sm font-medium text-slate-700">
										<span>Activities</span>
										<AiTextField value={stage.activities} onChange={(value) => update(stage.key, "activities", value)} field="Construction stage activities" context={stageContext(stage)} list rows={5} ariaLabel={`Stage ${index + 1} activities`} />
										<span className="block text-xs font-normal text-slate-500">One per line.</span>
									</div>
									<div className="space-y-1.5 text-sm font-medium text-slate-700">
										<span>Completion criteria</span>
										<AiTextField value={stage.completion_criteria} onChange={(value) => update(stage.key, "completion_criteria", value)} field="Stage completion criteria that can be checked from site photos" context={stageContext(stage)} list rows={5} ariaLabel={`Stage ${index + 1} completion criteria`} />
										<span className="block text-xs font-normal text-slate-500">One per line; outcomes visible on site.</span>
									</div>
								</div>
							)}
						</li>
					);
				})}
			</ol>

			<button
				type="button"
				className="min-h-11 rounded-lg border border-dashed border-blue-300 px-4 py-2.5 text-sm font-semibold text-blue-700 transition hover:bg-blue-50"
				onClick={() => {
					const stage = toEditable();
					onChange([...stages, stage]);
					setExpanded([...expanded, stage.key]);
				}}>
				+ Add stage
			</button>
		</div>
	);
}
