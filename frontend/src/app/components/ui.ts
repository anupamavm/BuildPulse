// Shared Tailwind class names so the admin pages look like the rest of the app.

export const pageClass = "mx-auto mb-16 mt-8 w-[calc(100%-40px)] max-w-[1000px] max-sm:mt-5";

export const cardClass = "rounded-2xl border border-slate-200 bg-white p-5 sm:p-6";

export const inputClass =
	"min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:bg-slate-50 disabled:text-slate-500";

export const labelClass = "space-y-1.5 text-sm font-medium text-slate-700";

export const btnPrimary =
	"inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:bg-slate-300";

export const btnSecondary =
	"inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 no-underline transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50";

export const btnDanger =
	"inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50";

export const btnLink = "text-sm font-semibold text-blue-700 hover:text-blue-900 disabled:opacity-50";

export const errorBox = "rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800";

export const successBox =
	"rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800";

export function formatDate(value: string | null | undefined) {
	if (!value) return "—";
	const date = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
	return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Empty strings become null so optional API fields are cleared. */
export function blankToNull<T extends Record<string, unknown>>(values: T): T {
	const result: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(values)) {
		result[key] = typeof value === "string" && value.trim() === "" ? null : value;
	}
	return result as T;
}
