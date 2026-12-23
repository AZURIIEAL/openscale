"""Draws the animated diagrams in the READMEs.

    python docs/make_diagrams.py     rewrites docs/diagrams/*.svg

The SVGs use CSS animation and no scripts, so they play on GitHub. Those with
figures in them (hero, dataset, rules, workers, training, stream) take them from
the live demo's recording (frontend/src/demo/data), so they are real. Times are
in seconds. Standard library only.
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


# ------------------------------------------------------- how each part works

def recording(slug):
    return json.loads((ROOT / f"frontend/src/demo/data/project-{slug}.json").read_text(encoding="utf-8"))


def seconds(stamp):
    return datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp()


def label(x, y, words, size=13, color=MUTED, anchor="start", weight=400, mono=False):
    """One line of text, to put inside a group that fades as a whole."""
    font = f' font-family="{MONO}"' if mono else ""
    return f'<text x="{x:g}" y="{y:g}" font-size="{size}" fill="{color}" font-weight="{weight}" text-anchor="{anchor}"{font}>{escape(words)}</text>'


def card(x, y, width, height, fill=CARD, stroke=LINE):
    return f'<rect x="{x:g}" y="{y:g}" width="{width:g}" height="{height:g}" rx="12" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>'


def during(d, start, end, body, rest=False):
    """Shows a group from start to end. `rest`: visible when nothing animates."""
    d.front.append(f'<g class="{d.shown(start, end)}"{"" if rest else " opacity=" + chr(34) + "0" + chr(34)}>{body}</g>')


def dataset():
    """The penguins file: one "NA" turns a number column into text, and choosing a type fixes it."""
    preview = recording("penguins")["get"]["/api/projects/penguins/datasets/penguins_raw/preview?limit=20"]
    names = [c["name"] for c in preview["columns"]]
    pick = [names.index(n) for n in ("species", "bill_length_mm", "year")]
    rows = [[str(r[i]) for i in pick] for r in preview["rows"][:6]]
    d = Diagram("dataset", 960, 430, 13.5, "How a file becomes a dataset")
    d.back.append(card(24, 76, 262, 262))
    d.text(44, 60, "penguins.csv", 15, HEADING, weight=600)
    d.text(44, 104, "species,bill_length_mm,year", 13, MUTED, mono=True)
    for i, row in enumerate(rows):
        d.text(44, 138 + 34 * i, ",".join(row), 13.5, BAD if "NA" in row else BODY, mono=True)
    d.node(430, 206, 178, 118, "worker", ["reads the file", "works out each type", "writes Parquet"], LAMP, lit=[(1.2, 2.8), (7.6, 9)])
    d.edge([(288, 206), (338, 206)], [(.5, 1.4), (6.9, 7.8)])
    d.edge([(521, 206), (571, 206)], [(2.5, 3.2), (8.7, 9.4)], GOOD)
    x0 = 576
    d.back.append(card(x0, 76, 360, 262))
    d.text(x0 + 20, 60, "penguins_raw, a dataset", 15, HEADING, weight=600)
    columns = [(x0 + 20, "species", "text"), (x0 + 128, "bill_length_mm", None), (x0 + 276, "year", "number")]
    for x, name, kind in columns:
        d.text(x, 104, name, 13, BODY, weight=600)
        if kind:
            d.text(x, 122, kind, 12, GOOD, cls=d.shown(3.1))
    x = columns[1][0]
    during(d, 3.1, 8.9, label(x, 122, "text", 12, BAD))
    during(d, 9.3, None, label(x, 122, "number", 12, GOOD), rest=True)
    d.back.append(f'<path d="M{x0} 132H{x0 + 360}" stroke="{LINE}" stroke-width="1.5"/>')
    for i, (species, length, year) in enumerate(rows):
        y, t = 156 + 32 * i, 3.2 + .1 * i
        d.text(columns[0][0], y, species, 13.5, BODY, cls=d.shown(t))
        d.text(columns[2][0], y, year, 13.5, BODY, cls=d.shown(t))
        if length == "NA":
            during(d, t, 9.0, label(x, y, "NA", 13.5, BAD))
            during(d, 9.3 + .1 * i, None, label(x, y, "empty", 13.5, MUTED), rest=True)
        else:
            during(d, t, 9.0, label(x, y, f"“{length}”", 13.5))
            during(d, 9.3 + .1 * i, None, label(x, y, length, 13.5, HEADING), rest=True)
    for a, b, words, color in ((0.1, 2.9, "Upload a file or give a URL. The original is kept, untouched.", BODY),
                               (3.2, 6.3, "One “NA” is enough to make the whole column text.", BAD),
                               (6.5, 9.1, "You pick “number” on the Columns tab, and the file is read again.", LAMP),
                               (9.4, None, "Values that don’t fit are left empty and counted, never guessed.", GOOD)):
        during(d, a, b, label(480, 388, words, 15, color, "middle", 600), rest=b is None)
    d.save()


def rules():
    """The taxi sample's real report: what each rule took out of 3.5 million trips."""
    data = recording("nyc-taxi-sample")
    report = next(r for r in data["jobRuns"] if r["jobType"] == "validate" and r["status"] == "succeeded")["metrics"]
    when = {r["id"]: r["when"] for r in next(x for x in data["get"]["/api/projects/nyc-taxi-sample/datasets"] if x["name"] == "trips")["rules"]}
    shown = [r for r in report["rules"] if r["assigned"]] + [next(r for r in report["rules"] if r["tier"] == "flag" and r["hits"]),
                                                             next(r for r in report["rules"] if r["tier"] == "monitor" and r["hits"])]
    colors = {"reject": BAD, "quarantine": LAMP, "flag": INFO, "monitor": HISTORY}
    ends = {"reject": "dropped", "quarantine": "set aside in a file", "flag": "kept, and marked", "monitor": "kept, only counted"}
    top, step = 100, 50
    bottom = top + step * len(shown)
    d = Diagram("rules", 960, bottom + 92, 12, f"Quality rules at work on {report['rows_in']:,} taxi trips")
    d.text(32, 46, f"{report['rows_in']:,} trips come in", 18, HEADING, weight=600)
    d.text(928, 46, "January 2025, as the city published it", 13, anchor="end")
    d.text(136, 82, "Condition that marks a bad row", 12.5)
    d.text(700, 82, "What happens", 12.5, anchor="end")
    d.text(928, 82, "Trips", 12.5, anchor="end")
    d.back.append(f'<rect x="32" y="66" width="80" height="{bottom - 46}" rx="14" fill="{CARD}" stroke="{LINE}" stroke-width="1.5"/>')
    level = lambda i: top + step * i + step / 2
    speed = 62.0
    fall = lambda y: (y - 60) / speed
    for i, r in enumerate(shown):
        y, color = level(i), colors[r["tier"]]
        d.back.append(f'<rect x="124" y="{y - 20}" width="816" height="40" rx="10" fill="{RAISED}" fill-opacity=".6"/>')
        d.back.append(f'<path d="M40 {y}H104" stroke="{color}" stroke-width="2" stroke-opacity=".55" stroke-dasharray="4 5"/>')
        d.text(138, y + 5, when[r["id"]], 13, HEADING, mono=True)
        d.text(700, y + 5, ends[r["tier"]], 13.5, color, "end", 600)
        count = r["assigned"] if r["assigned"] else r["hits"]
        d.text(926, y + 5, f"{count:,}", 15, color, "end", 600, d.shown(fall(y) + .9))
    # Trips fall past the rules. Some leave at the first rule they match.
    last = fall(bottom + 14)
    exits = [None, 0, None, 3, None, 2, None, 3, 1, None, 3, None, 4, None, None, 2, None, 3]
    for k, out in enumerate(exits):
        start, x = .1 + (11.2 - last - .5) * k / (len(exits) - 1), 48 + (k * 23) % 50
        color = BODY if out is None else colors[shown[out]["tier"]]
        place = lambda dx, dy: f"transform:translate({dx:g}px,{dy:g}px)"
        frames = [(0, "opacity:0;" + place(0, 0)), (start, "opacity:0;" + place(0, 0)), (start + .1, "opacity:1;" + place(0, 6))]
        if out is None:
            frames += [(start + last, "opacity:1;" + place(0, bottom - 46)), (start + last + .3, "opacity:0;" + place(0, bottom - 40))]
        else:
            y = level(out) - 60
            t = start + fall(level(out))
            frames += [(t, "opacity:1;" + place(0, y)), (t + .15, "opacity:.45;" + place(140 - x, y)), (t + .7, "opacity:.45;" + place(540 - x, y)), (t + .9, "opacity:0;" + place(560 - x, y))]
        frames.append((d.seconds, "opacity:0;" + frames[-1][1].split(";", 1)[1]))
        d.back.append(f'<circle class="{d.animate(frames)}" opacity="0" cx="{x}" cy="60" r="5" fill="{color}"/>')
    d.text(32, bottom + 46, f"{report['rows_out']:,} trips are kept", 18, GOOD, weight=600)
    d.text(32, bottom + 68, "They become a new dataset, trips_clean. The original isn’t changed.", 13)
    d.text(928, bottom + 46, "A trip is removed by the first rule it matches. Rules nothing matched aren’t shown.", 13, anchor="end")
    d.save()


