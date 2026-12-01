import { ProduceRefDto } from '../../../common/dto/refs.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { DISTRICT_CODES } from '../../../common/reference/bd-districts';
import { CODE_PATTERN } from '../../catalog/catalog.enums';
import { ReceiptStatus, StorageType } from '../warehouse.enums';

const Text = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value.normalize('NFC').trim().replace(/\s+/g, ' ') || null
      : value,
  );

// --- Requests ---

export class CreateSiteDto {
  @ApiProperty({ example: 'Bogura Central Warehouse' })
  @Text()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;

  @ApiProperty({
    enum: DISTRICT_CODES,
    enumName: 'District',
    example: 'BOGURA',
  })
  @IsIn(DISTRICT_CODES)
  districtCode: string;

  @ApiProperty({ example: 'Shibganj road, Bogura Sadar' })
  @Text()
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  address: string;

  @ApiProperty({ enum: StorageType })
  @IsEnum(StorageType)
  storageType: StorageType;

  @ApiPropertyOptional({
    example: 500000,
    description: 'Capacity in kg',
    type: Number,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  capacityKg?: number | null;
}

/** Only what changes; the ledger gets the new fingerprint. */
export class UpdateSiteDto {
  @ApiPropertyOptional({ example: 'Bogura Central Warehouse' })
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ enum: DISTRICT_CODES, enumName: 'District' })
  @IsOptional()
  @IsIn(DISTRICT_CODES)
  districtCode?: string;

  @ApiPropertyOptional({ example: 'Shibganj road, Bogura Sadar' })
  @IsOptional()
  @Text()
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional({ enum: StorageType })
  @IsOptional()
  @IsEnum(StorageType)
  storageType?: StorageType;

