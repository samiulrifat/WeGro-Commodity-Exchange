import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { QueryFailedError } from 'typeorm';
import {
  actor,
  fakeCatalog,
  fakeRepo,
  fakeTx,
  revert,
  Role,
} from '../../../test/support/unit';
import { ProductStatus, QualityMeasure } from './product.enums';
import { productFingerprint, ProductsService } from './products.service';

const SITE = '7b1e8c4a-1111-4111-8111-111111111111';
const admin = actor(Role.ADMIN);

/** A product as stored: one tonne lots of maize priced per kg. */
const stored = (over: object = {}) => {
  const p = {
    code: 'MAIZE-BOG',
    name: 'Maize, Bogura',
    nameBn: 'ভুট্টা, বগুড়া',
    produceCode: 'MAIZE',
    variety: null,
    varietyBn: null,
    qualityLimits: [{ measure: QualityMeasure.MOISTURE, max: '14.0' }],
    lotSize: 1000,
    priceUnitCode: 'KG',
    priceUnitSize: 1,
    tickPoisha: 10,
    priceLimitBps: 1000,
    siteId: SITE,
    status: ProductStatus.ACTIVE,
    sortOrder: 0,
    chainState: 'registered',
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  };
  return { ...p, detailsHash: productFingerprint(p as never) };
};

const unique = (constraint?: string) =>
  new QueryFailedError('INSERT ...', [], {
    code: '23505',
    constraint,
  } as unknown as Error);

function build(
  opts: {
    row?: object | null;
    site?: object | null;
    exists?: boolean;
    cropUnit?: string;
  } = {},
) {
  const products = fakeRepo({
    existsBy: jest.fn(() => Promise.resolve(opts.exists ?? false)),
    findOneBy: jest.fn(() =>
      Promise.resolve(opts.row === undefined ? stored() : opts.row),
    ),
    create: jest.fn((x: object = {}) => ({ ...x })),
  });
  const sites = fakeRepo({
    findOneBy: jest.fn(() =>
      Promise.resolve(
        opts.site === undefined
          ? { id: SITE, status: 'registered', closed: false }
          : opts.site,
      ),
    ),
    find: jest.fn(() => Promise.resolve([])),
  });
  const chain = fakeTx();
  const catalog = fakeCatalog({
    units: [
      { code: 'KG', kind: 'mass' },
      { code: 'LITRE', kind: 'volume' },
    ],
    produceTypes: [
      {
        code: 'MAIZE',
        unitCode: opts.cropUnit ?? 'KG',
        category: 'storable_crop',
      },
    ],
  });
  const service = new ProductsService(
    products as never,
    fakeRepo() as never,
    sites as never,
    catalog as never,
    chain.tx as never,
    { apply: jest.fn(() => Promise.resolve()) } as never,
  );
  return { service, products, chain };
}

const create = {
  code: 'MAIZE-BOG',
  name: 'Maize, Bogura',
  nameBn: 'ভুট্টা, বগুড়া',
  produceCode: 'MAIZE',
  qualityLimits: [{ measure: QualityMeasure.MOISTURE, max: '14' }],
  lotSize: 1000,
  priceUnitCode: 'KG',
  priceUnitSize: 1,
  tick: '0.10',
  priceLimitPercent: '10',
  siteId: SITE,
};