def pipeline():
    """What PlanRun does (control-plane/internal/pipelines): a good run, then one with a failure."""
    second = 9.5
    d = Diagram("pipeline", 960, 400, 19.5, "How a pipeline decides what runs next")
    at = {"refresh": (112, 190), "clean": (300, 190), "daily": (490, 120), "zones": (490, 260), "model": (680, 76), "check": (680, 190), "report": (868, 190)}
    links = [("refresh", "clean"), ("clean", "daily"), ("clean", "zones"), ("daily", "model"), ("daily", "check"), ("zones", "check"), ("check", "report")]
    good = {"refresh": (.4, 1.6), "clean": (1.9, 3.2), "daily": (3.5, 4.6), "zones": (3.5, 5.3), "model": (4.9, 6.8), "check": (5.6, 6.4), "report": (6.9, 7.9)}
    bad = {"refresh": (.4, 1.4), "clean": (1.7, 2.8), "daily": (3.1, 5.2), "zones": (3.1, 4.2)}
    w, h = 140, 62
    for a, b in links:
        (x0, y0), (x1, y1) = at[a], at[b]
        runs = [(good[a][1] - .1, good[b][0] + .15)] + ([(second + bad[a][1] - .1, second + bad[b][0] + .15)] if b in bad else [])
        start, stop, mid = (x0 + w / 2, y0), (x1 - w / 2 - 3, y1), (x0 + x1) / 2
        d.edge([start, stop] if y0 == y1 else [start, (mid, y0), (mid, y1), stop], runs)
    for name, (x, y) in at.items():
        box = f'x="{x - w / 2:g}" y="{y - h / 2:g}" width="{w}" height="{h}" rx="10"'
        d.front.append(f'<rect {box} fill="{RAISED}" stroke="{EDGE}" stroke-width="1.5"/>')
        d.text(x, y - 4, name, 15, HEADING, "middle", 600)

        def state(a, b, words, color, rest=False):
            during(d, a, b, f'<rect {box} fill="{color}" fill-opacity=".13" stroke="{color}" stroke-width="2.5"/>'
                   + label(x, y + 17, words, 12.5, color, "middle", 600), rest)
        a, b = good[name]
        state(a, b, "running", LAMP)
        state(b, second - .5, "succeeded", GOOD)
        if name not in bad:
            state(second + 5.4, None, "never started", MUTED, rest=True)
            continue
        a, b = (second + t for t in bad[name])
        state(a, b, "running", LAMP)
        state(b, None, *(("failed", BAD) if name == "zones" else ("succeeded", GOOD)), rest=True)
    for a, b, words, color in ((.1, 3.2, "A step starts once every step it waits for has succeeded.", BODY),
                               (3.5, second - .6, "Steps that don’t wait for each other run side by side.", BODY),
                               (second, second + 4.0, "Another run…", BODY),
                               (second + 4.3, None, "zones failed. daily was already running, so it finishes. Nothing new starts.", BAD)):
        during(d, a, b, label(480, 366, words, 15, color, "middle", 600), rest=b is None)
    d.save()


