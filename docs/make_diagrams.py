"""Draws the animated diagrams in the README.

    python docs/make_diagrams.py     rewrites docs/diagrams/*.svg

The SVGs use CSS animation and no scripts, so they play on GitHub. The hero
replays a real pipeline run from the live demo's recording
(frontend/src/demo/data). Times are in seconds. Standard library only.
"""

import json
import math
from datetime import datetime
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(__file__).resolve().parent / "diagrams"
RECORDING = ROOT / "frontend/src/demo/data/project-nyc-taxi-half-year.json"

# The dark theme's colours (frontend/src/shared/design-system/tokens.css)
CANVAS, CARD, RAISED, LINE, EDGE = "#1b2534", "#223044", "#2a3950", "#3f516d", "#5b7192"
HEADING, BODY, MUTED = "#f3f6fa", "#c9d3e1", "#afbccf"
LAMP, GOOD, BAD, INFO, HISTORY = "#ffc27a", "#7cc5a4", "#ff9a89", "#94c0f5", "#7f97b8"
MONO = "ui-monospace,'SF Mono',Consolas,'Liberation Mono',monospace"


def rounded_path(points, radius=14):
    """A path through the points with rounded corners. Returns (path, length)."""
    d, length, at = f"M{points[0][0]:g} {points[0][1]:g}", 0.0, points[0]
    for before, corner, after in zip(points, points[1:], points[2:]):
        a, b = math.dist(before, corner), math.dist(corner, after)
        r = min(radius, a / 2, b / 2)
        enter = [c + (p - c) * r / a for c, p in zip(corner, before)]
        leave = [c + (p - c) * r / b for c, p in zip(corner, after)]
        length += math.dist(at, enter) + 1.62 * r
        d += f"L{enter[0]:g} {enter[1]:g}Q{corner[0]:g} {corner[1]:g} {leave[0]:g} {leave[1]:g}"
        at = leave
    return d + f"L{points[-1][0]:g} {points[-1][1]:g}", length + math.dist(at, points[-1])


