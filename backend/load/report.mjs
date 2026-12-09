/**
 * The load test's report, from k6's results (k6.csv) and the machine's
 * samples (watch.jsonl) in the folder named, step by step of stages.json:
 * only each step's steady part counts, not its ramp. Markdown on stdout.
 *
 *   node report.mjs <work folder>
 */
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const work = process.argv[2];
const STAGES = JSON.parse(
  readFileSync(
    process.env.LOAD_STAGES ?? new URL('./stages.json', import.meta.url),
    'utf8',
  ),
);
const step = STAGES.rampSeconds + STAGES.holdSeconds;

const q = (xs, p) => {
  if (!xs.length) return null;
  const s = Float64Array.from(xs).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const ms = (v) =>
  v === null
    ? '–'
    : v >= 1000
      ? `${(v / 1000).toFixed(1)} s`
      : `${Math.round(v)} ms`;
const pct = (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '–');

// k6's results, kept per step's steady part.
const steps = STAGES.people.map((people) => ({
  people,
  durations: [],
  byName: new Map(),
  requests: 0,
  failed: 0,
  statuses: new Map(),
  refused: 0,
  settled: [],
  unsettled: 0,
}));
let start = null;
const lines = createInterface({ input: createReadStream(`${work}/k6.csv`) });
let cols = null;
for await (const line of lines) {
  const f = line.split(',');
  if (!cols) {
    cols = Object.fromEntries(f.map((c, i) => [c, i]));
    continue;
  }
  const metric = f[cols.metric_name];
  const name = f[cols.name];
  if (name === 'setup') continue;
  const t = Number(f[cols.timestamp]);
  if (start === null && metric === 'http_reqs') start = t;
  if (start === null) continue;
  const i = Math.floor((t - start) / step);
  const into = (t - start) % step;
  const s = steps[i];
  if (!s || into < STAGES.rampSeconds) continue;
  const v = Number(f[cols.metric_value]);
  if (metric === 'http_req_duration') {
    s.durations.push(v);
    if (!s.byName.has(name)) s.byName.set(name, []);
    s.byName.get(name).push(v);
  } else if (metric === 'http_reqs') {
    s.requests++;
    const status = f[cols.status];
    s.statuses.set(status, (s.statuses.get(status) ?? 0) + 1);
  } else if (metric === 'http_req_failed') {
    s.failed += v;
  } else if (metric === 'refused') {
    s.refused += v;
  } else if (metric === 'order_settled') {
    s.settled.push(v);
  } else if (metric === 'order_unsettled') {
    s.unsettled += v;
  }
}

// The machine, per step.
const samples = existsSync(`${work}/watch.jsonl`)
  ? readFileSync(`${work}/watch.jsonl`, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse)
  : [];
for (const [i, s] of steps.entries()) {
  const from = (start ?? 0) * 1000 + (i * step + STAGES.rampSeconds) * 1000;
  const to = from + STAGES.holdSeconds * 1000;
  s.machine = samples.filter((x) => x.t >= from && x.t < to);
}
const mean = (xs) =>
  xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
const max = (xs) => (xs.length ? Math.max(...xs) : null);
const ran = steps.filter((s) => s.requests > 0);

const out = [];
out.push('# Load test: a mixed day', '');
out.push(
  `Steps of ${STAGES.holdSeconds} s at each number of people (after a ${STAGES.rampSeconds} s ramp); half on the public price pages, 35% browsing signed in, 15% trading. Answer times are for every request in the step's steady part. Failures are timeouts, lost connections and 5xx; refusals (409, 422) are answers the API means, such as an order the balance cannot cover.`,
  '',
);
out.push('## Answers and errors', '');
out.push(
  '| People | Requests/s | Median | 95th | 99th | Failed | Refused | Order on ledger (median / 95th) | Not on ledger in 60 s |',
);
out.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const s of ran) {
  out.push(
    `| ${s.people} | ${(s.requests / STAGES.holdSeconds).toFixed(1)} | ${ms(q(s.durations, 0.5))} | ${ms(q(s.durations, 0.95))} | ${ms(q(s.durations, 0.99))} | ${pct(s.failed, s.requests)} | ${s.refused} | ${ms(q(s.settled, 0.5))} / ${ms(q(s.settled, 0.95))} | ${s.unsettled} |`,
  );
}
out.push('', '## The machine', '');
out.push(
  '| People | Backend CPU (mean / max) | Backend MB | Postgres CPU | Chain CPU | Machine CPU | DB connections active / open (max) | Orders waiting for ledger (max) | Indexer behind (blocks, max) | Health check (max) |',
);
out.push('|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const s of ran) {
  const m = s.machine;
  out.push(
    `| ${s.people} | ${mean(m.map((x) => x.cpu.backend))}% / ${max(m.map((x) => x.cpu.backend))}% | ${max(m.map((x) => x.mb.backend))} | ${mean(m.map((x) => x.cpu.postgres))}% | ${mean(m.map((x) => x.cpu.chain))}% | ${mean(m.map((x) => x.cpu.machine))}% | ${max(m.map((x) => x.db.active))} / ${max(m.map((x) => x.db.open))} | ${max(m.map((x) => x.orders.submitted))} | ${max(m.map((x) => x.indexerLag ?? 0))} | ${ms(max(m.map((x) => x.healthMs)))} |`,
  );
}

// Where it turns.
const slow = ran.find((s) => q(s.durations, 0.95) > 2000);
const failing = ran.find((s) => s.failed / s.requests > 0.01);
out.push('', '## Where it turns', '');
out.push(
  `- 95th percentile answer over 2 s: ${slow ? `${slow.people} people` : 'not reached'}.`,
);
out.push(
  `- Failures over 1%: ${failing ? `${failing.people} people` : 'not reached'}.`,
);
for (const s of [slow, failing]
  .filter(Boolean)
  .filter((s, i, a) => a.indexOf(s) === i)) {
  out.push(
    '',
    `### Slowest routes at ${s.people} people (95th percentile)`,
    '',
  );
  out.push('| Route | Requests | Median | 95th |', '|---|---:|---:|---:|');
  [...s.byName.entries()]
    .map(([name, xs]) => ({
      name,
      n: xs.length,
      med: q(xs, 0.5),
      p95: q(xs, 0.95),
    }))
    .sort((a, b) => b.p95 - a.p95)
    .slice(0, 10)
    .forEach((r) =>
      out.push(`| ${r.name} | ${r.n} | ${ms(r.med)} | ${ms(r.p95)} |`),
    );
  const statuses = [...s.statuses.entries()].sort((a, b) => b[1] - a[1]);
  out.push(
    '',
    `Statuses: ${statuses.map(([k, v]) => `${k || 'none'} × ${v}`).join(', ')}.`,
  );
}
console.log(out.join('\n'));
