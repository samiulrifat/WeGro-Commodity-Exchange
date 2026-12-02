/** Shared setup for the jobs suites: one app per test file. */
import request from 'supertest';
import { DataSource } from 'typeorm';
import { ChainClock } from '../../src/blockchain/chain-clock';
import { bdDate } from '../../src/common/time/bd-dates';
import { User } from '../../src/modules/users/entities/user.entity';
import { Role } from '../../src/modules/users/roles';
import { demoToken, startChainApp, waitForDemoAccounts } from './chain-app';
import { travel as chainTravel } from './chain-time';
import { market } from './market';

/** One app's handles, with helpers bound to it. */
export async function boot(env: Record<string, string>) {
  const chain = await startChainApp({ DEMO_MODE: 'true', ...env });
  const http = request(chain.app.getHttpServer());
  await waitForDemoAccounts(chain);
  const t: Record<string, string> = {};
  for (const r of [
    Role.SUPER_ADMIN,
    Role.ADMIN,
    Role.ACCOUNTS,
    Role.AUDITOR,
    Role.BUYER,
    Role.WAREHOUSE,
    Role.INSPECTOR,
    Role.SELLER,
  ]) {
    t[r] = await demoToken(http, r);
  }
  const users = chain.app.get(DataSource).getRepository(User);
  const demo = (role: Role) => users.findOneByOrFail({ role, isDemo: true });
  const as = (token: string) => ({
    get: (path: string) =>
      http.get(`/api${path}`).auth(token, { type: 'bearer' }),
    post: (path: string, body: object = {}) =>
      http.post(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
    put: (path: string, body: object) =>
      http.put(`/api${path}`).auth(token, { type: 'bearer' }).send(body),
  });
  const day = async (offset = 0) => {
    const now = await chain.app.get(ChainClock).now();
    return bdDate(new Date(now.getTime() + offset * 86_400_000));
  };
  const m = market(
    as,
    {
      t,
      sellerId: (await demo(Role.SELLER)).id,
      operatorId: (await demo(Role.WAREHOUSE)).id,
    },
    day,
  );
  /** A deal the seller approved that the buyer never pays; returns its id. */
  const unpaidDeal = async () => m.deal(await m.listing(), 100);
  const travel = async (seconds: number) => {
    return chainTravel(chain.app, seconds);
  };
  return { chain, t, as, unpaidDeal, travel };
}