class Diagram:
    def __init__(self, name, width, height, seconds, title):
        self.name, self.width, self.height, self.seconds, self.title = name, width, height, seconds, title
        self.css, self.back, self.front = [], [], []  # edges go behind nodes

    def animate(self, frames, timing="linear"):
        """Frames are (time, css) pairs. Returns the class name that plays them."""
        assert all(a[0] <= b[0] for a, b in zip(frames, frames[1:])), f"{self.name}: out of order {frames}"
        assert frames[-1][0] <= self.seconds, f"{self.name}: too late {frames}"
        name = f"a{len(self.css)}"
        body = "".join(f"{100 * t / self.seconds:.3f}%{{{css}}}" for t, css in frames)
        self.css.append(f"@keyframes {name}{{{body}}}.{name}{{animation:{name} {self.seconds:g}s {timing} infinite}}")
        return name

    def shown(self, start, end=None, fade=0.25):
        """A class that is visible from start to end, or to the end of the loop."""
        end = self.seconds - 0.4 if end is None else end
        return self.animate([(0, "opacity:0"), (start, "opacity:0"), (start + fade, "opacity:1"), (end, "opacity:1"),
                             (min(end + fade, self.seconds), "opacity:0"), (self.seconds, "opacity:0")])

    def text(self, x, y, words, size=14, color=MUTED, anchor="start", weight=400, cls="", mono=False, hidden=False):
        """`hidden` is how the text rests when nothing animates."""
        extra = (f' class="{cls}"' if cls else "") + (f' font-family="{MONO}"' if mono else "") + (' opacity="0"' if hidden else "")
        self.front.append(f'<text x="{x:g}" y="{y:g}" font-size="{size}" fill="{color}" font-weight="{weight}" '
                          f'text-anchor="{anchor}"{extra}>{escape(words)}</text>')

    def group(self, x, y, width, height, label, color=LINE, dashed=False):
        dash = ' stroke-dasharray="6 5"' if dashed else ""
        self.back.append(f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="16" fill="{CARD}" fill-opacity=".45" stroke="{color}" stroke-width="1.5"{dash}/>')
        self.text(x + 18, y + 27, label, 13, weight=600)

    def node(self, x, y, width, height, title, lines=(), color=EDGE, lit=(), glow=LAMP):
        """A box centred on x, y that lights up during each (start, end) window."""
        box = f'x="{x - width / 2:g}" y="{y - height / 2:g}" width="{width}" height="{height}" rx="10"'
        self.front.append(f'<rect {box} fill="{RAISED}" stroke="{color}" stroke-width="1.5"/>')
        for a, b in lit:
            self.front.append(f'<rect {box} class="{self.shown(a, b)}" opacity="0" fill="{glow}" fill-opacity=".13" stroke="{glow}" stroke-width="2.5"/>')
        top = y + 5 - 9 * len(lines)
        self.text(x, top, title, 15, HEADING, "middle", 600)
        for i, line in enumerate(lines, 1):
            self.text(x, top + 18 * i + 1, line, 12.5, anchor="middle")

    def edge(self, points, runs=(), color=LAMP, dashed=False):
        """An arrow. A light travels along it during each (start, end) run."""
        d, length = rounded_path(points)
        (x0, y0), (x1, y1) = points[-2:]
        dash = ' stroke-dasharray="5 5"' if dashed else ""
        self.back.append(f'<path d="{d}" fill="none" stroke="{EDGE}" stroke-width="1.75"{dash}/>')
        turn = math.degrees(math.atan2(y1 - y0, x1 - x0))
        self.back.append(f'<path d="M0 0L-9 -5V5Z" fill="{EDGE}" transform="translate({x1:g} {y1:g}) rotate({turn:g})"/>')
        size = min(44, length * 0.55)
        for a, b in runs:
            before, after = f"stroke-dashoffset:{size + 6:.1f}px", f"stroke-dashoffset:{-length - 6:.1f}px"
            cls = self.animate([(0, before), (a, before), (b, after), (self.seconds, after)])
            self.back.append(f'<path class="{cls}" d="{d}" fill="none" stroke="{color}" stroke-width="4" stroke-linecap="round" '
                             f'stroke-dasharray="{size:.1f} {2 * length + 200:.1f}" stroke-dashoffset="{size + 6:.1f}"/>')

    def wordmark(self, x, y, size=17):
        self.front.append(f'<text x="{x}" y="{y}" font-size="{size}" font-weight="600" fill="{HEADING}">'
                          f'<tspan fill="{LAMP}">[</tspan>OpenScale<tspan fill="{LAMP}">]</tspan></text>')

    def save(self):
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{self.width}" height="{self.height}" '
               f'viewBox="0 0 {self.width} {self.height}" role="img" font-family="\'IBM Plex Sans\',\'Segoe UI\',system-ui,'
               f'-apple-system,Helvetica,Arial,sans-serif">\n<title>{escape(self.title)}</title>\n<style>\n'
               + "\n".join(self.css)
               + "\n@media (prefers-reduced-motion:reduce){*{animation:none!important}}\n</style>\n"
               + f'<rect width="{self.width}" height="{self.height}" rx="16" fill="{CANVAS}"/>\n'
               + "\n".join(self.back + self.front) + "\n</svg>\n")
        OUT.mkdir(exist_ok=True)
        (OUT / f"{self.name}.svg").write_text(svg, encoding="utf-8", newline="\n")
        print(f"{self.name}.svg  {len(svg) / 1024:.0f} KB")


