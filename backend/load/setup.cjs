/**
 * The load test's traders, made through the real services on top of the
 * sample data (run by run.sh, with its environment, after `nest build`):
 *
 * - every warehouse grown to LOAD_LOTS lots, so the crop fits;
 * - LOAD_SELLERS sellers (default 200), each holding a confirmed receipt of
 *   LOAD_SELLER_KG kg (default 1,000) of an active product, products in turn;
 * - LOAD_BUYERS buyers (default 200), each paid in LOAD_BUYER_TAKA taka
 *   (default 5,000,000) and recorded by Accounts;
 * - one password for all of them, ready to sign in.
 *
 * Writes who they are to the file named on the command line, for day.js.
 */
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DataSource } = require('typeorm');

const dist = (p) => require(join(__dirname, '..', 'dist', p));
const { appContext } = dist('scripts/app-context.js');
const { Importer } = dist('data/import/importer.js');
const { WarehouseService } = dist('modules/warehouse/warehouse.service.js');
const { CashService } = dist('modules/cash/cash.service.js');
const { PaymentAccountsService } = dist(
  'modules/payment-accounts/payment-accounts.service.js',
);
const { ProductsService } = dist('modules/products/products.service.js');
const { ListProductsQueryDto } = dist('modules/products/dto/product.dto.js');
const { PasswordHasher } = dist('common/crypto/password-hasher.service.js');
const { ChainClock } = dist('blockchain/chain-clock.js');
const { bdDate } = dist('common/time/bd-dates.js');
const { User } = dist('modules/users/entities/user.entity.js');

const SELLERS = Number(process.env.LOAD_SELLERS ?? 200);
const BUYERS = Number(process.env.LOAD_BUYERS ?? 200);
const SELLER_KG = Number(process.env.LOAD_SELLER_KG ?? 1000);
const BUYER_TAKA = process.env.LOAD_BUYER_TAKA ?? '5000000';
const LOTS = Number(process.env.LOAD_LOTS ?? 400);
const PASSWORD = 'Load-Test-2026!';
const out = process.argv[2];
if (!out) throw new Error('Name the file to write the traders to');

const log = (m) =>
  console.log(`${new Date().toISOString().slice(11, 19)} ${m}`);

