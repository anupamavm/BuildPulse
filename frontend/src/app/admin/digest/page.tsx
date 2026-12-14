"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { apiJson } from "../../components/api";
import { ROLE_LABELS, RequirePermission, UserRole, useAuth } from "../../components/auth";
import {
	btnDanger,
	btnLink,
	btnPrimary,
	btnSecondary,
	cardClass,
	errorBox,
	inputClass,
	labelClass,
	pageClass,
	successBox,
} from "../../components/ui";

type Settings = {
	enabled: boolean;
	send_time: string;
	timezone: string;
	include_upcoming: boolean;
	include_progress: boolean;
	send_when_empty: boolean;
};

type Recipient = { id: number; name: string; email: string; label: string | null; is_active: boolean };

type Run = {
	id: number;
	trigger: "scheduled" | "manual" | "test";
	status: "sending" | "sent" | "partial" | "failed" | "skipped";
	scheduled_for: string | null;
	recipient_count: number;
	failed_count: number;
	item_count: number;
	error: string | null;
	started_at: string;
};

type Overview = {
	settings: Settings;
	next_run_at: string | null;
	mail_configured: boolean;
	internal_recipients: { id: number; name: string; email: string; role: UserRole }[];
	recipients: Recipient[];
	runs: Run[];
};

type Preview = { subject: string; html: string; item_count: number };

const STATUS_STYLES: Record<Run["status"], string> = {
	sending: "bg-blue-100 text-blue-800",
	sent: "bg-emerald-100 text-emerald-800",
	partial: "bg-amber-100 text-amber-800",
	failed: "bg-red-100 text-red-800",
	skipped: "bg-slate-100 text-slate-600",
};

const TRIGGER_LABELS: Record<Run["trigger"], string> = {
	scheduled: "Scheduled",
	manual: "Sent by hand",
	test: "Test",
};

const COMMON_ZONES = [
	"UTC",
	"Asia/Colombo",
	"Asia/Kolkata",
	"Asia/Dubai",
	"Asia/Singapore",
	"Australia/Sydney",
	"Europe/London",
	"Europe/Berlin",
	"America/New_York",
	"America/Chicago",
	"America/Los_Angeles",
];

const emptyRecipient = { name: "", email: "", label: "" };