def hero():
    """The real half_year run: when each step started and ended, how many rows
    it wrote, and the chart it ends in."""
    recording = json.loads(RECORDING.read_text(encoding="utf-8"))
    run = next(r for r in recording["pipelineRuns"] if r["pipelineName"] == "half_year" and r["status"] == "succeeded")
    jobs = {j["id"]: j for j in recording["jobRuns"]}
    when = lambda t: datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp()
    began = min(when(jobs[j["runId"]]["startedAt"]) for j in run["jobs"])
    length = when(run["finishedAt"]) - began
    play, lead = 9.0, 0.6  # the whole run, squeezed into nine seconds
    at = lambda t: lead + (when(t) - began) / length * play
    steps = {run["steps"][j["stepIndex"]]["id"]: jobs[j["runId"]] for j in run["jobs"]}
    done = lead + play
    d = Diagram("hero", 960, 540, done + 4.2,
                f"A real OpenScale pipeline run: {len(steps)} steps turn six months of New York taxi trips into summary tables and a chart")

    d.wordmark(32, 44)
    d.text(172, 44, "Pipelines / half_year", 14)
    d.front.append(f'<g class="{d.shown(lead, done)}" opacity="0"><rect x="816" y="24" width="112" height="30" rx="15" fill="{LAMP}" fill-opacity=".16"/>'
                   f'<circle cx="836" cy="39" r="4.5" fill="{LAMP}"/></g>')
    d.text(849, 44, "Running", 14, LAMP, weight=600, cls=d.shown(lead, done), hidden=True)
    d.front.append(f'<g class="{d.shown(done + .1)}"><rect x="804" y="24" width="124" height="30" rx="15" fill="{GOOD}" fill-opacity=".16"/>'
                   f'<path d="M818 39l4 4 8-9" fill="none" stroke="{GOOD}" stroke-width="2.5" stroke-linecap="round"/></g>')
    d.text(838, 44, "Succeeded", 14, GOOD, weight=600, cls=d.shown(done + .1))

    # The graph
    months = [(f"clean_{m:02}", name) for m, name in enumerate(("January", "February", "March", "April", "May", "June"), 1)]
    second = [("daily", "Each day"), ("hourly", "Hour by weekday"), ("by_zone", "Pickup zones"),
              ("flows", "Between boroughs"), ("payments", "Payments"), ("sample", "Model sample")]
    row = lambda i: 124 + 66 * i
    million = lambda n: f"{n / 1e6:.1f}M rides" if n >= 1e6 else f"{n:,} rows"
    bus_in, bus_out = 238, 268
    top, bottom = row(0), row(5)
    d.text(34, 84, "Clean each month", 13)
    d.text(302, 84, "Summarise", 13)

    def step(key, label, x, y, width):
        job = steps[key]
        a, b = at(job["startedAt"]), at(job["finishedAt"])
        b = max(b, a + .3)
        box = f'x="{x}" y="{y - 23}" width="{width}" height="46" rx="10"'
        d.front.append(f'<rect {box} fill="{RAISED}" stroke="{LINE}" stroke-width="1.5"/>')
        d.front.append(f'<rect {box} class="{d.shown(a, b, .12)}" opacity="0" fill="{LAMP}" fill-opacity=".14" stroke="{LAMP}" stroke-width="2.5"/>')
        d.front.append(f'<rect {box} class="{d.shown(b)}" fill="none" stroke="{GOOD}" stroke-width="1.5"/>')
        d.text(x + 14, y - 3, label, 14, HEADING, weight=600)
        d.text(x + 14, y + 14, million(job["rowsProcessed"]), 12, cls=d.shown(b))
        d.front.append(f'<path class="{d.shown(b)}" d="M{x + width - 26} {y}l4 4 8-9" fill="none" stroke="{GOOD}" stroke-width="2.5" stroke-linecap="round"/>')
        return a, b

    cleaned = []
    for i, (key, label) in enumerate(months):
        cleaned.append((step(key, label, 32, row(i), 176)[1], steps[key]["rowsProcessed"]))
        d.back.append(f'<path d="M208 {row(i)}H{bus_in}" stroke="{EDGE}" stroke-width="1.75"/>')
    d.back.append(f'<path d="M{bus_in} {top}V{bottom}M{bus_in} {(top + bottom) / 2}H{bus_out}M{bus_out} {top}V{bottom}" fill="none" stroke="{EDGE}" stroke-width="1.75"/>')
    gate = max(b for b, _ in cleaned)
    for i, (key, label) in enumerate(second):
        a, _ = step(key, label, 302, row(i), 190)
        middle = (top + bottom) / 2
        run_in = (max(gate - .1, a - .5), a + .15)
        d.edge([(bus_in, middle), (bus_out, middle), (bus_out, row(i)), (299, row(i))], [run_in])

    # What comes out of it
    x0, width = 532, 396
    d.back.append(f'<rect x="{x0}" y="84" width="{width}" height="416" rx="14" fill="{CARD}" stroke="{LINE}" stroke-width="1.5"/>')
    d.text(x0 + 24, 116, "Rides cleaned so far", 13)
    cleaned.sort()
    total, last = 0, lead
    for i, (b, rows) in enumerate([*cleaned, (None, 0)]):
        final = b is None
        if not final and b - last < .05:  # two months finished together
            total += rows
            continue
        words = f"{total / 1e6:.1f} million" if total else "0"
        cls = d.shown(last, fade=.01) if final else d.shown(last, b, .01)
        d.text(x0 + 24, 156, words, 34, HEADING, weight=600, cls=cls, hidden=not final)
        total, last = total + rows, b
    d.text(x0 + 24, 204, "Trips by hour of day", 13)
    sql = next(q["sql"] for q in recording["get"]["/api/projects/nyc-taxi-half-year/saved-queries"] if q["name"] == "trips_by_hour")
    hours = recording["queries"][sql]["rows"]
    peak, start = max(v for _, v in hours), at(steps["hourly"]["finishedAt"])
    base, tall, gap = 462, 222, (width - 48) / len(hours)
    for value in (.5, 1):
        d.back.append(f'<path d="M{x0 + 24} {base - tall * value:g}H{x0 + width - 24}" stroke="{LINE}" stroke-width="1"/>')
    d.text(x0 + width - 24, base - tall - 5, f"{peak / 1e6:.1f} million", 11, anchor="end")
    for i, (hour, trips) in enumerate(hours):
        grow = start + .03 * i
        cls = d.animate([(0, "transform:scaleY(0)"), (grow, "transform:scaleY(0)"), (grow + .35, "transform:scaleY(1)"),
                         (d.seconds - .4, "transform:scaleY(1)"), (d.seconds, "transform:scaleY(0)")], "ease-out")
        h = tall * trips / peak
        d.front.append(f'<rect class="{cls}" style="transform-origin:0 {base}px" x="{x0 + 24 + gap * i + 1.5:.1f}" y="{base - h:.1f}" width="{gap - 3:.1f}" height="{h:.1f}" rx="3" fill="{LAMP if trips == peak else HISTORY}"/>')
        if hour % 6 == 0:
            d.text(x0 + 24 + gap * (i + .5), base + 20, f"{hour}:00", 11, anchor="middle")
    d.text(32, 520, f"A recorded run. It took {length:.0f} seconds on one PC.", 12.5)
    d.save()


