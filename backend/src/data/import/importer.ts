import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { INestApplicationContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, In } from 'typeorm';
import type { AuthUser } from '../../modules/auth/auth-user';
import { CatalogService } from '../../modules/catalog/catalog.service';
import {
  nidIdentity,
  normaliseNid,
  normalisePhone,
  runIdCheck,
} from '../../modules/participants/id-check/id-check';
import { ParticipantsService } from '../../modules/participants/participants.service';
import { PersonalDetails } from '../../modules/users/entities/personal-details.entity';
import { User } from '../../modules/users/entities/user.entity';
import { PersonalDetailsCodec } from '../../modules/users/personal-details.codec';
import {
  ParticipantStatus,
  Role,
  STAFF_ROLES,
} from '../../modules/users/roles';
import { CsvFormatError, type CsvRow, readCsv } from '../csv-read';
import { ImportRecord } from '../entities/import-record.entity';
import { IMPORT_FILES, type ImportFile, type PersonRow } from './import-files';

export interface ImportProblem {
  file: string;
  line: number;
  id: string | null;
  message: string;
}

export interface ImportOutcome {
  file: string;
  line: number;
  id: string;
  result: 'imported' | 'skipped' | 'failed';
  message: string;
}

export interface Credential {
  id: string;
  role: string;
  fullName: string;
  phone: string;
  temporaryPassword: string;
}

/** A parsed row: WeGro's id, the DTO-shaped values, and where it came from. */
interface Row {
  spec: ImportFile;
  line: number;
  id: string;
  data: Record<string, unknown>;
}

/**
 * Brings WeGro's own records in through the platform's rules: catalog
 * entries are added, and people are ID-checked, registered and verified on
 * the ledger with the right keys.
 *
 *   validate()  checks every file and row and reports every problem; nothing
 *               is written. apply() refuses to start unless this is clean.
 *   apply()     brings the rows in, in dependency order. Each row imported is
 *               recorded by WeGro's id, so running again skips it: a stopped
 *               import resumes where it left off.
 *
 * Validation reads each file once and checks duplicates with hash maps; the
 * database is asked once per kind for what was imported before.
 */
export class Importer {
  private readonly ds: DataSource;
  private readonly catalog: CatalogService;
  private readonly codec: PersonalDetailsCodec;
  private rows: Row[] = [];
  /** kind -> WeGro id -> platform id, from earlier runs. */
  private done = new Map<string, Map<string, string>>();

  constructor(
    private readonly app: INestApplicationContext,
    private readonly opts: {
      folder: string;
      adminPhone?: string;
    },
  ) {
    this.ds = app.get(DataSource);
    this.catalog = app.get(CatalogService, { strict: false });
    this.codec = app.get(PersonalDetailsCodec, { strict: false });
  }

  // --- Validation (dry run) ---------------------------------------------------

