import Link from "next/link";

export default function Home() {
	return (
		<main className="mx-auto mb-16 mt-10 w-[calc(100%-40px)] max-w-[1000px] max-sm:mt-6">
			<div className="text-xs font-bold tracking-[0.12em] text-slate-500">
				CONSTRUCTION OPERATIONS
			</div>

			<h1 className="my-3.5 text-4xl font-bold tracking-tight sm:text-5xl">
				Construction Site Reporter
			</h1>

			<p className="max-w-[680px] text-base leading-7 text-slate-500">
				Turn site notes, photos and voice recordings into structured daily
				reports that supervisors can review, approve and export as PDF.
			</p>

			<div className="mt-7 grid gap-5 sm:grid-cols-3">
				<section className="rounded-2xl border border-slate-200 bg-white p-6">
					<h2>1. Pick a project</h2>
					<p className="text-sm leading-6 text-slate-500">
						Create a construction project, or open an existing one.
					</p>
					<Link
						className="mt-4 inline-flex font-semibold text-blue-700 hover:text-blue-800"
						href="/projects">
						Manage projects →
					</Link>
				</section>

				<section className="rounded-2xl border border-slate-200 bg-white p-6">
					<h2>2. Create a daily report</h2>
					<p className="text-sm leading-6 text-slate-500">
						From a project card choose &quot;Daily reports&quot;, add notes and
						upload media.
					</p>
				</section>

				<section className="rounded-2xl border border-slate-200 bg-white p-6">
					<h2>3. Generate, review, approve</h2>
					<p className="text-sm leading-6 text-slate-500">
						Let AI draft the report, edit it, then approve and download the
						PDF.
					</p>
				</section>
			</div>
		</main>
	);
}