def architecture():
    d = Diagram("architecture", 960, 560, 10, "How OpenScale fits together")
    d.group(196, 24, 740, 512, "Your machine", LAMP, dashed=True)
    d.node(96, 232, 136, 76, "Browser", ["the console"], lit=[(0, .7), (4.2, 5)])
    d.node(340, 232, 180, 92, "control-plane", ["Go API: sign-in, roles,", "every request"], LAMP, lit=[(1, 2), (3.6, 4.2), (5.6, 6.2)])
    d.edge([(164, 220), (247, 220)], [(.4, 1.1)])
    d.edge([(250, 246), (167, 246)], [(3.8, 4.5)], GOOD)
    d.node(610, 116, 180, 72, "query-engine", ["DuckDB in a sandbox"], lit=[(2.2, 3.1)])
    d.node(610, 232, 180, 72, "worker", ["runs jobs, trains models"], lit=[(6.9, 8.6)])
    d.node(610, 348, 180, 72, "Jupyter and MLflow", ["notebooks, model runs"])
    d.edge([(430, 214), (474, 214), (474, 116), (517, 116)], [(1.7, 2.4)])
    d.edge([(430, 232), (517, 232)], [(6.1, 7)])
    d.text(504, 224, "Redis", 12, anchor="end")
    d.edge([(430, 250), (474, 250), (474, 348), (517, 348)])
    d.node(836, 174, 156, 92, "Data lake", ["Parquet files in MinIO,", "one folder a project"], INFO, lit=[(2.7, 3.3), (7.6, 8.8)], glow=INFO)
    d.edge([(700, 116), (728, 116), (728, 158), (755, 158)], [(2.4, 2.9)], INFO)
    d.edge([(700, 232), (728, 232), (728, 192), (755, 192)], [(7.2, 7.8)], INFO)
    d.node(836, 348, 156, 72, "Kafka", ["live streams"], INFO)
    d.edge([(700, 246), (742, 246), (742, 348), (755, 348)])
    d.node(340, 392, 180, 72, "Postgres", ["projects, runs, people"], INFO, lit=[(5.9, 6.6)], glow=INFO)
    d.edge([(340, 278), (340, 353)], [(5.7, 6.2)], INFO)
    d.node(610, 480, 180, 60, "Prometheus, Grafana", ["watch all of it"])
    d.node(96, 440, 136, 92, "AI provider", ["only if you add", "a key"], MUTED)
    d.edge([(250, 264), (222, 264), (222, 440), (167, 440)], dashed=True)
    d.save()


