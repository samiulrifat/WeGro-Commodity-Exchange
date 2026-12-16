/**
 * A mixed day on the exchange, for k6 (run by run.sh). Each simulated person
 * is one of three kinds, by their number:
 *
 * - half are visitors on the public price pages (markets, a book, a chart);
 * - 35% are signed-in traders browsing (dashboard, markets, a book, their
 *   orders, trades, receipts, money, notifications);
 * - 15% trade: sellers offer 100 kg from their receipts, buyers bid for 100
 *   kg or sell on what they bought, all at the day's reference price so the
 *   orders meet, and now and then one takes an order back.
 *
 * Each waits 2 to 5 seconds between pages, as people do. The number of
 * people ramps through stages.json. Every request is tagged with its route
 * (`name`) for the report; refusals the API means (409, 422) are counted
 * apart from failures. `order_settled` is how long a placed order takes to
 * leave "submitted" (the ledger has it).
 */
import http from 'k6/http';
import exec from 'k6/execution';
import { sleep } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const BASE = __ENV.BASE;
const PEOPLE = JSON.parse(open(__ENV.PEOPLE));
const STAGES = JSON.parse(open(__ENV.STAGES || './stages.json'));

const refused = new Counter('refused');
const settled = new Trend('order_settled', true);
const unsettled = new Counter('order_unsettled');

export const options = {
  scenarios: {
    day: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: STAGES.people.flatMap((n) => [
        { duration: `${STAGES.rampSeconds}s`, target: n },
        { duration: `${STAGES.holdSeconds}s`, target: n },
      ]),
      gracefulRampDown: '20s',
      gracefulStop: '30s',
    },
  },
  // Refusals the API means are answers, not failures.
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: false,
  noConnectionReuse: false,
};
http.setResponseCallback(
  http.expectedStatuses({ min: 200, max: 299 }, 409, 422),
);

/** Each product's price for the day: what the orders are placed at. */
export function setup() {
  const prices = {};
  for (const code of PEOPLE.products) {
    const res = http.get(`${BASE}/api/products/${code}/book`, {
      tags: { name: 'setup' },
    });
    prices[code] = res.json('data.referencePrice');
  }
  return { prices };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const think = () => sleep(2 + Math.random() * 3);
const todayBd = () =>
  new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);

// Per simulated person (each VU keeps its own copy).
let token = null;
let receipts = [];
let receiptsAt = 0;

function kind() {
  const slot = exec.vu.idInTest % 20;
  if (slot < 10) return 'visitor';
  if (slot < 17) return 'browser';
  return 'trader';
}

/** Who this person signs in as: sellers and buyers in turn. */
function who() {
  const n = exec.vu.idInTest;
  const seller = n % 2 === 0;
  const list = seller ? PEOPLE.sellers : PEOPLE.buyers;
  return { seller, ...list[Math.floor(n / 2) % list.length] };
}

function signIn() {
  const res = http.post(
    `${BASE}/api/auth/login`,
    JSON.stringify({ phone: who().phone, password: PEOPLE.password }),
    {
      headers: { 'content-type': 'application/json' },
      tags: { name: 'POST /auth/login' },
    },
  );
  token = res.status === 200 ? res.json('data.accessToken') : null;
}

/** A signed-in call; signs in again once if the token has run out. */
function api(method, path, body, name) {
  if (!token) signIn();
  const params = () => ({
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    tags: { name: name ?? `${method} ${path.split('?')[0]}` },
    timeout: '30s',
  });
  const send = () =>
    http.request(
      method,
      `${BASE}/api${path}`,
      body ? JSON.stringify(body) : null,
      params(),
    );
  let res = send();
  if (res.status === 401) {
    signIn();
    res = send();
  }
  if (res.status === 409 || res.status === 422)
    refused.add(1, { name: params().tags.name });
  return res;
}

function visitor(data) {
  const get = (path, name) =>
    http.get(`${BASE}/api${path}`, { tags: { name }, timeout: '30s' });
  get('/markets', 'GET /markets (public)');
  think();
  const code = pick(Object.keys(data.prices));
  get(`/products/${code}/book`, 'GET /products/:code/book (public)');
  get(
    `/products/${code}/history?range=${pick(['1m', '3m', '1y'])}`,
    'GET /products/:code/history (public)',
  );
  think();
}

function browser(data) {
  const code = pick(Object.keys(data.prices));
  const pages = [
    () => {
      api('GET', '/dashboard/mine');
      api('GET', '/notifications/unread-count');
    },
    () => api('GET', '/markets'),
    () => {
      api('GET', `/products/${code}/book`, null, 'GET /products/:code/book');
    },
    () => api('GET', '/orders?status=open'),
    () => api('GET', '/trades'),
    () => api('GET', '/warehouse-receipts?status=issued'),
    () => api('GET', '/notifications'),
  ];
  pick(pages)();
  think();
}

/** Waits for the ledger to take an order, up to 60 s, and times it. */
function follow(placed) {
  if (placed.status !== 201 && placed.status !== 200) return;
  const id = placed.json('data.id');
  if (placed.json('data.status') !== 'submitted') {
    settled.add(placed.timings.duration);
    return;
  }
  const start = Date.now() - placed.timings.duration;
  for (let i = 0; i < 120; i++) {
    sleep(0.5);
    const res = api('GET', `/orders/${id}`, null, 'GET /orders/:id');
    if (res.status === 200 && res.json('data.status') !== 'submitted') {
      settled.add(Date.now() - start);
      return;
    }
  }
  unsettled.add(1);
}

/** Offers 100 kg from a receipt with some free, if there is one. */
function sell(data) {
  if (Date.now() - receiptsAt > 30_000 || !receipts.length) {
    const res = api(
      'GET',
      '/warehouse-receipts?status=issued&purpose=for_sale&limit=100',
      null,
      'GET /warehouse-receipts?status=issued&purpose=for_sale',
    );
    receipts = res.status === 200 ? res.json('data') : [];
    receiptsAt = Date.now();
  }
  const free = receipts.filter(
    (r) =>
      !r.expired &&
      r.purpose === 'for_sale' &&
      r.quantity -
        (r.heldForOrders ?? 0) -
        (r.awaitingPayment ?? 0) -
        (r.releasing ?? 0) >=
        100,
  );
  if (!free.length) return false;
  const r = pick(free);
  r.heldForOrders = (r.heldForOrders ?? 0) + 100;
  follow(
    api('POST', '/orders/asks', {
      receiptId: r.id,
      quantity: 100,
      minQuantity: 100,
      price: data.prices[r.product.code],
      endsOn: todayBd(),
    }),
  );
  return true;
}

function buy(data) {
  const code = pick(Object.keys(data.prices));
  follow(
    api('POST', '/orders/bids', {
      productCode: code,
      quantity: 100,
      price: data.prices[code],
      endsOn: todayBd(),
    }),
  );
}

function trader(data) {
  const me = who();
  const roll = Math.random();
  if (roll < 0.1) {
    // Takes an order back.
    const open = api('GET', '/orders?status=open&limit=5');
    const mine = open.status === 200 ? open.json('data') : [];
    if (mine.length)
      api(
        'POST',
        `/orders/${pick(mine).id}/cancel`,
        null,
        'POST /orders/:id/cancel',
      );
  } else if (me.seller) {
    if (!sell(data)) browser(data);
  } else if (roll < 0.4) {
    // Sells on what they bought, if anything.
    if (!sell(data)) buy(data);
  } else {
    buy(data);
  }
  think();
}

export default function (data) {
  const k = kind();
  if (k === 'visitor') visitor(data);
  else if (k === 'browser') browser(data);
  else trader(data);
}