def workers():
    """The half_year run seen from the worker: two jobs at a time, the rest wait."""
    data = recording("nyc-taxi-half-year")
    run = next(r for r in data["pipelineRuns"] if r["pipelineName"] == "half_year" and r["status"] == "succeeded")
    jobs = {j["id"]: j for j in data["jobRuns"]}
    steps = sorted(((run["steps"][j["stepIndex"]]["id"], jobs[j["runId"]]) for j in run["jobs"]), key=lambda s: seconds(s[1]["startedAt"]))
    began, over = seconds(steps[0][1]["startedAt"]), max(seconds(j["finishedAt"]) for _, j in steps)
    play, lead, left, right = 10.0, .5, 130, 930
    at = lambda t: lead + (t - began) / (over - began) * play
    px = lambda t: left + (t - began) / (over - began) * (right - left)
    d = Diagram("workers", 960, 330, lead + play + 2.6, "The worker runs two jobs at a time, each in its own process")
    d.text(32, 42, "One pipeline run, seen from the worker", 18, HEADING, weight=600)
    d.text(32, 64, f"{len(steps)} real jobs. Each gets its own process, so stopping one leaves the others alone.", 13)
    lanes = [102, 172]
    for i, y in enumerate(lanes):
        d.text(32, y + 32, f"Place {i + 1}", 14, BODY, weight=600)
        d.back.append(f'<rect x="{left - 6}" y="{y - 4}" width="{right - left + 12}" height="60" rx="12" fill="{CARD}" stroke="{LINE}" stroke-width="1.5"/>')
    free = [0.0, 0.0]
    names = {f"clean_{m:02}": n for m, n in enumerate(("January", "February", "March", "April", "May", "June"), 1)}
    for name, job in steps:
        a, b = seconds(job["startedAt"]), seconds(job["finishedAt"])
        lane = min(range(2), key=lambda i: free[i])
        free[lane] = b
        x, width, y = px(a), max(px(b) - px(a) - 3, 4), lanes[lane]
        box = f'x="{x:.1f}" y="{y}" width="{width:.1f}" height="52" rx="7"'
        grow = d.animate([(0, "transform:scaleX(0)"), (at(a), "transform:scaleX(0)"), (at(b), "transform:scaleX(1)"), (d.seconds - .4, "transform:scaleX(1)"), (d.seconds, "transform:scaleX(0)")])
        d.front.append(f'<rect {box} class="{grow}" style="transform-origin:{x:.1f}px 0" fill="{LAMP}" fill-opacity=".28" stroke="{LAMP}" stroke-width="1.5"/>')
        d.front.append(f'<rect {box} class="{d.shown(at(b), fade=.1)}" fill="{CANVAS}"/><rect {box} class="{d.shown(at(b), fade=.1)}" fill="{GOOD}" fill-opacity=".2" stroke="{GOOD}" stroke-width="1.5"/>')
        words = names.get(name, name.replace("_", " "))
        if width > 48:
            d.text(x + width / 2, y + 31, words, 12.5 if width > 70 else 11, HEADING, "middle", 600, d.shown(at(a), fade=.15))
    # The playhead, and how many jobs are waiting for a place
    head = d.animate([(0, "transform:translateX(0)"), (lead, "transform:translateX(0)"), (lead + play, f"transform:translateX({right - left}px)"), (d.seconds, f"transform:translateX({right - left}px)")])
    d.front.append(f'<path class="{head}" d="M{left} 92V238" stroke="{HEADING}" stroke-width="1.5" stroke-opacity=".6"/>')
    for s in range(0, int(over - began) + 1, 5):
        d.text(px(began + s), 252, f"{s}s", 11.5, anchor="middle")
    moments = sorted({began, *(seconds(j[k]) for _, j in steps for k in ("submittedAt", "startedAt"))})
    waiting = lambda t: sum(seconds(j["submittedAt"]) <= t + .001 < seconds(j["startedAt"]) for _, j in steps)
    spans = []
    for t in moments:
        n, when = waiting(t), max(at(t), .05)
        if spans and (spans[-1][1] == n or when - spans[-1][0] < .3):
            spans[-1] = (spans[-1][0], n)
        else:
            spans.append((when, n))
    d.text(130, 296, "Waiting in the queue:", 14, BODY)
    for i, (t, n) in enumerate(spans):
        end = spans[i + 1][0] if i + 1 < len(spans) else None
        dots = "".join(f'<rect x="{318 + 26 * k}" y="282" width="18" height="18" rx="5" fill="{HISTORY}"/>' for k in range(n))
        d.front.append(f'<g class="{d.shown(t, end, .01)}"{"" if end is None else " opacity=" + chr(34) + "0" + chr(34)}>' + label(288, 297, str(n), 18, LAMP if n else GOOD, "start", 600) + dots + "</g>")
    d.save()