def one_job():
    beat, start = 1.0, .4
    people = [(96, "Browser", "you press Run"), (288, "control-plane", "Go"), (480, "Redis", "the queue"), (672, "worker", "Python, DuckDB"), (864, "Data lake", "MinIO")]
    X = {name: x for x, name, _ in people}
    messages = [("Browser", "control-plane", "run this job", LAMP), ("control-plane", "Redis", "queued", LAMP), ("Redis", "worker", "next job", LAMP),
                ("Data lake", "worker", "Parquet in", INFO), ("worker", "Redis", "each log line", GOOD), ("Redis", "control-plane", "log line", GOOD),
                ("control-plane", "Browser", "live, by WebSocket", GOOD), ("worker", "Data lake", "new dataset", INFO), ("worker", "Redis", "succeeded", GOOD),
                ("Redis", "control-plane", "succeeded", GOOD), ("control-plane", "Browser", "the run turns green", GOOD)]
    d = Diagram("job", 960, 640, start + beat * len(messages) + 1.4, "What happens when you run a job")
    for x, *_ in people:
        d.back.append(f'<path d="M{x} 88V618" stroke="{LINE}" stroke-width="1.5" stroke-dasharray="3 6"/>')
    busy = {name: [] for name in X}
    for i, (a, b, words, color) in enumerate(messages):
        t, y = start + i * beat, 134 + 44 * i
        way = 1 if X[b] > X[a] else -1
        d.edge([(X[a] + 5 * way, y), (X[b] - 5 * way, y)], [(t, t + .85)], color)
        middle = (X[a] + X[b]) / 2
        d.text(middle, y - 9, words, 13.5, BODY, "middle")
        d.text(middle, y - 9, words, 13.5, color, "middle", 400, d.shown(t, t + .8, .12), hidden=True)
        busy[b].append((t + .55, t + .95))
    for x, name, line in people:
        d.node(x, 54, 158, 60, name, [line], lit=busy[name])
    d.save()


def sandbox():
    d = Diagram("sandbox", 960, 400, 9, "A query can open its own project's files and nothing else")
    d.node(108, 200, 156, 84, "Someone's SQL", ["even a viewer's,", "even an AI's"], lit=[(0, .7)])
    d.node(330, 200, 168, 84, "control-plane", ["are they in this", "project?"], lit=[(1.2, 1.9)])
    d.node(560, 200, 172, 84, "query-engine", ["locked before the", "SQL runs"], LAMP, lit=[(2.5, 3.4), (4.6, 5), (6, 6.4)])
    d.edge([(186, 200), (243, 200)], [(.6, 1.3)])
    d.edge([(414, 200), (471, 200)], [(1.8, 2.6)])
    targets = [(64, "This project's files", "opened", GOOD, 3.3), (200, "Another project's files", "refused", BAD, 4.8), (336, "The network, the disk", "refused", BAD, 6.2)]
    for y, title, verdict, color, t in targets:
        d.node(836, y, 192, 66, title, [""], color, lit=[(t + .7, 8.3)], glow=color)
        d.text(836, y + 15, verdict, 13, color, "middle", 600)
        points = [(646, 200), (690, 200), (690, y), (737, y)] if y != 200 else [(646, 200), (737, 200)]
        d.edge(points, [(t, t + .8)], color)
    d.save()


def assistant():
    d = Diagram("assistant", 960, 420, 11, "The assistant reads as you, and only proposes changes")
    d.node(108, 120, 156, 84, "You ask", ["“chart the average", "fare per month”"], lit=[(0, .8)])
    d.node(360, 120, 172, 84, "Assistant", ["works inside your", "control-plane"], LAMP, lit=[(1.2, 2), (4, 5)])
    d.edge([(186, 120), (271, 120)], [(.6, 1.4)])
    d.node(630, 120, 184, 84, "Read-only tools", ["see what your own", "role can see"], lit=[(2.4, 3.3)])
    d.edge([(446, 106), (535, 106)], [(1.9, 2.6)])
    d.edge([(538, 134), (449, 134)], [(3.2, 4.1)], GOOD)
    d.node(862, 120, 132, 72, "Your data", ["in the lake"], INFO, lit=[(2.8, 3.4)], glow=INFO)
    d.edge([(722, 120), (793, 120)], [(2.7, 3.1)], INFO)
    d.node(360, 320, 172, 84, "Suggestion", ["a card, nothing", "changed yet"], lit=[(5.4, 6.8)])
    d.edge([(360, 162), (360, 275)], [(4.8, 5.6)])
    d.node(630, 320, 184, 84, "A person clicks Apply", ["or Dismiss"], GOOD, lit=[(7.2, 8.2)], glow=GOOD)
    d.edge([(446, 320), (535, 320)], [(6.6, 7.4)])
    d.node(862, 320, 132, 72, "It happens", ["as that person"], GOOD, lit=[(8.7, 10.2)], glow=GOOD)
    d.edge([(722, 320), (793, 320)], [(8, 8.9)], GOOD)
    d.node(108, 320, 156, 84, "Claude or Groq", ["sees the question and", "what was read for it"], MUTED, lit=[(1.7, 2.2), (4.2, 4.7)])
    d.edge([(320, 162), (320, 222), (108, 222), (108, 275)], [(1.4, 2.1)], dashed=True)
    d.save()


if __name__ == "__main__":
    for draw in (architecture, one_job, sandbox, assistant, hero):
        draw()