function dateTime(value: string) {
	return new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function DigestPage() {
	const { can, user } = useAuth();
	const [data, setData] = useState<Overview | null>(null);
	const [form, setForm] = useState<Settings | null>(null);
	const [newRecipient, setNewRecipient] = useState(emptyRecipient);
	const [preview, setPreview] = useState<Preview | null>(null);
	const [audience, setAudience] = useState<"internal" | "external">("internal");
	const [busy, setBusy] = useState("");
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");

	const browserZone = useMemo(() => {
		try {
			return Intl.DateTimeFormat().resolvedOptions().timeZone;
		} catch {
			return "UTC";
		}
	}, []);

	const load = useCallback(async () => {
		try {
			const overview = await apiJson<Overview>("/api/v1/digest");
			setData(overview);
			setForm(overview.settings);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Could not load the daily email settings.");
		}
	}, []);

	useEffect(() => {
		if (can.manageDigest) load();
	}, [can.manageDigest, load]);

	async function run(label: string, action: () => Promise<void>) {
		setBusy(label);
		setError("");
		setNotice("");
		try {
			await action();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Something went wrong.");
		} finally {
			setBusy("");
		}
	}

	const saveSettings = () =>
		run("settings", async () => {
			if (!form) return;
			await apiJson("/api/v1/digest/settings", { method: "PUT", body: JSON.stringify(form) });
			await load();
			setNotice("Schedule saved.");
		});

	const addRecipient = (event: React.FormEvent) => {
		event.preventDefault();
		run("add", async () => {
			await apiJson("/api/v1/digest/recipients", {
				method: "POST",
				body: JSON.stringify({ ...newRecipient, label: newRecipient.label || null }),
			});
			setNewRecipient(emptyRecipient);
			await load();
		});
	};

	const updateRecipient = (person: Recipient, changes: Partial<Recipient>) =>
		run(`r${person.id}`, async () => {
			await apiJson(`/api/v1/digest/recipients/${person.id}`, { method: "PATCH", body: JSON.stringify(changes) });
			await load();
		});

	const removeRecipient = (person: Recipient) => {
		if (!window.confirm(`Remove ${person.name} from the daily email?`)) return;
		run(`r${person.id}`, async () => {
			await apiJson(`/api/v1/digest/recipients/${person.id}`, { method: "DELETE" });
			await load();
		});
	};

	const loadPreview = (which: "internal" | "external") =>
		run("preview", async () => {
			setAudience(which);
			setPreview(await apiJson<Preview>(`/api/v1/digest/preview?audience=${which}`));
		});

	const send = (test: boolean) => {
		if (!test && !window.confirm("Send today's summary to everyone on the list now?")) return;
		run(test ? "test" : "send", async () => {
			const result = await apiJson<Run>("/api/v1/digest/send", { method: "POST", body: JSON.stringify({ test }) });
			await load();
			if (result.status === "sent") {
				setNotice(test ? `Test sent to ${user?.email}.` : `Sent to ${result.recipient_count} people.`);
			} else {
				setError(result.error || `The summary was ${result.status}.`);
			}
		});
	};

	const activeExternal = data?.recipients.filter((person) => person.is_active).length ?? 0;
	const total = (data?.internal_recipients.length ?? 0) + activeExternal;
	const zones = Array.from(new Set([browserZone, ...COMMON_ZONES, form?.timezone ?? "UTC"]));

	return (
		<RequirePermission allowed={can.manageDigest}>
			<main className={pageClass}>
				<h1 className="text-2xl font-bold tracking-tight">Daily summary email</h1>
				<p className="mt-1 text-sm text-slate-500">
					One email a day with orders to place, late deliveries, reports waiting for approval, stages
					behind schedule and where each project stands. Admins get links into the app; owners and
					partners get the same summary without links.
				</p>

				<div className="mt-4 space-y-3">
					{data && !data.mail_configured && (
						<div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
							Email isn&apos;t set up yet. Add <code>SMTP_HOST</code> and <code>MAIL_FROM</code> to <code>.env</code> and restart.
						</div>
					)}
					{error && <div className={errorBox} role="alert">{error}</div>}
					{notice && <div className={successBox} role="status">{notice}</div>}
				</div>

				{!data || !form ? (
					<p className="mt-6 text-sm text-slate-500">Loading…</p>
				) : (
					<>
						<section className={`${cardClass} mt-5`}>
							<div className="flex flex-wrap items-center justify-between gap-2">
								<h2 className="text-lg font-semibold">Schedule</h2>
								<span className="text-sm text-slate-500">
									{data.settings.enabled && data.next_run_at
										? `Next: ${dateTime(data.next_run_at)} (your time) to ${total} ${total === 1 ? "person" : "people"}`
										: "Paused"}
								</span>
							</div>

							<label className="mt-4 flex items-center gap-3 text-sm font-medium">
								<input type="checkbox" className="h-4 w-4" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
								Send the summary every day
							</label>

							<div className="mt-4 grid gap-4 sm:grid-cols-2">
								<label className={labelClass}>
									Time
									<input className={inputClass} type="time" value={form.send_time} required onChange={(e) => setForm({ ...form, send_time: e.target.value })} />
								</label>
								<label className={labelClass}>
									Time zone
									<input className={inputClass} list="digest-zones" value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
									<datalist id="digest-zones">
										{zones.map((zone) => <option key={zone} value={zone} />)}
									</datalist>
									{form.timezone !== browserZone && (
										<button type="button" className={btnLink} onClick={() => setForm({ ...form, timezone: browserZone })}>
											Use my time zone ({browserZone})
										</button>
									)}
								</label>
							</div>

							<fieldset className="mt-4 space-y-2 text-sm">
								<legend className="sr-only">Content</legend>
								<label className="flex items-center gap-3">
									<input type="checkbox" className="h-4 w-4" checked={form.include_upcoming} onChange={(e) => setForm({ ...form, include_upcoming: e.target.checked })} />
									Include upcoming items (stages starting soon, orders without a date)
								</label>
								<label className="flex items-center gap-3">
									<input type="checkbox" className="h-4 w-4" checked={form.include_progress} onChange={(e) => setForm({ ...form, include_progress: e.target.checked })} />
									Include progress of every active project
								</label>
								<label className="flex items-center gap-3">
									<input type="checkbox" className="h-4 w-4" checked={form.send_when_empty} onChange={(e) => setForm({ ...form, send_when_empty: e.target.checked })} />
									Send even on days when nothing needs attention
								</label>
							</fieldset>

							<button type="button" className={`${btnPrimary} mt-5`} disabled={busy === "settings"} onClick={saveSettings}>
								{busy === "settings" ? "Saving…" : "Save schedule"}
							</button>
						</section>

						<section className={`${cardClass} mt-5`}>
							<h2 className="text-lg font-semibold">Who gets it</h2>

							<h3 className="mt-4 text-sm font-semibold text-slate-700">Admins ({data.internal_recipients.length})</h3>
							<p className="text-xs text-slate-500">Every active admin, unless they turn it off under My account.</p>
							{data.internal_recipients.length === 0 ? (
								<p className="mt-2 text-sm text-slate-500">No admins have it turned on.</p>
							) : (
								<ul className="mt-2 flex flex-wrap gap-2">
									{data.internal_recipients.map((person) => (
										<li key={person.id} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-700">
											<strong>{person.name}</strong> · {ROLE_LABELS[person.role]}
										</li>
									))}
								</ul>
							)}

							<h3 className="mt-6 text-sm font-semibold text-slate-700">Owners, partners and others ({activeExternal})</h3>
							<p className="text-xs text-slate-500">People without an account. They can&apos;t sign in, so their copy has no links.</p>

							{data.recipients.length > 0 && (
								<ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
									{data.recipients.map((person) => (
										<li key={person.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm ${person.is_active ? "" : "opacity-60"}`}>
											<div className="min-w-0 flex-1">
												<strong>{person.name}</strong>
												{person.label && <span className="ml-2 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-800">{person.label}</span>}
												<span className="block truncate text-slate-500">{person.email}</span>
											</div>
											<button type="button" className={btnSecondary} disabled={busy === `r${person.id}`} onClick={() => updateRecipient(person, { is_active: !person.is_active })}>
												{person.is_active ? "Pause" : "Resume"}
											</button>
											<button type="button" className={btnDanger} disabled={busy === `r${person.id}`} onClick={() => removeRecipient(person)}>
												Remove
											</button>
										</li>
									))}
								</ul>
							)}

							<form onSubmit={addRecipient} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1.3fr_0.8fr_auto] sm:items-end">
								<label className={labelClass}>
									Name
									<input className={inputClass} required minLength={2} maxLength={120} value={newRecipient.name} onChange={(e) => setNewRecipient({ ...newRecipient, name: e.target.value })} />
								</label>
								<label className={labelClass}>
									Email
									<input className={inputClass} type="email" required value={newRecipient.email} onChange={(e) => setNewRecipient({ ...newRecipient, email: e.target.value })} />
								</label>
								<label className={labelClass}>
									Role (optional)
									<input className={inputClass} list="recipient-labels" maxLength={60} placeholder="Owner" value={newRecipient.label} onChange={(e) => setNewRecipient({ ...newRecipient, label: e.target.value })} />
									<datalist id="recipient-labels">
										<option value="Owner" />
										<option value="Partner" />
										<option value="Investor" />
										<option value="Director" />
									</datalist>
								</label>
								<button type="submit" className={btnPrimary} disabled={busy === "add"}>
									{busy === "add" ? "Adding…" : "Add"}
								</button>
							</form>
						</section>

						<section className={`${cardClass} mt-5`}>
							<div className="flex flex-wrap items-center justify-between gap-3">
								<h2 className="text-lg font-semibold">Preview and send</h2>
								<div className="flex flex-wrap gap-2">
									<button type="button" className={btnSecondary} disabled={busy === "preview"} onClick={() => loadPreview("internal")}>
										Preview admin copy
									</button>
									<button type="button" className={btnSecondary} disabled={busy === "preview"} onClick={() => loadPreview("external")}>
										Preview owner copy
									</button>
								</div>
							</div>

							{preview && (
								<div className="mt-4">
									<p className="text-sm">
										<span className="text-slate-500">Subject:</span> <strong>{preview.subject}</strong>
										<span className="ml-2 text-xs text-slate-500">({audience === "internal" ? "admin copy" : "owner and partner copy"})</span>
									</p>
									<iframe
										title="Daily summary preview"
										sandbox=""
										srcDoc={preview.html}
										className="mt-2 h-[480px] w-full rounded-xl border border-slate-200 bg-white"
									/>
								</div>
							)}

							<div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200 pt-4">
								<button type="button" className={btnSecondary} disabled={!data.mail_configured || busy === "test"} onClick={() => send(true)}>
									{busy === "test" ? "Sending…" : "Send a test to me"}
								</button>
								<button type="button" className={btnPrimary} disabled={!data.mail_configured || total === 0 || busy === "send"} onClick={() => send(false)}>
									{busy === "send" ? "Sending…" : `Send to everyone now (${total})`}
								</button>
							</div>
						</section>

						<section className={`${cardClass} mt-5`}>
							<h2 className="text-lg font-semibold">Recent sends</h2>
							{data.runs.length === 0 ? (
								<p className="mt-2 text-sm text-slate-500">Nothing sent yet.</p>
							) : (
								<div className="mt-3 overflow-x-auto">
									<table className="w-full min-w-[520px] text-left text-sm">
										<thead className="text-xs text-slate-500">
											<tr>
												<th className="py-2 pr-3 font-medium">When</th>
												<th className="py-2 pr-3 font-medium">Type</th>
												<th className="py-2 pr-3 font-medium">Result</th>
												<th className="py-2 pr-3 font-medium">People</th>
												<th className="py-2 font-medium">Items</th>
											</tr>
										</thead>
										<tbody className="divide-y divide-slate-100">
											{data.runs.map((item) => (
												<tr key={item.id} className="align-top">
													<td className="py-2 pr-3">{dateTime(item.started_at)}</td>
													<td className="py-2 pr-3">{TRIGGER_LABELS[item.trigger]}</td>
													<td className="py-2 pr-3">
														<span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[item.status]}`}>{item.status}</span>
														{item.error && <span className="mt-1 block max-w-[320px] whitespace-pre-line text-xs text-slate-500">{item.error}</span>}
													</td>
													<td className="py-2 pr-3">
														{item.recipient_count}
														{item.failed_count > 0 && <span className="text-red-700"> ({item.failed_count} failed)</span>}
													</td>
													<td className="py-2">{item.item_count}</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</section>
					</>
				)}
			</main>
		</RequirePermission>
	);
}
