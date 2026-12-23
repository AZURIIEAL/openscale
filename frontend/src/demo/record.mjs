// Records a demo install (OPENSCALE_DEMO=true) for the public demo:
//
//   node src/demo/record.mjs http://localhost:5173
//
// Signs in with the demo accounts, reads every screen's data the way the app
// does, and writes src/demo/data/*.json. Record only a demo install made for
// this: whatever it holds becomes public. Assistant questions to record go in
// QUESTIONS (they need a provider key on that install).
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';

const origin = process.argv[2] ?? 'http://localhost:5173';
const password = process.env.OPENSCALE_DEMO_PASSWORD ?? 'openscale-demo';
const out = new URL('./data/', import.meta.url);

const QUESTIONS = {
  'nyc-taxi-half-year': [
    'Which pickup zones are busiest?',
    'How do trips change over the day?',
    'What does each dataset contain?',
    'Propose a chart of average fare per month',
  ],
  'earth-and-energy': ['How many earthquakes were there each year?', 'Which countries have the cleanest electricity?'],
};

let cookie = '';
async function call(method, path, body) {
  const res = await fetch(origin + path, {
    method,
    headers: { Cookie: cookie, Origin: origin, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  // Jupyter sets cookies of its own on the way.
  const session = res.headers.getSetCookie().find((c) => c.startsWith('openscale_session='));
  if (session) cookie = session.split(';')[0];
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}
const get = (path) => call('GET', path);
const signIn = (email) => call('POST', '/api/auth/login', { email, password });

/** Reads each path into a { path: answer } map. */
async function readAll(paths) {
  const found = {};
  await Promise.all(paths.map(async (p) => (found[p] = await get(p))));
  return found;
}

/** The first message on a run's live socket: the whole run, with its log. */
function withLog(slug, id) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/api/projects/${slug}/ws/jobs/${id}`, { headers: { Cookie: cookie, Origin: origin } });
    ws.onmessage = (e) => {
      resolve(JSON.parse(e.data));
      ws.close();
    };
    ws.onerror = () => reject(new Error(`no log for ${id}`));
  });
}

async function ask(slug, questions) {
  const answers = [];
  for (const question of questions) {
    const reply = await call('POST', `/api/projects/${slug}/assistant`, { messages: [{ role: 'user', text: question }] });
    console.log(`  asked: ${question}`);
    // Its own follow-ups weren't recorded; offer the questions that were.
    answers.push({ question, reply: { ...reply, next: questions.filter((q) => q !== question).slice(0, 3) } });
  }
  return answers;
}

async function notebooks(slug) {
  const found = {};
  const walk = async (dir) => {
    const url = `/jupyter/api/contents/${dir}?content=1`;
    const listing = await get(url).catch(() => undefined);
    if (!listing) return;
    found[url] = listing;
    for (const item of listing.content) {
      const path = item.path.split('/').map(encodeURIComponent).join('/');
      if (item.type === 'directory') await walk(path);
      else if (item.type === 'notebook') found[`/jupyter/api/contents/${path}?type=notebook&content=1`] = await get(`/jupyter/api/contents/${path}?type=notebook&content=1`);
    }
  };
  await walk(`projects/${slug}`);
  return found;
}

async function project(slug) {
  const at = `/api/projects/${slug}`;
  const answers = await ask(slug, QUESTIONS[slug] ?? []);
  const datasets = await get(`${at}/datasets`);
  const saved = await get(`${at}/saved-queries`);
  const ml = await get(`${at}/ml/runs`);
  const paths = ['datasets', 'saved-queries', 'ml/runs', 'pipelines', 'home/stats', 'home/jobs', 'streaming/topics', 'suggestions', 'query/catalog', 'export'];
  for (const d of datasets) paths.push(`datasets/${d.name}`, `datasets/${d.name}/preview?limit=20`, `datasets/${d.name}/profile`);
  for (const r of ml.runs ?? ml) paths.push(`ml/runs/${r.id ?? r.runId}`);

  const queries = {};
  for (const sql of [...saved.map((q) => q.sql), ...datasets.map((d) => `select *\nfrom ${d.name}\nlimit 20;`)]) queries[sql] = await call('POST', `${at}/query`, { sql });

  const jobRuns = [];
  for (let more = true; more; ) {
    const page = await get(`${at}/jobs/runs?limit=100&offset=${jobRuns.length}`);
    const going = page.runs.find((r) => r.status === 'queued' || r.status === 'running');
    if (going) throw new Error(`${slug}: a ${going.jobType} job is still going; record when everything has finished`);
    jobRuns.push(...(await Promise.all(page.runs.map((r) => withLog(slug, r.id)))));
    more = page.hasMore;
  }
  return { get: await readAll(paths.map((p) => `${at}/${p}`)), queries, jobRuns, pipelineRuns: await get(`${at}/pipeline-runs?limit=50`), answers, notebooks: await notebooks(slug) };
}

const { demo } = await get('/api/auth/status');
if (!demo) throw new Error(`${origin} is not a demo install (OPENSCALE_DEMO=true)`);
const accounts = {};
for (const { email } of demo.accounts) accounts[email] = { status: await signIn(email), projects: await get('/api/projects') };

// The first account, an owner, is who a visitor starts as. On the demo nobody
// may manage the install, but a visitor should see Notebooks and AI settings.
const [owner] = Object.keys(accounts);
await signIn(owner);
const { user, orgs } = accounts[owner].status;
user.isInstanceAdmin = true;
// A visitor lands in the first project: make it one with answers recorded.
accounts[owner].projects.sort((a, b) => (b.slug in QUESTIONS) - (a.slug in QUESTIONS) || b.slug.localeCompare(a.slug));

const shared = await readAll([
  ...['orgs', 'appearance-settings', 'assistant', 'jobs/catalog', 'system-health', 'container-stats', 'license', 'samples', 'auth/sso', 'auth/identities', 'auth/tokens'].map((p) => `/api/${p}`),
  ...orgs.flatMap((o) => (o.role === 'owner' ? ['members', 'invitations', 'audit?limit=200'].map((p) => `/api/orgs/${o.id}/${p}`) : [`/api/orgs/${o.id}/members`])),
]);
const providers = shared['/api/assistant'].providers;
shared['/api/assistant/settings'] = { provider: providers[0]?.id ?? '', providers: providers.map((p) => ({ ...p, key: 'server' })) };
shared['/api/auth/tokens'] = [];
// This machine may run other stacks beside the recorded one: keep one of each.
const stats = shared['/api/container-stats'];
for (const c of stats.containers) c.name = c.name.replace(/^\w+?-(.+)-\d+$/, 'openscale-$1');
stats.containers = stats.containers.filter((c, i, all) => all.findIndex((x) => x.name === c.name) === i);
// Grafana and the other tools aren't part of the demo; don't link to them.
for (const s of shared['/api/system-health'].services) delete s.consoleUrl;

mkdirSync(out, { recursive: true });
for (const f of readdirSync(out)) rmSync(new URL(f, out));
const save = (name, data) => {
  const json = JSON.stringify(data);
  writeFileSync(new URL(`${name}.json`, out), json);
  console.log(`${name}.json  ${(json.length / 1024).toFixed(0)} KB`);
};
for (const { slug } of accounts[owner].projects) save(`project-${slug}`, await project(slug));
save('shared', { recordedAt: new Date().toISOString(), get: shared, accounts });
