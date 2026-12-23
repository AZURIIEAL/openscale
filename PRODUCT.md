# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary: the lone data person.** One analyst or data engineer at a small or mid-size company who does the whole job: loads data, writes SQL, sets quality rules, builds pipelines and shares results. There is no platform team behind them, so they are often also the person who installed OpenScale and keeps it running.

When users' needs conflict, screens are designed around this person first.

**Also served:**

- **Viewers:** colleagues who read dashboards and query results but change nothing. They are free.
- **Editors, admins and owners:** other people who build in or manage the same organization. They hold paid seats.
- **Instance admin:** the first account on an install. Controls the containers, notebooks and raw MLflow.

## Product Purpose

OpenScale is a self-hosted data platform: "Databricks, but local". It takes one person from a raw file or URL to a trusted, queryable, charted dataset, and on to scheduled pipelines, notebooks, models and streams, without sending the data to anyone else.

It is succeeding when that person can do the whole job in OpenScale alone, without a platform team.

## Positioning

**Your data never leaves.** This is the main reason to choose OpenScale over Databricks or a set of separate tools.

What makes it true:

- The whole platform runs on the customer's own machine. The planned hosted version is one isolated stack per customer.
- Licenses are signed keys checked offline. Nothing phones home.
- The browser talks to the install's own origin.

**The exception must always be stated:** the in-app assistant sends traffic to the Claude API or to Groq, whichever the install has set up and the person picks. It is off unless an install sets an API key, and a project can be hidden from AI access. An external AI client connected through MCP also receives whatever it reads. Never write "never leaves" next to an AI feature without saying this.

Supporting reasons, not the headline: one product instead of many tools, one command to start, free viewers.

## Operating Context

- Work happens inside a project. An install holds organizations, organizations hold members with roles, and roles apply to all of an organization's projects.
- Much of the work is long-running: fetches, pipeline runs, training and streams. People start something, leave, and come back to see whether it worked.
- A new install is empty. First use begins with an upload, a URL or one of four samples.
- The same person moves between building (SQL, rules, pipelines, notebooks) and checking (run status, logs, health).

## Capabilities and Constraints

**Available today:** datasets from files or URLs with profiles and chosen column types; read-only SQL and saved queries; quality rules written in SQL; pipelines on a canvas with parameters and schedules; notebooks; an ML workbench; Kafka streaming; dashboards; suggestions; the assistant; MCP access; members and roles; backups; project export and import.

**Constraints on any design:**

- **The server enforces permissions.** The interface hides what a role can't do; it never stands in for the check.
- **AI proposes, people approve.** AI reads as the signed-in user and never changes anything directly.
- **Destructive actions wait for a person.**
- **Everything on one origin.** No screen may depend on an outside service or link to `localhost`.
- **Embedded tools feel native.** Jupyter and MLflow are backends behind OpenScale's own screens, not raw interfaces in a frame.
- **No email is sent.** Invitations and reset links are shown to an admin to pass on.

**Commercial:** editors and above are paid seats, viewers are free, and an unlicensed install has three paid seats. A lapsed license never locks anyone out.

**Not available yet:** a billing portal and OpenScale-hosted installs.

## Brand Commitments

- **Name:** OpenScale.
- **Wordmark:** `[OpenScale]`, with the square brackets as part of the mark. This is settled and must be preserved.

No other visual element has been confirmed as a commitment. The existing look is recorded in the code, not here.

## Evidence on Hand

**Can be shown:**

- The working product, and the pictures in `docs/screens/` and `docs/diagrams/` (check that they are current before using them).
- Four samples on public data: World CO2 emissions, Gapminder, Palmer penguins and one month of NYC Taxi trips.
- A demo mode with two fictional organizations and one person per role.

**Does not exist, so must not be implied:** customers, testimonials, case studies, usage numbers, published prices, benchmarks against Databricks, or security certifications.

## Product Principles

1. **One person can do it all.** Every task should be possible without a specialist or a second tool.
2. **Say where the data goes.** If anything would leave the install, say so before it happens.
3. **Show what happened.** Long-running work always reports its state, and a failure says what went wrong and what to do next.
4. **Never lose or quietly change data.** Values that don't fit are counted and shown, and replacements keep the old version until the new one is safe.
5. **Easy to use, not just working.** A feature is unfinished until it is clear and pleasant to use.

## Accessibility & Inclusion

No formal standard has been set.

**Open decisions:**

- Whether WCAG 2.2 AA is a requirement.
- Whether core tasks must be fully usable on phones. Phone layouts exist today.
- Whether every new screen must support all user-selectable themes. Light and dark mode, accents, chart styles and text size exist today.

Until these are decided, changes should not make the current behavior worse.
