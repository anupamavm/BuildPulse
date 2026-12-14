"use client";

import { useState } from "react";
import { apiFetch } from "./api";

const API = (
	process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

type Mode = "rewrite" | "continue";

type Props = {
	value: string;
	onChange: (value: string) => void;
	/** Field name shown to the AI, e.g. "Stage activities". */
	field: string;
	/** Short background for the AI, e.g. project name and stage. */
	context?: string;
	/** One item per line (activities, criteria). */
	list?: boolean;
	rows?: number;
	placeholder?: string;
	disabled?: boolean;
	className?: string;
	ariaLabel?: string;
};

const textareaClass =
	"w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50";

const chipClass =
	"inline-flex min-h-8 items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 transition hover:bg-violet-100 disabled:cursor-not-allowed disabled:opacity-50";

/** A textarea with Groq-powered "Rewrite" and "Suggest next" helpers. */
export default function AiTextField({
	value,
	onChange,
	field,
	context,
	list = false,
	rows = 3,
	placeholder,
	disabled = false,
	className = "",
	ariaLabel,
}: Props) {
	const [busy, setBusy] = useState<Mode | null>(null);
	const [suggestion, setSuggestion] = useState<{
		mode: Mode;
		text: string;
	} | null>(null);
	const [error, setError] = useState("");

	async function ask(mode: Mode) {
		setBusy(mode);
		setError("");

		try {
			const response = await apiFetch(`${API}/api/v1/ai/assist`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					mode,
					text: value,
					field,
					context: context || null,
					list_mode: list,
				}),
			});

			const data = await response.json().catch(() => ({}));

			if (!response.ok) {
				throw new Error(
					typeof data.detail === "string"
						? data.detail
						: "The writing assistant is unavailable.",
				);
			}

			setSuggestion({ mode, text: data.suggestion });
		} catch (err) {
			setError(
				err instanceof Error ? err.message : "The writing assistant failed.",
			);
		} finally {
			setBusy(null);
		}
	}

	function accept() {
		if (!suggestion) return;

		if (suggestion.mode === "rewrite") {
			onChange(suggestion.text);
		} else {
			const current = value.replace(/\s+$/, "");
			const separator = !current ? "" : list ? "\n" : " ";
			onChange(`${current}${separator}${suggestion.text}`);
		}

		setSuggestion(null);
	}

	const hasText = value.trim().length > 0;

	return (
		<div className={`space-y-1.5 ${className}`}>
			<textarea
				className={textareaClass}
				rows={rows}
				value={value}
				disabled={disabled}
				placeholder={placeholder}
				aria-label={ariaLabel}
				onChange={(e) => onChange(e.target.value)}
			/>

			{!disabled && (
				<div className="flex flex-wrap items-center gap-2">
					<button
						type="button"
						className={chipClass}
						disabled={!!busy || !hasText}
						title="Rewrite clearly with AI"
						onClick={() => ask("rewrite")}>
						✨ {busy === "rewrite" ? "Rewriting..." : "Rewrite"}
					</button>
					<button
						type="button"
						className={chipClass}
						disabled={!!busy}
						title={list ? "Suggest more items" : "Suggest what to write next"}
						onClick={() => ask("continue")}>
						➕{" "}
						{busy === "continue"
							? "Thinking..."
							: hasText
								? list
									? "Suggest more"
									: "Suggest next"
								: "Draft for me"}
					</button>
					{error && <span className="text-xs text-red-700">{error}</span>}
				</div>
			)}

			{suggestion && (
				<div className="rounded-lg border border-violet-200 bg-violet-50/60 p-3">
					<p className="text-xs font-semibold uppercase tracking-wide text-violet-700">
						{suggestion.mode === "rewrite"
							? "Suggested rewrite"
							: "Suggested addition"}
					</p>
					<p className="mt-1 whitespace-pre-line text-sm text-slate-800">
						{suggestion.text}
					</p>
					<div className="mt-2 flex flex-wrap gap-2">
						<button
							type="button"
							className="min-h-8 rounded-md bg-violet-700 px-3 py-1 text-xs font-semibold text-white hover:bg-violet-800"
							onClick={accept}>
							{suggestion.mode === "rewrite" ? "Replace text" : "Add to text"}
						</button>
						<button
							type="button"
							className="min-h-8 rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
							disabled={!!busy}
							onClick={() => ask(suggestion.mode)}>
							Try again
						</button>
						<button
							type="button"
							className="min-h-8 rounded-md px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100"
							onClick={() => setSuggestion(null)}>
							Dismiss
						</button>
					</div>
				</div>
			)}
		</div>
	);
}
