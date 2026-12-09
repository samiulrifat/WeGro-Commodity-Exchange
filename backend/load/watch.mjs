/**
 * Samples the machine every 5 s while the day runs (run.sh starts and stops
 * it), one JSON line per sample: the CPU and memory of the backend, the
 * chain node and Postgres; the whole machine's CPU; the backend's database
 * connections in use; orders still waiting for the ledger; how far the
 * indexer trails the chain; and how long the health check takes, which
 * shows the backend's event loop falling behind.
 *
 *   node watch.mjs <out.jsonl> <api port> <chain port> <schema>
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';

const [out, apiPort, chainPort, schema] = process.argv.slice(2);
const TICKS = 100;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

/** The process listening on a port. */
function listener(port) {
  const line = execFileSync('ss', ['-ltnpH', `sport = :${port}`], {
    encoding: 'utf8',
  });
  return Number(/pid=(\d+)/.exec(line)?.[1] ?? 0);
}

/** CPU ticks used so far and memory (MB) of some processes. */
function usage(pids) {
  let ticks = 0;
  let mb = 0;
  for (const pid of pids) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
        .split(') ')[1]
        .split(' ');
      ticks += Number(stat[11]) + Number(stat[12]);
      const rss = /VmRSS:\s+(\d+)/.exec(
        readFileSync(`/proc/${pid}/status`, 'utf8'),
      );
      mb += Number(rss?.[1] ?? 0) / 1024;
    } catch {
      // Gone since it was listed.
    }
  }
  return { ticks, mb };
}

const postgres = () =>
  readdirSync('/proc')
    .filter((d) => /^\d+$/.test(d))
    .filter((d) => {
      try {
        return readFileSync(`/proc/${d}/comm`, 'utf8').trim() === 'postgres';
      } catch {
        return false;
      }
    });

function machine() {
  const [, ...f] = readFileSync('/proc/stat', 'utf8')
    .split('\n')[0]
    .split(/\s+/)
    .map(Number);
  return {
    busy: f[0] + f[1] + f[2] + f[5] + f[6] + f[7],
    all: f.reduce((a, b) => a + b, 0),
  };
}

async function head() {
  const res = await fetch(`http://127.0.0.1:${chainPort}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_blockNumber',
      params: [],
    }),
  });
  return Number.parseInt((await res.json()).result, 16);
}

const procs = { backend: listener(apiPort), chain: listener(chainPort) };
let last = null;
for (;;) {
  const now = Date.now();
  const cur = {
    backend: usage([procs.backend]),
    chain: usage([procs.chain]),
    postgres: usage(postgres()),
    machine: machine(),
  };
  const started = performance.now();
  let health = null;
  try {
    await fetch(`http://127.0.0.1:${apiPort}/api/health`, {
      signal: AbortSignal.timeout(10_000),
    });
    health = Math.round(performance.now() - started);
  } catch {
    health = -1;
  }
  const [[conn], [orders], [indexer], chainHead] = await Promise.all([
    db
      .query(
        `SELECT count(*) FILTER (WHERE state = 'active')::int AS active, count(*)::int AS open
           FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
      )
      .then((r) => r.rows),
    db
      .query(
        `SELECT count(*) FILTER (WHERE status = 'submitted')::int AS submitted,
                count(*) FILTER (WHERE status = 'open')::int AS open,
                count(*) FILTER (WHERE needs_matching)::int AS matching
           FROM "${schema}".orders`,
      )
      .then((r) => r.rows),
    db
      .query(
        `SELECT max(last_block)::int AS block FROM "${schema}".indexer_state`,
      )
      .then((r) => r.rows),
    head().catch(() => null),
  ]);
  if (last) {
    const secs = (now - last.at) / 1000;
    const pct = (k) =>
      Math.round(((cur[k].ticks - last[k].ticks) / TICKS / secs) * 100);
    appendFileSync(
      out,
      `${JSON.stringify({
        t: now,
        cpu: {
          backend: pct('backend'),
          chain: pct('chain'),
          postgres: pct('postgres'),
          machine: Math.round(
            ((cur.machine.busy - last.machine.busy) /
              (cur.machine.all - last.machine.all)) *
              100,
          ),
        },
        mb: {
          backend: Math.round(cur.backend.mb),
          chain: Math.round(cur.chain.mb),
        },
        db: conn,
        orders,
        indexerLag:
          chainHead === null || indexer.block === null
            ? null
            : chainHead - indexer.block,
        healthMs: health,
      })}\n`,
    );
  }
  last = { ...cur, at: now };
  await new Promise((r) =>
    setTimeout(r, Math.max(0, 5000 - (Date.now() - now))),
  );
}