describe('ProductsService', () => {
  describe('when the ledger refuses', () => {
    it('removes a product it would not register', async () => {
      const { service, products, chain } = build({ row: null });
      chain.fail(revert('SiteIsClosed'));
      await expect(service.create(admin, create as never)).rejects.toThrow();
      expect(products.delete).toHaveBeenCalledWith({ code: 'MAIZE-BOG' });
    });

    it('puts back terms it would not take', async () => {
      const { service, products, chain } = build();
      chain.fail(revert('InvalidTerms'));
      await expect(
        service.update(admin, 'MAIZE-BOG', { tick: '0.20' }),
      ).rejects.toThrow();
      expect(products.update).toHaveBeenLastCalledWith(
        { code: 'MAIZE-BOG' },
        expect.objectContaining({ tickPoisha: 10, status: 'active' }),
      );
    });

    it('puts back a pause it would not take', async () => {
      const { service, products, chain } = build();
      chain.fail(revert('TermsUnchanged'));
      await expect(
        service.setStatus(admin, 'MAIZE-BOG', ProductStatus.PAUSED),
      ).rejects.toThrow();
      expect(products.update).toHaveBeenLastCalledWith(
        { code: 'MAIZE-BOG' },
        expect.objectContaining({ status: 'active' }),
      );
    });

    it('leaves the database alone when the node itself fails', async () => {
      const made = build({ row: null });
      made.chain.fail(new Error('node down'));
      await expect(made.service.create(admin, create as never)).rejects.toThrow(
        'node down',
      );
      expect(made.products.delete).not.toHaveBeenCalled();
      const changed = build();
      changed.chain.fail(new Error('node down'));
      await expect(
        changed.service.update(admin, 'MAIZE-BOG', { tick: '0.20' }),
      ).rejects.toThrow('node down');
      expect(changed.products.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('names and codes taken', () => {
    it('tells a name taken from a code taken, and passes other failures on', async () => {
      const name = build({ row: null });
      name.products.insert.mockRejectedValueOnce(unique('uq_products_name'));
      await expect(
        name.service.create(admin, create as never),
      ).rejects.toMatchObject({
        response: { code: 'CATALOG_NAME_EXISTS' },
      });
      const code = build({ row: null });
      code.products.insert.mockRejectedValueOnce(unique('PK_products'));
      await expect(
        code.service.create(admin, create as never),
      ).rejects.toMatchObject({
        response: { code: 'CATALOG_CODE_EXISTS' },
      });
      const other = build({ row: null });
      other.products.insert.mockRejectedValueOnce(
        new QueryFailedError('INSERT ...', [], { code: '23514' } as never),
      );
      await expect(
        other.service.create(admin, create as never),
      ).rejects.toThrow(QueryFailedError);
      const plain = build();
      plain.products.update.mockRejectedValueOnce(new Error('disk full'));
      await expect(
        plain.service.update(admin, 'MAIZE-BOG', { name: 'Other' }),
      ).rejects.toThrow('disk full');
      const renamed = build();
      renamed.products.update.mockRejectedValueOnce(unique('uq_products_name'));
      await expect(
        renamed.service.update(admin, 'MAIZE-BOG', { name: 'Other' }),
      ).rejects.toThrow(ConflictException);
    });

    it('refuses a code already defined before anything else', async () => {
      const { service, chain } = build({ exists: true });
      await expect(service.create(admin, create as never)).rejects.toThrow(
        ConflictException,
      );
      expect(chain.sent).toEqual([]);
    });
  });

  describe('lots of 1 tonne', () => {
    it('keeps every lot at 1,000 kg, and takes it as given when left out', async () => {
      await expect(
        build().service.update(admin, 'MAIZE-BOG', { lotSize: 2000 }),
      ).rejects.toMatchObject({
        response: {
          details: {
            problems: [
              expect.objectContaining({
                code: 'LOT_SIZE_FIXED',
                details: { lotSize: 1000 },
              }),
            ],
          },
        },
      });
      const { service, chain } = build({ row: null });
      const { lotSize: _, ...rest } = create as typeof create & {
        lotSize?: number;
      };
      // (Reading it back finds nothing in this fake.)
      await service.create(admin, rest as never).catch(() => undefined);
      expect(chain.sent[0]).toMatchObject({
        method: 'registerProduct',
        args: expect.arrayContaining([
          expect.objectContaining({ lotSize: 1000n }),
        ]),
      });
    });

    it('is only for crops counted in kg', async () => {
      const made = build({ row: null, cropUnit: 'LITRE' });
      await expect(
        made.service.create(admin, create as never),
      ).rejects.toMatchObject({
        response: { code: 'CROP_NOT_IN_KG', details: { unit: 'LITRE' } },
      });
    });
  });

  describe('edges', () => {
    it('answers a missing product and site with 404s', async () => {
      await expect(build({ row: null }).service.one('NOPE')).rejects.toThrow(
        NotFoundException,
      );
      await expect(
        build({ row: null, site: null }).service.create(admin, create as never),
      ).rejects.toThrow(NotFoundException);
      await expect(
        build({
          row: null,
          site: { id: SITE, status: 'submitted', closed: false },
        }).service.create(admin, create as never),
      ).rejects.toThrow(NotFoundException);
    });

    it('names a site it cannot find as nothing, rather than failing', async () => {
      const dto = await build().service.one('MAIZE-BOG');
      expect(dto.site).toEqual({ id: SITE, name: '', districtCode: '' });
    });

    it('keeps the price unit when an edit leaves it out', async () => {
      const { service, chain } = build();
      await service.update(admin, 'MAIZE-BOG', { tick: '0.20' });
      expect(chain.sent[0].method).toBe('setTerms');
      // A bad tick alone is all that is wrong.
      await expect(
        service.update(admin, 'MAIZE-BOG', { tick: 'abc' } as never),
      ).rejects.toThrow(UnprocessableEntityException);
    });
  });
});
