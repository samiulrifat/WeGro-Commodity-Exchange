import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { actor, Role } from '../../../test/support/unit';
import { WEGRO_LENDER_ID } from './entities/lender.entity';
import { actsForLender, lenderActedFor, lenderSeenBy } from './lender-side';

describe('who acts for a lender’s own crop', () => {
  const SONALI = randomUUID();
  /** A database where a lender's staff member works at `bank` (or nowhere). */
  const manager = (bank: string | null | undefined) =>
    ({
      findOneBy: jest.fn(() =>
        Promise.resolve(bank === undefined ? null : { lenderId: bank }),
      ),
    }) as unknown as EntityManager;

  it('has admins and the super admin act for WeGro', async () => {
    for (const who of [
      actor(Role.SUPER_ADMIN),
      actor(Role.ADMIN),
      actor(Role.WAREHOUSE, { extraRoles: [Role.ADMIN] }),
    ]) {
      await expect(lenderActedFor(manager(SONALI), who)).resolves.toBe(
        WEGRO_LENDER_ID,
      );
    }
  });

  it('has a bank’s own staff act for their bank, and nobody else for any', async () => {
    await expect(
      lenderActedFor(manager(SONALI), actor(Role.LENDER)),
    ).resolves.toBe(SONALI);
    // Not placed at a bank, or gone: none.
    await expect(
      lenderActedFor(manager(null), actor(Role.LENDER)),
    ).resolves.toBeNull();
    await expect(
      lenderActedFor(manager(undefined), actor(Role.LENDER)),
    ).resolves.toBeNull();
    for (const role of [Role.ACCOUNTS, Role.AUDITOR, Role.SELLER, Role.BUYER]) {
      await expect(
        lenderActedFor(manager(SONALI), actor(role)),
      ).resolves.toBeNull();
    }
  });

  it('lets an auditor look at WeGro’s crop without acting for it', async () => {
    const auditor = actor(Role.AUDITOR);
    await expect(lenderSeenBy(manager(null), auditor)).resolves.toBe(
      WEGRO_LENDER_ID,
    );
    await expect(
      actsForLender(manager(null), auditor, WEGRO_LENDER_ID),
    ).resolves.toBe(false);
    await expect(
      lenderSeenBy(manager(SONALI), actor(Role.LENDER)),
    ).resolves.toBe(SONALI);
    await expect(
      lenderSeenBy(manager(null), actor(Role.ACCOUNTS)),
    ).resolves.toBeNull();
  });

  it('says whether someone acts for the lender holding a receipt', async () => {
    const admin = actor(Role.ADMIN);
    await expect(
      actsForLender(manager(null), admin, WEGRO_LENDER_ID),
    ).resolves.toBe(true);
    await expect(actsForLender(manager(null), admin, SONALI)).resolves.toBe(
      false,
    );
    await expect(
      actsForLender(manager(SONALI), actor(Role.LENDER), SONALI),
    ).resolves.toBe(true);
    await expect(
      actsForLender(manager(SONALI), actor(Role.LENDER), WEGRO_LENDER_ID),
    ).resolves.toBe(false);
  });
});
