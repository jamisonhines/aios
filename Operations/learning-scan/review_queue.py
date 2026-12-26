"""Assemble the dated Review Queue report from scan results."""
from pathlib import Path


def is_actionable(promote, reopened, rnd):
    return bool(promote or reopened or rnd)


def _engagement_section(adapt):
    lines = ["## Engagement", ""]
    stats = adapt.get("stats", {})
    for t in ("reopened", "promote", "rnd"):
        s = stats.get(t, {})
        ar = s.get("act_rate", 0.0)
        st = s.get("ignore_streak", 0)
        tot = s.get("total", 0)
        lines.append(f"- {t}: act-rate {ar:.0%}, ignore-streak {st}, n={tot}")
    suppressed = adapt.get("suppressed") or set()
    if suppressed:
        lines.append(f"- suppressed this run: {', '.join(sorted(suppressed))}")
    else:
        lines.append("- suppressed this run: none")
    lines.append("")
    return lines


def build_report(promote, reopened, rnd, metrics, date_str, adapt=None, generated=None):
    lines = [f"# Review Queue {date_str}", ""]
    if generated:
        lines.extend([f"generated: {generated}", ""])
    lines.append("## Metrics")
    lines.append(f"- recurrence_rate: {metrics['recurrence_rate']:.3f} "
                 f"({metrics.get('recurrence_numerator', 0)} of {metrics.get('recurrence_denominator', 0)} sigs)")
    gor = metrics["graduated_open_ratio"]
    gor_str = "inf" if gor == float("inf") else f"{gor:.2f}"
    lines.append(f"- graduated-vs-open: {gor_str}")
    lines.append(f"- active lessons (LESSONS.md): {metrics['lessons_active']}")
    lines.append("")
    if adapt is not None:
        lines.extend(_engagement_section(adapt))

    if not is_actionable(promote, reopened, rnd):
        lines.append("## Nothing ready")
        lines.append("No promote-ready lessons, no reopened lessons, no ready R&D items.")
        return "\n".join(lines) + "\n"

    if reopened:
        lines.append("## REOPENED (a fix did not stick, escalate)")
        for e in reopened:
            lines.append(f"- `{e.sig}` ({e.id}, occurrences {e.occurrences}): {e.lesson}")
        lines.append("")

    if promote:
        lines.append("## Promote (Rule of Three or big-obvious)")
        for e in promote:
            lines.append(f"- `{e.sig}` (occurrences {e.occurrences}): {e.lesson} "
                         f"-> route via WS-003")
        lines.append("")

    if rnd:
        lines.append("## Ready R&D items")
        for item in rnd:
            lines.append(f"- [{item['source']}] {item['label']}")
        lines.append("")

    return "\n".join(lines) + "\n"


def write_report(report_text, scans_dir, date_str):
    scans_dir = Path(scans_dir)
    scans_dir.mkdir(parents=True, exist_ok=True)
    path = scans_dir / f"{date_str}-review-queue.md"
    path.write_text(report_text, encoding="utf-8")
    return path