  @ApiPropertyOptional({
    description: 'Capacity in kg; null removes it',
    type: Number,
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  capacityKg?: number | null;
}

export class ListSitesQueryDto {
  @ApiPropertyOptional({
    description: 'Words of the name, the address or the district',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['open', 'closed'] })
  @IsOptional()
  @IsIn(['open', 'closed'])
  state?: 'open' | 'closed';
}

/** The intake record shared by issuing and re-checking. */
class IntakeFieldsDto {
  @ApiPropertyOptional({ example: 100, type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000_000)
  bagCount?: number | null;

  @ApiPropertyOptional({
    example: '13.5',
    description: 'Moisture %, one decimal place',
    oneOf: [{ type: 'string' }, { type: 'number' }],
  })
  @IsOptional()
  moisturePercent?: string | number | null;

  @ApiPropertyOptional({ example: 'Bay C-4', type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(40)
  storageBay?: string | null;

  @ApiPropertyOptional({ maxLength: 1000, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

export class IssueReceiptDto extends IntakeFieldsDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The verified seller who deposited the goods',
  })
  @IsUUID('4')
  sellerId: string;

  @ApiProperty({
    example: 'MAIZE',
    description: 'Catalog produce; perishables are not stored',
  })
  @Matches(CODE_PATTERN, { message: '$property must be a catalog code' })
  produceCode: string;

  @ApiProperty({
    example: 5000,
    description: 'Whole units of the produce (its catalog unit)',
  })
  @IsInt()
  @Min(1)
  @Max(1_000_000_000_000)
  quantity: number;

  @ApiProperty({ example: '2026-10-12', description: 'Day the goods came in' })
  @IsDateString({ strict: true })
  intakeDate: string;

  @ApiProperty({ example: '2027-04-12', description: 'Valid through this day' })
  @IsDateString({ strict: true })
  expiresOn: string;
}

export class RecheckDto extends IntakeFieldsDto {
  @ApiProperty({
    example: '2027-04-10',
    description: 'Day of the quality re-check',
  })
  @IsDateString({ strict: true })
  checkedOn: string;

  @ApiProperty({
    example: '2027-10-12',
    description: 'New last valid day; must be later than now',
  })
  @IsDateString({ strict: true })
  newExpiresOn: string;
}

export class ListReceiptsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({ enum: ReceiptStatus })
  @IsOptional()
  @IsEnum(ReceiptStatus)
  status?: ReceiptStatus;
  @ApiPropertyOptional({
    example: '2026-11-05',
    description:
      'Only receipts still held that expire on or before this day (a re-check is due)',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  expiresBy?: string;

  @ApiPropertyOptional({
    description:
      'The owner: a mobile number, an NID or whole words of their name; or the receipt number',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

// --- Responses ---

class NamedDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  name: string;
}

export class SiteDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiProperty({ example: 'BOGURA' })
  districtCode: string;

  @ApiProperty({ example: 'Bogura' })
  districtName: string;

  @ApiProperty()
  address: string;

  @ApiProperty({ enum: StorageType })
  storageType: StorageType;

  @ApiPropertyOptional({ nullable: true, type: Number })
  capacityKg: number | null;

  @ApiProperty({ enum: ['submitted', 'registered'] })
  status: 'submitted' | 'registered';

  @ApiProperty({ description: 'Takes no new goods or operators' })
  closed: boolean;

  @ApiPropertyOptional({ nullable: true, type: Date })
  closedAt: Date | null;

  @ApiProperty({ type: [NamedDto] })
  operators: NamedDto[];

  @ApiProperty({
    type: [NamedDto],
    description: 'Quality inspectors assigned to it',
  })
  inspectors: NamedDto[];
}

export class OwnerDto {
  @ApiProperty({
    enum: ['seller', 'buyer'],
    description: 'The depositing seller, or a buyer of a part',
  })
  kind: 'seller' | 'buyer';

  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;
}

export class IntakeDto {
  @ApiPropertyOptional({ nullable: true, type: Number })
  bagCount: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '13.5' })
  moisturePercent: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  storageBay: string | null;

  @ApiProperty({ example: '2026-10-12' })
  intakeDate: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  notes: string | null;
}

export class RecheckViewDto {
  @ApiProperty()
  checkedOn: string;

  @ApiProperty()
  newExpiresOn: string;

  @ApiPropertyOptional({ nullable: true, type: Number })
  bagCount: number | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  moisturePercent: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  storageBay: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  notes: string | null;

  @ApiProperty({ enum: ['submitted', 'recorded'] })
  status: 'submitted' | 'recorded';
}

export class ReceiptDto {
  @ApiProperty({
    example: '0x…',
    description: 'Ledger id; what the QR encodes',
  })
  id: string;

  @ApiProperty({ type: NamedDto })
  site: NamedDto;

  @ApiProperty({ type: OwnerDto })
  owner: OwnerDto;

  @ApiProperty({ type: ProduceRefDto })
  produce: { code: string; name: string; unit: string; unitBn: string };

  @ApiProperty({ description: 'Still held under this receipt' })
  quantity: number;

  @ApiProperty()
  originalQuantity: number;

  @ApiProperty({ enum: ReceiptStatus })
  status: ReceiptStatus;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Split off from this receipt by a sale',
  })
  parentId: string | null;

  @ApiProperty({ type: IntakeDto })
  intake: IntakeDto;

  @ApiProperty({ example: '2027-04-12' })
  expiresOn: string;

  @ApiProperty({ description: 'Past the last valid day, by the ledger clock' })
  expired: boolean;

  @ApiPropertyOptional({ nullable: true, type: Date })
  issuedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  collectedAt: Date | null;

  @ApiProperty()
  detailsHash: string;

  @ApiProperty()
  verifyUrl: string;
}

export class ReceiptDetailDto extends ReceiptDto {
  @ApiProperty({ type: [RecheckViewDto] })
  rechecks: RecheckViewDto[];

  @ApiProperty({ type: [String], description: 'Receipts split off to buyers' })
  children: string[];
}

/** What anyone scanning a receipt QR sees. Never the owner. */
/** The site that holds a receipt, as the public check shows it. */
export class ReceiptSiteDto {
  @ApiProperty({ example: 'Bogura Central' })
  name: string;

  @ApiProperty({ example: 'Bogura' })
  district: string;
}

export class ReceiptVerificationDto {
  @ApiProperty({
    description: 'On the ledger, and its intake record here still matches',
  })
  genuine: boolean;

  @ApiPropertyOptional({ type: ProduceRefDto, nullable: true })
  produce: {
    code: string;
    name: string;
    nameBn: string;
    unit: string;
    unitBn: string;
  } | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  quantity: number | null;

  @ApiPropertyOptional({ type: ReceiptSiteDto, nullable: true })
  site: { name: string; district: string } | null;

  @ApiPropertyOptional({ nullable: true, enum: ReceiptStatus })
  status: ReceiptStatus | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  expiresOn: string | null;

  @ApiProperty()
  expired: boolean;

  @ApiPropertyOptional({ nullable: true, type: Date })
  issuedAt: Date | null;

  @ApiProperty({ description: 'A part sold off a larger receipt' })
  partOfLargerReceipt: boolean;
}

export class DepositorQueryDto {
  @ApiProperty({
    example: '01711000001',
    description: "The seller's phone number, as they give it",
  })
  @IsString()
  @MaxLength(20)
  phone: string;
}
