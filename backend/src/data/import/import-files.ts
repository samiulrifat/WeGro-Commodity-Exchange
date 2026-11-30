import { IsBoolean, IsOptional } from 'class-validator';
import {
  CreateProduceTypeDto,
  CreateUnitDto,
} from '../../modules/catalog/dto/catalog-request.dto';
import { RegisterParticipantDto } from '../../modules/participants/dto/participant-request.dto';

/** What a cell becomes before validation. */
export type Cell = 'text' | 'int' | 'bool';

export interface ImportFile {
  /** CSV file name in the import folder. */
  file: string;
  /** Kind recorded in import_records. */
  kind: string;
  /** The column holding WeGro's id for the row. */
  idColumn: string;
  /**
   * The id is one of the record's own fields (a catalog entry's code), so it
   * is validated with the rest; otherwise it is WeGro's id, kept only to
   * match rows across files and imports.
   */
  idIsField?: boolean;
  /** CSV column -> [DTO field, cell type]. */
  columns: Record<string, [string, Cell]>;
  /** Columns that must be present and non-empty. */
  required: string[];
  /** The class the row is validated as (the API's own DTO where there is one). */
  dto: new () => object;
}

// --- Rows without an API DTO -----------------------------------------------

/** People: the API's registration fields plus the import's own. */
export class PersonRow extends RegisterParticipantDto {
  @IsOptional()
  @IsBoolean()
  acknowledgeFlags?: boolean;
}

// --- The files, in the order they are applied -------------------------------

const entry = {
  code: ['code', 'text'],
  name: ['name', 'text'],
  name_bn: ['nameBn', 'text'],
  sort_order: ['sortOrder', 'int'],
} satisfies Record<string, [string, Cell]>;

export const IMPORT_FILES: ImportFile[] = [
  {
    file: 'units.csv',
    kind: 'unit',
    idColumn: 'code',
    idIsField: true,
    columns: {
      ...entry,
      kind: ['kind', 'text'],
      symbol: ['symbol', 'text'],
      symbol_bn: ['symbolBn', 'text'],
    },
    required: ['code', 'name', 'name_bn', 'kind', 'symbol', 'symbol_bn'],
    dto: CreateUnitDto,
  },
  {
    file: 'produce-types.csv',
    kind: 'produce-type',
    idColumn: 'code',
    idIsField: true,
    columns: {
      ...entry,
      category: ['category', 'text'],
      unit_code: ['unitCode', 'text'],
      typical_duration_months: ['typicalDurationMonths', 'int'],
      description: ['description', 'text'],
      description_bn: ['descriptionBn', 'text'],
    },
    required: ['code', 'name', 'name_bn', 'category', 'unit_code'],
    dto: CreateProduceTypeDto,
  },
  {
    file: 'people.csv',
    kind: 'person',
    idColumn: 'id',
    columns: {
      id: ['id', 'text'],
      role: ['role', 'text'],
      full_name: ['fullName', 'text'],
      phone: ['phone', 'text'],
      nid: ['nid', 'text'],
      date_of_birth: ['dateOfBirth', 'text'],
      district: ['district', 'text'],
      address: ['address', 'text'],
      acknowledge_flags: ['acknowledgeFlags', 'bool'],
    },
    required: [
      'id',
      'role',
      'full_name',
      'phone',
      'nid',
      'date_of_birth',
      'district',
      'address',
    ],
    dto: PersonRow,
  },
];
