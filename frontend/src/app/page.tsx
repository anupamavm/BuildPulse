import Link from "next/link";

export default function Home() {
	return (
		<main className="page">
			<div className="eyebrow">CONSTRUCTION OPERATIONS</div>

			<h1>Construction Site Reporter</h1>

			<p className="intro">
				Turn site notes, photos and voice recordings into structured daily
				reports that supervisors can review, approve and export as PDF.
			</p>

			<div className="quick-links">
				<section className="next-card">
					<h2>1. Pick a project</h2>
					<p className="hint">
						Create a construction project, or open an existing one.
					</p>
					<Link
						className="primary-link"
						href="/projects">
						Manage projects →
					</Link>
				</section>

				<section className="next-card">
					<h2>2. Create a daily report</h2>
					<p className="hint">
						From a project card choose &quot;Daily reports&quot;, add notes and
						upload media.
					</p>
				</section>

				<section className="next-card">
					<h2>3. Generate, review, approve</h2>
					<p className="hint">
						Let AI draft the report, edit it, then approve and download the
						PDF.
					</p>
				</section>
			</div>
		</main>
	);
}
