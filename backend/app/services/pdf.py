import io
from xml.sax.saxutils import escape

from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer

from app.models.project import Project
from app.models.report import DailyReport

SECTIONS = [
    ("work_completed", "Work completed"),
    ("workforce", "Workforce"),
    ("equipment", "Equipment"),
    ("materials", "Materials"),
    ("delays_and_issues", "Delays and issues"),
    ("safety_observations", "Safety observations"),
    ("next_steps", "Next steps"),
]


def build_pdf(report: DailyReport, project: Project) -> bytes:
    styles = getSampleStyleSheet()
    buffer = io.BytesIO()

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=18 * mm,
        rightMargin=18 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=f"Daily report {project.code} {report.report_date}",
    )

    def p(text: str, style: str = "BodyText") -> Paragraph:
        return Paragraph(escape(text).replace("\n", "<br/>"), styles[style])

    story = [
        p("Daily Site Report", "Title"),
        p(f"{project.name} ({project.code})", "Heading2"),
        p(
            f"Date: {report.report_date}   Client: {project.client_name}\n"
            f"Location: {project.location}\n"
            f"Supervisor: {report.author_name}   Weather: {report.weather or 'n/a'}"
        ),
        Spacer(1, 6 * mm),
    ]

    content = report.content or {}

    if content.get("summary"):
        story += [p("Summary", "Heading3"), p(content["summary"]), Spacer(1, 3 * mm)]

    for key, title in SECTIONS:
        items = content.get(key) or []

        if not items:
            continue

        story.append(p(title, "Heading3"))
        story += [p(f"• {item}") for item in items]
        story.append(Spacer(1, 3 * mm))

    story.append(Spacer(1, 6 * mm))

    if report.approved_at:
        story.append(
            Paragraph(
                escape(
                    f"Approved by {report.approved_by} on "
                    f"{report.approved_at:%Y-%m-%d %H:%M %Z}"
                ),
                styles["Italic"],
            )
        )
    else:
        story.append(
            Paragraph(
                '<font color="#b45309">DRAFT - not yet approved</font>',
                styles["Italic"],
            )
        )

    doc.build(story)

    return buffer.getvalue()