  async validate(): Promise<ImportProblem[]> {
    const problems: ImportProblem[] = [];
    const add = (
      file: string,
      line: number,
      id: string | null,
      message: string,
    ) => problems.push({ file, line, id, message });
    this.rows = [];

    // Files: known names only, known and required columns, unique ids.
    if (!existsSync(this.opts.folder)) {
      add(this.opts.folder, 0, null, 'folder not found');
      return problems;
    }
    const present = new Set(
      readdirSync(this.opts.folder).filter(
        (f) => f.endsWith('.csv') && !isOutput(f),
      ),
    );
    for (const f of present) {
      if (!IMPORT_FILES.some((s) => s.file === f)) {
        add(
          f,
          0,
          null,
          `unknown file; expected one of ${IMPORT_FILES.map((s) => s.file).join(', ')}`,
        );
      }
    }
    for (const spec of IMPORT_FILES) {
      if (!present.has(spec.file)) continue;
      let parsed: { headers: string[]; rows: CsvRow[] };
      try {
        parsed = readCsv(
          readFileSync(join(this.opts.folder, spec.file), 'utf8'),
        );
      } catch (error) {
        if (!(error instanceof CsvFormatError)) throw error;
        add(spec.file, error.line, null, error.reason);
        continue;
      }
      const unknown = parsed.headers.filter((h) => !(h in spec.columns));
      if (unknown.length)
        add(spec.file, 1, null, `unknown column(s): ${unknown.join(', ')}`);
      const missing = spec.required.filter((c) => !parsed.headers.includes(c));
      if (missing.length) {
        add(spec.file, 1, null, `missing column(s): ${missing.join(', ')}`);
        continue;
      }
      const ids = new Map<string, number>();
      for (const r of parsed.rows) {
        const id = r.values[spec.idColumn];
        const empty = spec.required.filter((c) => !r.values[c]);
        if (empty.length)
          add(spec.file, r.line, id || null, `empty: ${empty.join(', ')}`);
        if (!id) continue;
        if (ids.has(id)) {
          add(spec.file, r.line, id, `id also on line ${ids.get(id)}`);
          continue;
        }
        ids.set(id, r.line);
        this.rows.push({ spec, line: r.line, id, data: this.convert(spec, r) });
      }
    }
    await this.loadDone();

    // Each row against the API's own DTO.
    for (const row of this.rows) {
      const plain = { ...row.data };
      if (!row.spec.idIsField)
        delete plain[row.spec.columns[row.spec.idColumn][0]];
      const errors = await validate(plainToInstance(row.spec.dto, plain), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      for (const e of errors.flatMap(flatten))
        add(row.spec.file, row.line, row.id, e);
    }

    // References, uniqueness and the business rules of each kind.
    const byKind = (kind: string) =>
      this.rows.filter((r) => r.spec.kind === kind);
    await this.checkPeople(byKind('person'), add);
    this.checkCatalog(byKind('produce-type'), add);
    await this.checkActors(add);
    return problems.sort(
      (a, b) => a.file.localeCompare(b.file) || a.line - b.line,
    );
  }

  private convert(spec: ImportFile, r: CsvRow): Record<string, unknown> {
    const data: Record<string, unknown> = {};
    for (const [col, raw] of Object.entries(r.values)) {
      // Unknown columns are reported once for the file; their cells are not read.
      if (raw === '' || !(col in spec.columns)) continue;
      const [key, cell] = spec.columns[col];
      if (cell === 'int') data[key] = /^-?\d+$/.test(raw) ? Number(raw) : raw;
      else if (cell === 'bool') {
        const v = raw.toLowerCase();
        data[key] = ['true', 'yes', '1'].includes(v)
          ? true
          : ['false', 'no', '0'].includes(v)
            ? false
            : raw;
      } else data[key] = raw;
    }
    return data;
  }

  private async checkPeople(
    rows: Row[],
    add: (f: string, l: number, id: string | null, m: string) => void,
  ) {
    const phones = new Map<string, string>();
    const nids = new Map<string, string>();
    const pending: Array<{
      row: Row;
      phone: string | null;
      nid: string | null;
    }> = [];
    for (const row of rows) {
      const p = row.data as unknown as PersonRow;
      const file = row.spec.file;
      if (String(p.role) === Role.SUPER_ADMIN) {
        add(
          file,
          row.line,
          row.id,
          'the super admin is created by the reset or user:super-admin, not imported',
        );
        continue;
      }
      const report = runIdCheck({
        fullName: String(p.fullName ?? ''),
        phone: String(p.phone ?? ''),
        nid: String(p.nid ?? ''),
        dateOfBirth: String(p.dateOfBirth ?? ''),
        district: String(p.district ?? ''),
        address: String(p.address ?? ''),
      });
      for (const c of report.checks.filter((x) => x.result === 'fail')) {
        add(file, row.line, row.id, `ID check ${c.code}: ${c.message}`);
      }
      const flags = report.checks.filter((x) => x.result === 'warn');
      if (flags.length && !p.acknowledgeFlags) {
        add(
          file,
          row.line,
          row.id,
          `ID check flagged ${flags.map((f) => f.code).join(', ')}: review, then set acknowledge_flags to true`,
        );
      }
      if (this.done.get('person')?.has(row.id)) continue; // already in: no duplicate check
      // Each checked on its own: a bad phone must not hide a repeated NID.
      const phone = normalisePhone(String(p.phone ?? ''));
      const nid = normaliseNid(String(p.nid ?? ''));
      for (const [map, key, what] of [
        [phones, phone, 'phone'],
        [nids, nid && nidIdentity(nid), 'NID'],
      ] as const) {
        if (!key) continue;
        const other = map.get(key);
        if (other)
          add(file, row.line, row.id, `same ${what} as person ${other}`);
        else map.set(key, row.id);
      }
      pending.push({ row, phone, nid });
    }
    // Already registered here: one query each.
    const phoneOf = new Map(
      pending.flatMap((x) =>
        x.phone ? [[x, this.codec.phoneIndex(x.phone)] as const] : [],
      ),
    );
    const nidOf = new Map(
      pending.flatMap((x) =>
        x.nid ? [[x, this.codec.nidIndex(x.nid)] as const] : [],
      ),
    );
    if (phoneOf.size === 0 && nidOf.size === 0) return;
    const [byPhone, byNid] = await Promise.all([
      phoneOf.size
        ? this.ds.getRepository(User).find({
            where: { phoneIndex: In([...phoneOf.values()]) },
            select: { phoneIndex: true },
          })
        : [],
      nidOf.size
        ? this.ds.getRepository(PersonalDetails).find({
            where: { nidIndex: In([...nidOf.values()]) },
            select: { nidIndex: true },
          })
        : [],
    ]);
    const takenPhones = new Set(byPhone.map((u) => u.phoneIndex));
    const takenNids = new Set(byNid.map((d) => d.nidIndex));
    for (const x of pending) {
      const { file } = x.row.spec;
      if (takenPhones.has(phoneOf.get(x)!))
        add(file, x.row.line, x.row.id, 'phone is already registered');
      if (takenNids.has(nidOf.get(x)!))
        add(file, x.row.line, x.row.id, 'NID is already registered');
    }
  }

  /** Units and produce named by catalog rows exist in the catalog or the files. */
  private checkCatalog(
    produceRows: Row[],
    add: (f: string, l: number, id: string | null, m: string) => void,
  ) {
    const units = new Set([
      ...this.rows.filter((r) => r.spec.kind === 'unit').map((r) => r.id),
      ...this.catalog.bundle(true).units.map((u) => u.code),
    ]);
    for (const row of produceRows) {
      const unit =
        typeof row.data.unitCode === 'string' ? row.data.unitCode : '';
      if (unit && !units.has(unit))
        add(
          row.spec.file,
          row.line,
          row.id,
          `unit_code "${unit}" is not in the catalog or units.csv`,
        );
    }
  }

  /** Someone must verify non-staff people. */
  private async checkActors(
    add: (f: string, l: number, id: string | null, m: string) => void,
  ) {
    const people = this.rows.filter((r) => r.spec.kind === 'person');
    const nonStaff = people.some((r) => !STAFF_ROLES.has(r.data.role as Role));
    // A phone on the command line names who acts: someone else in the role
    // will not do, and one that is not a phone number matches nobody.
    const has = async (role: Role, phone: string | undefined) => {
      const wanted = phone === undefined ? undefined : normalisePhone(phone);
      return (
        people.some(
          (r) =>
            r.data.role === role &&
            (wanted === undefined ||
              (wanted !== null &&
                normalisePhone((r.data as unknown as PersonRow).phone) ===
                  wanted)),
        ) || !!(await this.findStaff(role, phone))
      );
    };
    const missing = (
      option: string,
      phone: string | undefined,
      who: string,
      task: string,
    ) =>
      add(
        'people.csv',
        0,
        null,
        phone === undefined
          ? `no ${who} to ${task}: add one to people.csv or pass --${option}`
          : `--${option} ${phone} is not a verified ${who} here or in people.csv`,
      );
    if (nonStaff && !(await has(Role.ADMIN, this.opts.adminPhone)))
      missing('admin-phone', this.opts.adminPhone, 'admin', 'verify people');
    if (
      people.some((r) => STAFF_ROLES.has(r.data.role as Role)) &&
      !(await this.superAdmin(false))
    ) {
      add(
        'people.csv',
        0,
        null,
        'staff are registered by the super admin, who does not exist yet: run npm run user:super-admin first',
      );
    }
  }

  // --- Apply -------------------------------------------------------------------

  /** Brings every row in. Call validate() first; refuses if it found problems. */
  async apply(): Promise<{
    outcomes: ImportOutcome[];
    credentials: Credential[];
  }> {
    const problems = await this.validate();
    if (problems.length)
      throw new Error(
        `${problems.length} problem(s) found; fix them and validate again`,
      );
    const outcomes: ImportOutcome[] = [];
    const credentials: Credential[] = [];
    const run = async (row: Row, work: () => Promise<string | null>) => {
      const done = this.done.get(row.spec.kind)?.get(row.id);
      if (done) {
        outcomes.push({
          file: row.spec.file,
          line: row.line,
          id: row.id,
          result: 'skipped',
          message: 'imported before',
        });
        return;
      }
      try {
        const internal = await work();
        if (internal === null) {
          outcomes.push({
            file: row.spec.file,
            line: row.line,
            id: row.id,
            result: 'skipped',
            message: 'already in the catalog',
          });
          return;
        }
        await this.ds.getRepository(ImportRecord).insert({
          kind: row.spec.kind,
          externalId: row.id,
          internalId: internal,
        });
        this.remember(row.spec.kind, row.id, internal);
        outcomes.push({
          file: row.spec.file,
          line: row.line,
          id: row.id,
          result: 'imported',
          message: '',
        });
      } catch (error) {
        outcomes.push({
          file: row.spec.file,
          line: row.line,
          id: row.id,
          result: 'failed',
          message: describe(error),
        });
      }
    };
    const rowsOf = (kind: string) =>
      this.rows.filter((r) => r.spec.kind === kind);

    // Catalog.
    for (const row of rowsOf('unit'))
      await run(row, () =>
        this.catalogEntry('units', row, (d) => this.catalog.createUnit(d)),
      );
    for (const row of rowsOf('produce-type'))
      await run(row, () =>
        this.catalogEntry('produceTypes', row, (d) =>
          this.catalog.createProduceType(d),
        ),
      );
    // People: staff first (the super admin registers and verifies them), then
    // everyone else (an admin registers them).
    const participants = this.app.get(ParticipantsService, { strict: false });
    const people = rowsOf('person');
    const isStaff = (r: Row) => STAFF_ROLES.has(r.data.role as Role);
    const superAdmin = await this.superAdmin(true);
    let admin: AuthUser | null = null;
    for (const row of [
      ...people.filter(isStaff),
      ...people.filter((r) => !isStaff(r)),
    ]) {
      await run(row, async () => {
        const p = row.data as unknown as PersonRow;
        let registrar = superAdmin!;
        if (!isStaff(row)) {
          admin ??= await this.adminActor();
          registrar = admin;
        }
        const res = await participants.register(
          registrar,
          {
            role: p.role,
            fullName: p.fullName,
            phone: p.phone,
            nid: p.nid,
            dateOfBirth: p.dateOfBirth,
            district: p.district,
            address: p.address,
          },
          // The sign-in details are written to the credentials file instead.
          { text: false },
        );
        const id = res.participant.id;
        await participants.verify(
          isStaff(row) ? superAdmin! : admin!,
          id,
          p.acknowledgeFlags ?? false,
        );
        credentials.push({
          id: row.id,
          role: p.role,
          fullName: p.fullName,
          phone: p.phone,
          temporaryPassword: res.temporaryPassword,
        });
        return id;
      });
    }

    return { outcomes, credentials };
  }

  // --- Helpers -------------------------------------------------------------------

  private async catalogEntry(
    list: 'units' | 'produceTypes',
    row: Row,
    create: (dto: never) => Promise<unknown>,
  ): Promise<string | null> {
    if (this.catalog[list].has(row.id)) return null;
    // The row was validated as this DTO class in validate().
    await create(plainToInstance(row.spec.dto, row.data) as never);
    return row.id;
  }

  private async loadDone() {
    const records = await this.ds.getRepository(ImportRecord).find();
    this.done = new Map();
    for (const r of records) this.remember(r.kind, r.externalId, r.internalId);
  }

  private remember(kind: string, ext: string, internal: string) {
    let m = this.done.get(kind);
    if (!m) this.done.set(kind, (m = new Map()));
    m.set(ext, internal);
  }

  private async superAdmin(required: boolean): Promise<AuthUser | null> {
    const u = await this.ds
      .getRepository(User)
      .findOneBy({ role: Role.SUPER_ADMIN });
    if (!u && required) throw new Error('No super admin');
    return u ? toActor(u) : null;
  }

  private async adminActor(): Promise<AuthUser> {
    return this.staffActor(Role.ADMIN, this.opts.adminPhone);
  }

  /** Validation found them; this one fails only if their own row did. */
  private async staffActor(role: Role, phone?: string): Promise<AuthUser> {
    const u = await this.findStaff(role, phone);
    if (!u)
      throw new Error(
        `No verified ${role}${phone ? ` with phone ${phone}` : ''}`,
      );
    return toActor(u);
  }

  /**
   * The verified person in `role` with this phone, or without one the first
   * such person. A phone that is not a phone number matches nobody.
   */
  private async findStaff(
    role: Role,
    phone: string | undefined,
  ): Promise<User | null> {
    const normalised = phone === undefined ? undefined : normalisePhone(phone);
    if (normalised === null) return null;
    return this.ds.getRepository(User).findOne({
      where: {
        role,
        status: ParticipantStatus.VERIFIED,
        ...(normalised && { phoneIndex: this.codec.phoneIndex(normalised) }),
      },
      order: { createdAt: 'ASC' },
    });
  }

}

function toActor(u: User): AuthUser {
  return {
    id: u.id,
    role: u.role,
    status: u.status,
    chainState: u.chainState,
    keyIndex: u.keyIndex,
    mustChangePassword: false,
  };
}

/** class-validator errors as plain messages (no import row nests objects). */
function flatten(e: import('class-validator').ValidationError): string[] {
  return Object.values(e.constraints ?? {});
}

function describe(error: unknown): string {
  if (error instanceof HttpException) {
    const body = error.getResponse() as { message?: unknown; code?: string };
    const message = Array.isArray(body.message)
      ? body.message.join('; ')
      : typeof body.message === 'string'
        ? body.message
        : error.message;
    return body.code ? `${body.code}: ${message}` : message;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Files the import writes next to the CSVs (reports, credentials). */
export function isOutput(file: string): boolean {
  return file.startsWith('import-report-') || file.startsWith('credentials-');
}