def training():
    """Three real models of California house prices, each given more to go on."""
    data = recording("ml-playground")
    runs = {}
    for r in data["jobRuns"]:
        if r["jobType"] == "train" and r["params"].get("target") == "median_house_value" and r["status"] == "succeeded":
            runs[len(r["params"]["features"])] = r["metrics"]
    models = [runs[k] for k in sorted(runs)]
    scene = 4.0
    d = Diagram("training", 960, 424, scene * len(models) + 2.6, "Three models of the same house prices, each given more columns to learn from")
    d.text(32, 42, "Guess what a house costs", 18, HEADING, weight=600)
    d.text(32, 64, "A dataset of 19,675 Californian blocks. You pick the column to predict and the columns to learn from.", 13)
    plain = {"median_income": "income", "longitude": "longitude", "latitude": "latitude", "ocean_proximity": "near the sea?", "housing_median_age": "age",
             "rooms_per_home": "rooms", "people_per_home": "people", "total_bedrooms": "bedrooms"}
    allof = models[-1]["features"]
    d.text(32, 106, "Learns from", 13, BODY, weight=600)
    for i, f in enumerate(allof):
        x, y = 32 + 116 * (i % 2), 120 + 44 * (i // 2)
        d.back.append(f'<rect x="{x}" y="{y}" width="108" height="34" rx="9" fill="{RAISED}" stroke="{LINE}" stroke-width="1.5"/>')
        d.text(x + 54, y + 22, plain[f], 13, MUTED, "middle")
        first = next(k for k, m in enumerate(models) if f in m["features"])
        d.front.append(f'<g class="{d.shown(scene * first + .3)}"><rect x="{x}" y="{y}" width="108" height="34" rx="9" fill="{RAISED}" stroke="{LAMP}" stroke-width="2"/>'
                       + label(x + 54, y + 22, plain[f], 13, HEADING, "middle", 600) + "</g>")
    starts = [scene * k for k in range(len(models))]
    d.edge([(266, 200), (312, 200)], [(t + .6, t + 1.2) for t in starts])
    d.back.append(card(318, 120, 236, 166))
    d.text(436, 146, "Split the rows", 14, HEADING, "middle", 600)
    d.back.append(f'<rect x="338" y="162" width="154" height="30" rx="6" fill="{INFO}" fill-opacity=".3"/><rect x="496" y="162" width="38" height="30" rx="6" fill="{GOOD}" fill-opacity=".35"/>')
    d.text(415, 182, "learn from 80%", 12.5, HEADING, "middle")
    d.text(515, 182, "20%", 12.5, HEADING, "middle")
    d.text(436, 222, "The score comes from the 20%", 13, BODY, "middle")
    d.text(436, 241, "it has never seen, so it can’t", 13, BODY, "middle")
    d.text(436, 260, "win by remembering.", 13, BODY, "middle")
    d.edge([(554, 200), (600, 200)], [(t + 1.6, t + 2.2) for t in starts], GOOD)
    left, wide = 620, 220
    d.text(left, 106, "R², where 1 is perfect", 13, BODY, weight=600)
    d.text(936, 106, "off by, on average", 13, BODY, "end", 600)
    for k, m in enumerate(models):
        y, t, best = 122 + 62 * k, starts[k] + 2.1, k == len(models) - 1
        words = ("1 column", "+ where it is", "+ the house itself")[k]
        d.text(left, y + 12, words, 12.5, cls=d.shown(starts[k] + .3))
        d.back.append(f'<rect x="{left}" y="{y + 20}" width="{wide}" height="20" rx="5" fill="{RAISED}"/>')
        grow = d.animate([(0, "transform:scaleX(0)"), (t, "transform:scaleX(0)"), (t + .7, "transform:scaleX(1)"), (d.seconds - .4, "transform:scaleX(1)"), (d.seconds, "transform:scaleX(0)")], "ease-out")
        d.front.append(f'<rect class="{grow}" style="transform-origin:{left}px 0" x="{left}" y="{y + 20}" width="{wide * m["r2"]:.1f}" height="20" rx="5" fill="{LAMP if best else HISTORY}"/>')
        d.text(left + wide + 10, y + 35, f"{m['r2']:.2f}", 15, HEADING, weight=600, cls=d.shown(t + .5))
        d.text(936, y + 35, f"${m['mae']:,.0f}", 14, LAMP if best else BODY, "end", 600, d.shown(t + .5))
    for k, words in enumerate(("Income alone explains less than half of it.", "Location nearly doubles the score.", "The house itself adds a little. Every run is kept, so you can compare them.")):
        end = starts[k + 1] + .1 if k + 1 < len(models) else None
        during(d, starts[k] + 2.4, end, label(480, 376, words, 15, GOOD if end is None else BODY, "middle", 600), rest=end is None)
    d.save()


def notebook():
    d = Diagram("notebook", 960, 380, 13, "How a notebook reads and writes project data")
    d.back.append(card(24, 88, 268, 204))
    d.text(44, 72, "Your notebook", 15, HEADING, weight=600)
    lines = [(118, 'rides = openscale.dataset(', .3), (138, '    "rides_2025_01")', .3), (178, 'hours = rides.groupby("pickup_hour",', 5.4), (198, '    as_index=False).size()', 5.4),
             (238, 'openscale.save(hours, "by_hour")', 7)]
    for y, words, t in lines:
        d.text(40, y, words.replace(" ", "\u00a0"), 12.5, HEADING, mono=True)
        until = {.3: 5, 5.4: 6.8, 7: 11.6}[t]
        d.front.append(f'<rect class="{d.shown(t, until)}" opacity="0" x="28" y="{y - 14}" width="4" height="20" rx="2" fill="{LAMP}"/>')
    d.node(410, 190, 150, 92, "Python kernel", ["on Jupyter, with no", "keys to the lake"], lit=[(.6, 1.2), (4.6, 6.6), (7.3, 7.9)])
    d.edge([(292, 190), (332, 190)], [(.3, .8), (5.5, 5.9), (7, 7.5)])
    d.node(638, 190, 172, 92, "control-plane", ["it’s you, so your", "role decides"], LAMP, lit=[(1.7, 2.4), (8.4, 9)])
    d.edge([(486, 174), (549, 174)], [(1.1, 1.8), (7.8, 8.5)])
    d.edge([(552, 206), (489, 206)], [(3.9, 4.7)], GOOD)
    d.node(860, 190, 148, 92, "Data lake", ["Parquet files"], INFO, lit=[(2.8, 3.4), (10.4, 11.4)], glow=INFO)
    d.edge([(724, 174), (783, 174)], [(2.2, 2.9)], INFO)
    d.edge([(786, 206), (727, 206)], [(3.2, 4)], GOOD)
    d.node(638, 322, 172, 62, "worker", ["ingests it like an upload"], lit=[(9.4, 10.2)])
    d.edge([(638, 236), (638, 288)], [(8.9, 9.5)])
    d.edge([(724, 322), (860, 322), (860, 239)], [(10, 10.6)], INFO)
    for a, b, words, color in ((.2, 4.9, "Reading: a whole dataset as a DataFrame", GOOD), (5.4, 6.7, "Then it’s ordinary pandas", BODY), (7, None, "Saving: a DataFrame becomes a dataset", LAMP)):
        during(d, a, b, label(480, 46, words, 16, color, "middle", 600), rest=b is None)
    d.save()


def stream():
    """Rows of the real zone_totals dataset going through Kafka."""
    preview = next(v for k, v in recording("nyc-taxi-half-year")["get"].items() if "zone_totals/preview" in k)
    zone = [c["name"] for c in preview["columns"]].index("zone")
    rows = [r[zone] for r in preview["rows"][:7]]
    beat, start = 1.25, .4
    d = Diagram("stream", 960, 436, start + beat * len(rows) + 2.6, "Streaming a dataset through Kafka")
    d.node(100, 180, 148, 92, "worker", ["sends a row at a", "time, at your speed"], lit=[(start + beat * i, start + beat * i + .4) for i in range(len(rows))])
    d.back.append(card(222, 84, 260, 252))
    d.text(238, 70, "Kafka topic", 14, HEADING, weight=600)
    d.text(482, 70, "taxi.zone_totals", 12, mono=True, anchor="end")
    d.node(578, 210, 134, 84, "control-plane", ["passes them on"], LAMP, lit=[(start + beat * i + .75, start + beat * i + 1.05) for i in range(len(rows))])
    joined = 3
    top = {0: 40, 1: 224}
    for k, words in enumerate(("A tab that was open", "A tab opened later")):
        y = top[k]
        d.back.append(card(700, y + 24, 236, 134))
        d.text(716, y + 14, words, 14, HEADING, weight=600)
    during(d, .1, start + beat * joined, label(818, 224 + 94, "not open yet", 13, MUTED, "middle"))
    middle = lambda k: top[k] + 91
    for k in (0, 1):
        runs = [(start + beat * i + .85, start + beat * i + 1.25) for i in range(len(rows)) if k == 0 or i >= joined]
        d.edge([(645, 210), (672, 210), (672, middle(k)), (697, middle(k))], runs, GOOD)
    d.edge([(482, 210), (508, 210)], [(start + beat * i + .55, start + beat * i + .9) for i in range(len(rows))])
    d.edge([(174, 180), (219, 180)], [(start + beat * i, start + beat * i + .5) for i in range(len(rows))])
    for i, name in enumerate(rows):
        t, y = start + beat * i + .4, 112 + 33 * i
        d.text(248, y, str(i), 12, mono=True, anchor="middle")
        d.back.append(f'<rect x="264" y="{y - 18}" width="204" height="26" rx="6" fill="{RAISED}" fill-opacity=".5"/>')
        d.front.append(f'<g class="{d.shown(t)}"><rect x="264" y="{y - 18}" width="204" height="26" rx="6" fill="{LAMP}" fill-opacity=".16"/>' + label(274, y, name[:28], 12.5, HEADING) + "</g>")
        for k in (0, 1):
            if k and i < joined:
                continue
            # Newest first, so each row moves down as later ones arrive
            seen = d.seconds - .5
            frames = [(0, "opacity:0;transform:translateY(-14px)"), (t + .7, "opacity:0;transform:translateY(-14px)"), (t + .9, "opacity:1;transform:translateY(0px)")]
            for later in range(i + 1, len(rows)):
                moved, at = later - i, start + beat * later + 1.1
                frames += [(at, f"opacity:1;transform:translateY({26 * (moved - 1)}px)"), (at + .2, f"opacity:{1 if moved < 4 else 0};transform:translateY({26 * moved}px)")]
                if moved == 4:
                    break
            hold = frames[-1][1]
            frames += [(seen, hold), (d.seconds, "opacity:0" + hold[hold.index(";"):])]
            down = len(rows) - 1 - i
            rest = f'transform="translate(0 {26 * down})"' if down < 4 else 'opacity="0"'
            d.front.append(f'<g class="{d.animate(frames)}" {rest}>' + label(716, top[k] + 50, f"{i}", 12, MUTED, mono=True) + label(738, top[k] + 50, name[:28], 13, BODY) + "</g>")
    d.text(480, 414, "The topic keeps the messages. A tab shows what arrives while it’s open.", 14, BODY, "middle", 600)
    d.save()


def access():
    """What a request meets before a project route runs (router.go, ProjectsHandler.Middleware, require)."""
    lanes = [("Nobody signed in", "opens a project", 0, "401: sign in"), ("Someone from another company", "opens your project", 1, "404: no such project"),
             ("A viewer", "tries to run a job", 2, "403: not your role"), ("An editor", "runs a job", None, "202: queued")]
    gates = [(410, "Signed in?"), (560, "A member here?"), (716, "Role allows it?")]
    beat = 2.6
    d = Diagram("access", 960, 392, beat * len(lanes) + 2.4, "Every request passes three checks before anything happens")
    top, step = 118, 62
    for x, words in gates:
        d.text(x, 58, words, 14.5, HEADING, "middle", 600)
        d.back.append(f'<rect x="{x - 5}" y="74" width="10" height="{step * len(lanes) + 14}" rx="5" fill="{EDGE}"/>')
    d.text(32, 58, "Who asks for what", 14.5, HEADING, weight=600)
    for i, (who, what, stop, answer) in enumerate(lanes):
        y, t = top + step * i, .3 + beat * i
        d.back.append(f'<rect x="20" y="{y - 26}" width="920" height="52" rx="12" fill="{CARD}" fill-opacity=".55"/>')
        d.text(36, y - 3, who, 14, HEADING, weight=600)
        d.text(36, y + 15, what, 12.5)
        x0, end = 290, gates[stop][0] - 14 if stop is not None else 790
        color = BAD if stop is not None else GOOD
        d.back.append(f'<path d="M{x0} {y}H{end}" stroke="{LINE}" stroke-width="2" stroke-dasharray="3 6"/>')
        place = lambda x: f"transform:translateX({x - x0:g}px)"
        frames, x, clock = [(0, "opacity:0;" + place(x0)), (t, "opacity:0;" + place(x0)), (t + .15, "opacity:1;" + place(x0))], x0, t + .15
        for g, (gate, _) in enumerate(gates[: len(gates) if stop is None else stop + 1]):
            goal = gate - 14
            clock += (goal - x) / 340
            frames += [(clock, "opacity:1;" + place(goal)), (clock + .2, "opacity:1;" + place(goal))]
            clock, x = clock + .2, goal
            verdict = BAD if g == stop else GOOD
            d.front.append(f'<rect class="{d.shown(clock - .1)}" x="{gate - 5}" y="{y - 22}" width="10" height="44" rx="5" fill="{verdict}"/>')
        if stop is None:
            clock += (end - x) / 340
            frames.append((clock, "opacity:1;" + place(end)))
        frames += [(d.seconds - .4, frames[-1][1]), (d.seconds, "opacity:0;" + frames[-1][1].split(";", 1)[1])]
        d.front.append(f'<circle class="{d.animate(frames)}" transform="translate({end - x0} 0)" cx="{x0}" cy="{y}" r="8" fill="{color}"/>')
        d.text(924, y + 5, answer, 14, color, "end", 600, d.shown(clock))
    d.text(480, 372, "A stranger gets “no such project”, not “not allowed”, so they can’t find out what exists.", 13.5, BODY, "middle")
    d.save()


def layers():
    d = Diagram("layers", 960, 374, 8, "What happens in the frontend when a screen needs data")
    y = 150
    d.group(24, 32, 578, 324, "One screen’s folder, src/domains/pipelines", LINE)
    parts = [(118, "ui", ["what you see:", "PipelinesPanel"], (0, .7), (6.7, 7.6)), (310, "application", ["a hook, and what it", "needs: a gateway"], (1.1, 1.7), (5.9, 6.6)),
             (508, "infrastructure", ["the gateway that", "calls the API"], (2.1, 2.7), (5.1, 5.8))]
    for x, title, lines, a, b in parts:
        d.node(x, y, 156, 92, title, lines, lit=[a, b])
    d.node(684, y, 134, 92, "httpClient", ["shared: cookies,", "errors"], lit=[(3.1, 3.6), (4.4, 5)])
    d.node(866, y, 138, 92, "control-plane", ["/api/projects/…"], LAMP, lit=[(4, 4.5)])
    stops = [(196, 229), (388, 427), (586, 614), (751, 794)]
    for i, (a, b) in enumerate(stops):
        d.edge([(a, y - 14), (b, y - 14)], [(.6 + i, 1.2 + i)])
        d.edge([(b, y + 14), (a + 3, y + 14)], [(6.6 - .8 * i, 7 - .8 * i)], GOOD)
    d.node(310, 312, 340, 64, "domain", ["plain types and rules: no React, no fetch, all tested"], INFO)
    d.edge([(310, 278), (310, 199)], color=INFO)
    d.text(628, 296, "Every request names the project,", 13)
    d.text(628, 315, "so one project’s data never shows", 13)
    d.text(628, 334, "in another.", 13)
    d.save()


def demo():
    d = Diagram("demo", 960, 400, 14, "How the live demo is made, and what happens when you use it")
    d.text(32, 44, "Once, on a PC", 15, HEADING, weight=600)
    d.node(120, 108, 176, 76, "A throwaway install", ["public data, no accounts", "of ours"], lit=[(.2, 1.2)])
    d.node(356, 108, 164, 76, "record.mjs", ["asks every question", "a screen can ask"], lit=[(1.6, 2.5)])
    d.node(588, 108, 164, 76, "data/*.json", ["the answers, about", "1.5 MB"], INFO, lit=[(2.9, 3.8)], glow=INFO)
    d.node(836, 108, 196, 76, "GitHub Pages", ["the real app and the", "answers. No server."], GOOD, lit=[(4.2, 13.4)], glow=GOOD)
    for (a, b), t in zip(((208, 271), (438, 503), (670, 735)), (1.0, 2.3, 3.6)):
        d.edge([(a, 108), (b, 108)], [(t, t + .8)])
    d.back.append(f'<path d="M32 178H928" stroke="{LINE}" stroke-width="1.5"/>')
    d.text(140, 222, "Every visit, in the browser", 15, HEADING, weight=600)
    d.edge([(836, 146), (836, 196), (120, 196), (120, 241)], [(4.6, 5.8)], GOOD)
    d.node(120, 284, 176, 80, "The real screens", ["you press Run"], lit=[(5.8, 6.7), (9.6, 13.3)])
    d.node(410, 284, 176, 80, "install.ts", ["catches the request", "before it leaves"], lit=[(7.1, 7.8)])
    d.node(716, 284, 212, 80, "server.ts", ["finds the recorded run and", "plays it from the start"], lit=[(8.2, 9)])
    d.edge([(208, 270), (319, 270)], [(6.5, 7.3)])
    d.edge([(498, 284), (607, 284)], [(7.6, 8.4)])
    d.edge([(716, 324), (716, 364), (120, 364), (120, 327)], [(8.9, 9.9)], GOOD)
    for i, words in enumerate(("queued", "running", "log lines", "succeeded")):
        during(d, 9.6 + .8 * i, 9.6 + .8 * (i + 1) if i < 3 else None, label(418, 352, words, 13.5, GOOD if i == 3 else LAMP, "middle", 600), rest=i == 3)
    d.save()


def library():
    """Who uses which module of libs/openscale (from their imports)."""
    modules = [("paths", "where files live"), ("duck", "opens DuckDB, then locks it"), ("sqlguard", "one SELECT, nothing else"), ("rules", "quality rules"),
               ("ingest", "files to Parquet, profiles"), ("readers", "CSV, JSON, Parquet, …"), ("url_check", "no private addresses"), ("notebook", "dataset(), sql(), save()")]
    users = [("worker", "runs the jobs", ["paths", "duck", "sqlguard", "rules", "ingest", "readers", "url_check"]), ("query-engine", "runs people’s SQL", ["duck", "sqlguard", "rules", "ingest"]),
             ("Jupyter", "runs notebooks", ["notebook"])]
    scene = 3.0
    d = Diagram("library", 960, 430, scene * len(users), "Which service uses which part of the library")
    d.text(32, 42, "Who uses it", 14, BODY, weight=600)
    d.text(560, 42, "libs/openscale", 14, BODY, weight=600)
    places = {name: 72 + 44 * i for i, (name, _) in enumerate(modules)}
    for name, about in modules:
        y = places[name]
        lit = [(scene * k + .7, scene * (k + 1) - .3) for k, u in enumerate(users) if name in u[2]]
        d.front.append(f'<rect x="560" y="{y - 17}" width="368" height="35" rx="9" fill="{RAISED}" stroke="{EDGE}" stroke-width="1.5"/>')
        for a, b in lit:
            d.front.append(f'<rect class="{d.shown(a, b)}" opacity="0" x="560" y="{y - 17}" width="368" height="35" rx="9" fill="{LAMP}" fill-opacity=".13" stroke="{LAMP}" stroke-width="2.5"/>')
        d.text(576, y + 5, name, 13.5, HEADING, weight=600, mono=True)
        d.text(912, y + 5, about, 13, anchor="end")
    for k, (name, about, needs) in enumerate(users):
        y = 110 + 116 * k
        d.node(122, y, 180, 70, name, [about], lit=[(scene * k + .1, scene * (k + 1) - .3)])
        for m in needs:
            bus = 330 + 60 * k
            points = [(212, y), (bus, y), (bus, places[m]), (557, places[m])] if abs(y - places[m]) > 1 else [(212, y), (557, y)]
            d.edge(points, [(scene * k + .2, scene * k + 1)])
    d.text(32, 408, "One copy of each rule, so a check means the same thing in the editor and in a job.", 13.5)
    d.save()


def gateway():
    scene = 4.0
    d = Diagram("gateway", 960, 440, scene * 3 + .6, "A deployed install: one address, and a check at the door of every tool")
    d.group(226, 24, 712, 366, "Your server", LAMP, dashed=True)
    t2, t3 = scene, 2 * scene
    d.node(100, 210, 148, 92, "Browser", ["one address,", "one sign-in"], lit=[(0, .5), (t2, t2 + .5), (t3, t3 + .5)])
    d.node(352, 210, 164, 92, "gateway", ["Caddy: the only", "open port"], LAMP, lit=[(.9, 1.7), (t2 + .9, t2 + 2.6), (t3 + .9, t3 + 2.6)])
    d.edge([(174, 210), (267, 210)], [(.3, 1), (t2 + .3, t2 + 1), (t3 + .3, t3 + 1)])
    d.node(610, 104, 196, 82, "control-plane", ["the API. Also answers", "“may they open this?”"], lit=[(2, 3.2), (t2 + 1.8, t2 + 2.3), (t3 + 1.8, t3 + 2.3)])
    d.edge([(434, 192), (468, 192), (468, 92), (509, 92)], [(1.5, 2.1), (t2 + 1.2, t2 + 1.9), (t3 + 1.2, t3 + 1.9)])
    d.node(610, 230, 196, 66, "Grafana, Prometheus", ["for anyone signed in"], GOOD, lit=[(t2 + 3, t2 + 3.8)], glow=GOOD)
    d.edge([(434, 212), (485, 212), (485, 230), (509, 230)], [(t2 + 2.4, t2 + 3.1)], GOOD)
    d.node(610, 334, 196, 66, "Jupyter, MLflow", ["for the install’s admin"], BAD, lit=[(t3 + 2.6, t3 + 3.8)], glow=BAD)
    d.edge([(434, 232), (468, 232), (468, 334), (509, 334)], [(t3 + 2.4, t3 + 3)], BAD)
    d.node(836, 220, 156, 116, "The rest", ["Postgres, Redis,", "MinIO, Kafka: only", "reachable from here"], MUTED)
    d.edge([(708, 104), (836, 104), (836, 159)])
    for a, b, words, color in ((.2, scene - .1, "Ordinary use: every /api request goes to the control-plane.", BODY), (scene + .1, 2 * scene - .1, "Opening Grafana: the gateway asks first. Signed in, so yes.", GOOD),
                               (2 * scene + .1, None, "Opening Jupyter as an ordinary member: the answer is no.", BAD)):
        during(d, a, b, label(480, 420, words, 15, color, "middle", 600), rest=b is None)
    d.save()


def license():
    d = Diagram("license", 960, 330, 10, "A license is signed once and checked on the customer’s own machine")
    d.group(24, 24, 330, 236, "OpenScale", LINE)
    d.group(420, 24, 516, 236, "The customer’s install", LAMP, dashed=True)
    d.node(116, 150, 148, 88, "The deal", ["plan, seats,", "end date"], lit=[(0, .8)])
    d.node(276, 150, 122, 88, "Sign it", ["with the", "private key"], LAMP, lit=[(1.2, 2.2)])
    d.edge([(190, 150), (212, 150)], [(.7, 1.3)])
    d.node(522, 150, 160, 88, "Check it", ["with the public key", "built in: no internet"], lit=[(3.6, 4.6)])
    d.edge([(337, 150), (439, 150)], [(2.1, 3.7)])
    d.text(388, 134, "a key", 12.5, LAMP, "middle", 600)
    d.node(816, 100, 200, 66, "Real: it applies", ["seats, up to the limit"], GOOD, lit=[(5.2, 9.4)], glow=GOOD)
    d.node(816, 204, 200, 66, "Changed by anyone", ["refused, nothing applies"], BAD, lit=[(7, 9.4)], glow=BAD)
    d.edge([(602, 150), (650, 150), (650, 100), (713, 100)], [(4.5, 5.3)], GOOD)
    d.edge([(602, 150), (650, 150), (650, 204), (713, 204)], [(6.3, 7.1)], BAD)
    d.text(480, 300, "Nothing is sent back, so it also works with no connection at all.", 14, BODY, "middle", 600)
    d.save()


def sso():
    d = Diagram("sso", 960, 440, 14, "Who gets in when they sign in with GitHub or Google")
    d.node(108, 90, 168, 78, "GitHub or Google", ["“this really is", "sam@acme.example”"], lit=[(0, .8)])
    questions = [(336, "Linked before?", "by the provider’s own id"), (556, "An account with", "this email?"), (776, "An invitation for", "this email?")]
    outs = [("Signed in", ["as that account"]), ("Linked, signed in", ["from now on by id"]), ("Joins with that role", ["and is signed in"])]
    t = 1.2
    x_before = 192
    for i, ((x, a, b), (title, lines)) in enumerate(zip(questions, outs)):
        d.node(x, 90, 172, 78, a, [b], LAMP, lit=[(t, t + .9)])
        d.edge([(x_before, 90), (x - 89, 90)], [(t - .6, t + .1)])
        if i:
            d.text((x_before + x - 86) / 2, 80, "no", 13, anchor="middle", weight=600)
        d.node(x, 236, 172, 70, title, lines, GOOD, lit=[(t + 1.4, t + 2.4)], glow=GOOD)
        d.edge([(x, 129), (x, 198)], [(t + .8, t + 1.5)], GOOD)
        d.text(x + 10, 168, "yes", 13, GOOD, weight=600)
        x_before = x + 86
        t += 3.1
    d.edge([(862, 90), (910, 90), (910, 366), (667, 366)], [(t - .8, t + .2)], BAD)
    d.text(898, 300, "no", 13, anchor="end", weight=600)
    d.node(560, 366, 208, 74, "Turned away", ["unless the install allows", "sign-up"], BAD, lit=[(t + .1, 13.4)], glow=BAD)
    d.text(32, 352, "The provider must have verified the email.", 13.5, BODY)
    d.text(32, 374, "Signing in never gives access by itself:", 13.5, BODY)
    d.text(32, 396, "someone has to have let them in first.", 13.5, BODY)
    d.save()


def etl():
    """The original taxi pipeline (etl-exposure/)."""
    d = Diagram("etl", 960, 470, 12, "The original taxi pipeline OpenScale grew out of")
    row = lambda y, items, t: [d.node(x, y, 156, 78, title, lines, color, lit=[(t + 1.1 * i, t + 1.1 * i + .8)], glow=color if color != EDGE else LAMP) for i, (x, title, lines, color) in enumerate(items)]
    row(88, [(108, "TLC files", ["40 months,", "2023 to 2026"], EDGE), (312, "Bronze", ["raw, schema", "checked"], LAMP), (516, "Silver", ["10 quality rules,", "pandas"], INFO), (720, "Gold", ["4 summaries,", "Spark"], GOOD)], .1)
    for i, x in enumerate((186, 390, 594)):
        d.edge([(x, 88), (x + 45, 88)], [(.8 + 1.1 * i, 1.4 + 1.1 * i)])
    d.node(312, 236, 156, 78, "Kafka", ["a day of trips,", "replayed"], lit=[(4, 4.8)])
    d.node(108, 236, 156, 78, "Spark Streaming", ["hourly totals,", "printed"], lit=[(5, 5.8)])
    d.edge([(496, 127), (496, 236), (393, 236)], [(3.2, 4.1)])
    d.edge([(234, 236), (189, 236)], [(4.7, 5.1)])
    d.node(620, 236, 176, 78, "Feature store", ["Postgres and Redis,", "zone by hour"], lit=[(4.2, 5)])
    d.edge([(536, 127), (536, 166), (620, 166), (620, 194)], [(3.4, 4.3)])
    d.node(620, 384, 176, 78, "Fare model", ["scikit-learn, kept", "in MLflow"], lit=[(5.6, 6.6)])
    d.edge([(620, 275), (620, 342)], [(4.9, 5.7)])
    d.node(850, 310, 156, 90, "FastAPI", ["features, fares,", "Gold figures"], LAMP, lit=[(7.2, 8.4)])
    d.edge([(708, 236), (740, 236), (740, 296), (769, 296)], [(6.4, 7.3)])
    d.edge([(708, 384), (740, 384), (740, 324), (769, 324)], [(6.5, 7.3)])
    d.edge([(798, 88), (850, 88), (850, 262)], [(6.2, 7.3)], GOOD)
    d.node(312, 384, 176, 78, "Prometheus, Grafana", ["watch the API"], lit=[(9, 10.4)])
    d.edge([(850, 355), (850, 448), (312, 448), (312, 426)], [(8.2, 9.1)])
    d.save()


if __name__ == "__main__":
    for draw in (architecture, one_job, sandbox, assistant, hero, dataset, rules, pipeline, workers, training, notebook, stream,
                 access, layers, demo, library, gateway, license, sso, etl):
        draw()