async function main() {
  const app = await appContext();
  const get = (cls) => app.get(cls, { strict: false });
  const ds = app.get(DataSource);
  const users = ds.getRepository(User);
  const as = async (id) => {
    const u = await users.findOneByOrFail({ id });
    return {
      id: u.id,
      role: u.role,
      extraRoles: u.extraRoles,
      status: u.status,
      chainState: u.chainState,
      keyIndex: u.keyIndex,
      mustChangePassword: false,
    };
  };
  const first = async (role) =>
    as(
      (
        await users.findOneOrFail({
          where: { role },
          order: { createdAt: 'ASC' },
        })
      ).id,
    );

  try {
    const warehouse = get(WarehouseService);
    const admin = await first('admin');
    const accountant = await first('accounts');
    const inspector = await first('inspector');

    // Room for everyone's crop.
    const sites = await warehouse.listSites(admin);
    for (const site of sites) {
      await warehouse.updateSite(admin, site.id, { lotCount: LOTS });
    }
    log(`${sites.length} warehouses grown to ${LOTS} lots`);
    const operators = new Map();
    for (const op of await users.find({ where: { role: 'warehouse' } })) {
      const site = await warehouse.siteOf(op.id);
      if (site && !operators.has(site)) operators.set(site, await as(op.id));
    }

    const products = (
      await get(ProductsService).list(
        Object.assign(new ListProductsQueryDto(), {
          page: 1,
          limit: 100,
          status: 'active',
        }),
      )
    ).items.filter((p) => operators.has(p.site.id));
    if (!products.length)
      throw new Error('No active product at a staffed site');

    // People, through the importer.
    const rows = [];
    // Names take letters only: 1 → Ab, 2 → Ac, … (base 26).
    const letters = (n) => {
      let out = '';
      for (let x = n; x > 0; x = Math.floor(x / 26))
        out = String.fromCharCode(97 + (x % 26)) + out;
      return `A${out}`;
    };
    let serial = 0;
    const person = (role, n) => {
      serial++;
      const id = `L-${role.toUpperCase()}-${String(n).padStart(4, '0')}`;
      rows.push([
        id,
        role,
        `Load ${role === 'seller' ? 'Seller' : 'Buyer'} ${letters(n)}`,
        `0191${String(serial).padStart(7, '0')}`,
        `${1 + (serial % 9)}${String(100000000 + serial * 7919).slice(-9)}`,
        '1980-01-15',
        'BOGURA',
        `Village ${serial}, Bogura`,
        '',
      ]);
      return id;
    };
    const sellerIds = Array.from({ length: SELLERS }, (_, i) =>
      person('seller', i + 1),
    );
    const buyerIds = Array.from({ length: BUYERS }, (_, i) =>
      person('buyer', i + 1),
    );
    const csv = [
      'id,role,full_name,phone,nid,date_of_birth,district,address,acknowledge_flags',
      ...rows.map((r) => r.map((v) => `"${v}"`).join(',')),
    ].join('\n');
    const folder = mkdtempSync(join(tmpdir(), 'exchange-load-'));
    try {
      writeFileSync(join(folder, 'people.csv'), `${csv}\n`);
      const importer = new Importer(app, { folder });
      const problems = await importer.validate();
      if (problems.length) {
        throw new Error(
          `people.csv: ${problems
            .slice(0, 3)
            .map((p) => `${p.line} ${p.message}`)
            .join('; ')}`,
        );
      }
      log(`Importing ${rows.length} people (each gets a key on the ledger)…`);
      const { outcomes } = await importer.apply();
      const failed = outcomes.filter((o) => o.result === 'failed');
      if (failed.length)
        throw new Error(`Import failed: ${failed[0].id}: ${failed[0].message}`);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
    const idOf = new Map(
      (
        await ds.query(
          `SELECT external_id, internal_id FROM import_records WHERE kind = 'person' AND external_id LIKE 'L-%'`,
        )
      ).map((r) => [r.external_id, r.internal_id]),
    );
    const hash = await get(PasswordHasher).hash(PASSWORD);
    await ds.query(
      'UPDATE users SET password_hash = $1, must_change_password = false WHERE id = ANY($2::uuid[])',
      [hash, [...idOf.values()]],
    );
    const phoneOf = new Map(rows.map((r) => [r[0], r[3]]));

    // Sellers' crop, recorded by the site's operator, confirmed by the inspector.
    const today = bdDate(await get(ChainClock).now());
    const ends = new Date(Date.parse(`${today}T00:00:00Z`) + 180 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const sellers = [];
    for (const [i, ext] of sellerIds.entries()) {
      const product = products[i % products.length];
      const receipt = await warehouse.issue(operators.get(product.site.id), {
        sellerId: idOf.get(ext),
        productCode: product.code,
        readings: product.qualityLimits.map((l) => ({
          measure: l.measure,
          value: '0',
        })),
        quantity: SELLER_KG,
        intakeDate: today,
        expiresOn: ends,
      });
      await warehouse.confirm(inspector, receipt.id);
      sellers.push({ phone: phoneOf.get(ext), product: product.code });
      if ((i + 1) % 25 === 0) log(`${i + 1}/${SELLERS} sellers hold a receipt`);
    }

    // Buyers' money, recorded against the statement.
    const cash = get(CashService);
    const [balances] = await get(PaymentAccountsService).list(
      false,
      'balances',
    );
    // A paying-in slip, as a phone photo (as the sample data's).
    const slip = (i) =>
      Buffer.concat([
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x07]),
        Buffer.from('JFIF\0', 'latin1'),
        Buffer.from([0xff, 0xda, 0x00, 0x04, 0x01, 0x02]),
        Buffer.from(`load-slip-${i}`, 'latin1'),
        Buffer.from([0xff, 0xd9]),
      ]);
    for (const [i, ext] of buyerIds.entries()) {
      const payIn = await cash.submit(
        await as(idOf.get(ext)),
        {
          paymentAccountId: balances.id,
          amount: BUYER_TAKA,
          transferredOn:
            today < bdDate(new Date()) ? today : bdDate(new Date()),
          method: 'cash',
          reference: `LOAD-SLIP-${i + 1}`,
        },
        [slip(i)],
      );
      await cash.record(accountant, payIn.id, {
        statementReference: `LOAD-STMT-${Date.now()}-${i + 1}`,
        amount: BUYER_TAKA,
      });
      if ((i + 1) % 25 === 0) log(`${i + 1}/${BUYERS} buyers paid in`);
    }

    writeFileSync(
      out,
      JSON.stringify(
        {
          password: PASSWORD,
          products: products.map((p) => p.code),
          sellers,
          buyers: buyerIds.map((ext) => ({ phone: phoneOf.get(ext) })),
        },
        null,
        2,
      ),
    );
    log(
      `Ready: ${sellers.length} sellers, ${BUYERS} buyers, ${products.length} products`,
    );
  } finally {
    await app.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
