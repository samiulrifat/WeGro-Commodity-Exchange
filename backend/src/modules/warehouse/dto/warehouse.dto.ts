import { ProduceRefDto } from '../../../common/dto/refs.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDefined,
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
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { DISTRICT_CODES } from '../../../common/reference/bd-districts';
import { CODE_PATTERN } from '../../catalog/catalog.enums';
import { QualityMeasure } from '../../products/product.enums';
import {
  ExpectedBasis,
  ReceiptPurpose,
  ReceiptStatus,
  StorageType,
} from '../warehouse.enums';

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

  @ApiProperty({
    example: 30,
    description:
      'Its size: lots of 10 units, each unit a fixed floor space. How many kg a unit holds depends on the crop (set at each QC); the nominal capacity is lots × 1,000 kg.',
  })
  @IsInt()
  @Min(1)
  @Max(100_000)
  lotCount: number;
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
    example: 30,
    description:
      'Lots of 1 tonne; never fewer than the highest lot holding crop',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  lotCount?: number;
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

  @ApiPropertyOptional({ maxLength: 1000, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
}

/** One quality measure as found at intake. */
export class QualityReadingDto {
  @ApiProperty({ enum: QualityMeasure, enumName: 'QualityMeasure' })
  @IsEnum(QualityMeasure)
  measure: QualityMeasure;

  @ApiProperty({
    example: '13.5',
    description: 'In the measure’s unit (% or ppb)',
    oneOf: [{ type: 'string' }, { type: 'number' }],
  })
  @IsDefined()
  value: string | number;
}

/** An operator takes crop in against a seller's QC: the receipt is issued at once. */
export class IssueReceiptDto {
  @ApiProperty({
    example: '0x…',
    description:
      'The QC the seller presents: issued by an inspector of your site, not yet used',
  })
  @Matches(/^0x[0-9a-fA-F]{64}$/, { message: '$property must be a QC id' })
  qualityCheckId: string;

  @ApiProperty({ example: '2026-10-12', description: 'Day the goods came in' })
  @IsDateString({ strict: true })
  intakeDate: string;

  @ApiProperty({ example: '2027-04-12', description: 'Valid through this day' })
  @IsDateString({ strict: true })
  expiresOn: string;

  @ApiPropertyOptional({ maxLength: 1000, type: String })
  @IsOptional()
  @Text()
  @IsString()
  @MaxLength(1000)
  notes?: string | null;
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

  @ApiPropertyOptional({
    type: [QualityReadingDto],
    description:
      'One reading for each of the product’s quality limits; the crop must still meet them',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => QualityReadingDto)
  readings?: QualityReadingDto[];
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
    enum: ReceiptPurpose,
    enumName: 'ReceiptPurpose',
    description: 'Only receipts whose holder chose this',
  })
  @IsOptional()
  @IsEnum(ReceiptPurpose)
  purpose?: ReceiptPurpose;

  @ApiPropertyOptional({
    enum: ['true'],
    description: 'Only receipts with a re-check waiting for an inspector',
  })
  @IsOptional()
  @IsIn(['true'])
  recheckPending?: 'true';

  @ApiPropertyOptional({
    enum: ['true'],
    description:
      'Only the receipts held by the lender the caller acts for (or, for an auditor, WeGro’s)',
  })
  @IsOptional()
  @IsIn(['true'])
  lenderHeld?: 'true';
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

export class NamedDto {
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

  @ApiPropertyOptional({
    nullable: true,
    type: Number,
    description:
      'Nominal: lots × 1,000 kg. What fits depends on each crop’s unit size.',
  })
  capacityKg: number | null;

  @ApiProperty({ description: 'Lots of 10 units each' })
  lotCount: number;

  @ApiProperty({ description: 'Units holding crop now (of lotCount × 10)' })
  unitsUsed: number;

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
    enum: ['seller', 'buyer', 'lender'],
    description:
      'The depositing seller, a buyer of a part, or a lender holding its own crop (WeGro from a loan settlement, a bank from a default)',
  })
  kind: 'seller' | 'buyer' | 'lender';

  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty()
  name: string;

  @ApiPropertyOptional({ description: 'A lender’s Bengali name' })
  nameBn?: string;
}

export class ReadingViewDto {
  @ApiProperty({ enum: QualityMeasure, enumName: 'QualityMeasure' })
  measure: QualityMeasure;

  @ApiProperty({ example: '13.5' })
  value: string;
}

export class PlacementDto {
  @ApiProperty({ example: 6, description: 'Lot number at the site' })
  lot: number;

  @ApiProperty({
    type: [Number],
    example: [1, 2, 3],
    description: 'Its units (1-10, each holding the receipt’s unitKg)',
  })
  units: number[];
}

class LotUnitDto {
  @ApiProperty({ example: 4, description: '1-10' })
  unit: number;

  @ApiProperty({ description: 'The receipt this unit’s crop is held on' })
  receiptId: string;

  @ApiProperty({ example: 75, description: 'Kilograms it holds' })
  kg: number;

  @ApiProperty({ type: () => ProductRefDto })
  product: { code: string; name: string; nameBn: string };

  @ApiProperty({ type: NamedDto, description: 'Its holder' })
  owner: { id: string; name: string };

  @ApiProperty({
    description: 'Its receipt is being taken in: not on the ledger yet',
  })
  pending: boolean;
}

export class LotDto {
  @ApiProperty({ example: 6 })
  lot: number;

  @ApiProperty({
    type: [LotUnitDto],
    description: 'Its filled units; the rest of its 10 are free',
  })
  units: LotUnitDto[];
}

export class ProductRefDto {
  @ApiProperty({ example: 'MAIZE-BOG' })
  code: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  nameBn: string;
}

export class QcRefDto {
  @ApiProperty({ example: '0x…', description: 'The QC’s ledger id' })
  id: string;

  @ApiProperty({ example: '2026-10-12' })
  checkedOn: string;

  @ApiProperty({ type: NamedDto, description: 'The inspector who issued it' })
  inspector: { id: string; name: string };
}

export class IntakeDto {
  @ApiProperty({ type: [ReadingViewDto] })
  readings: ReadingViewDto[];

  @ApiProperty({ type: [PlacementDto] })
  placements: PlacementDto[];

  @ApiPropertyOptional({
    type: () => QcRefDto,
    nullable: true,
    description:
      'The QC it was taken in against; null on receipts from before QCs',
  })
  qualityCheck: QcRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Number })
  bagCount: number | null;

  @ApiPropertyOptional({ nullable: true, type: String, example: '13.5' })
  moisturePercent: string | null;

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
  notes: string | null;

  @ApiProperty({ type: [ReadingViewDto] })
  readings: ReadingViewDto[];

  @ApiProperty({
    enum: ['submitted', 'pending', 'recorded', 'rejected'],
    description:
      'Sent; waiting for an inspector; confirmed (the term was extended); rejected',
  })
  status: 'submitted' | 'pending' | 'recorded' | 'rejected';

  @ApiPropertyOptional({
    type: NamedDto,
    nullable: true,
    description: 'The inspector who confirmed or rejected it',
  })
  decidedBy: { id: string; name: string } | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  decidedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  rejectionReason: string | null;
}

/** What the seller can expect for crop put up For Sale, worked out then. */
export class ExpectedPayableDto {
  @ApiProperty({
    example: '29700.00',
    description: 'The kg at the price worked out, in taka',
  })
  payable: string;

  @ApiProperty({
    enum: ExpectedBasis,
    enumName: 'ExpectedBasis',
    description:
      "The price used: the 7-day average of paid trades weighted by kg, else the last close, else the product's reference price",
  })
  basis: ExpectedBasis;

  @ApiProperty({ example: 100, description: 'The commission rate then' })
  commissionBps: number;

  @ApiProperty({ example: '297.00' })
  commission: string;

  @ApiProperty({ example: '29403.00', description: 'With the commission off' })
  afterCommission: string;

  @ApiProperty()
  at: Date;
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

  @ApiPropertyOptional({
    type: ProductRefDto,
    nullable: true,
    description: 'The standard product; null on receipts from before products',
  })
  product: { code: string; name: string; nameBn: string } | null;

  @ApiProperty({ description: 'Still held under this receipt' })
  quantity: number;

  @ApiProperty({
    example: 75,
    description:
      'Kilograms one warehouse unit of it holds (set at the QC): it is sold, collected and settled in whole units of this',
  })
  unitKg: number;

  @ApiProperty()
  originalQuantity: number;

  @ApiProperty({ enum: ReceiptStatus })
  status: ReceiptStatus;

  @ApiProperty({
    enum: ReceiptPurpose,
    enumName: 'ReceiptPurpose',
    description:
      'What the holder chose the crop for; only For Sale crop can be sold or collected',
  })
  purpose: ReceiptPurpose;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Split off from this receipt by a sale',
  })
  parentId: string | null;

  @ApiProperty({ type: IntakeDto })
  intake: IntakeDto;

  @ApiProperty({
    type: [PlacementDto],
    description:
      'The lot units holding its crop now (a part sold moves its units to the new receipt)',
  })
  heldIn: PlacementDto[];

  @ApiProperty({ description: 'Kilograms held for open sell orders' })
  heldForOrders: number;

  @ApiProperty({
    description:
      "Kilograms sold, held until the buyer's payment is confirmed (or it lapses)",
  })
  awaitingPayment: number;

  @ApiProperty({
    description: 'Kilograms set aside for an open collection request',
  })
  releasing: number;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'The open collection request, if any',
  })
  openReleaseId: string | null;

  @ApiProperty({ example: '2027-04-12' })
  expiresOn: string;

  @ApiProperty({
    description: 'A re-check waits for an inspector to extend the term',
  })
  recheckPending: boolean;

  @ApiProperty({ description: 'Past the last valid day, by the ledger clock' })
  expired: boolean;

  @ApiPropertyOptional({ nullable: true, type: Date })
  issuedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  collectedAt: Date | null;

  @ApiPropertyOptional({
    type: ExpectedPayableDto,
    nullable: true,
    description:
      'For Sale crop: what the seller can expect, worked out when it was put up',
  })
  expected: ExpectedPayableDto | null;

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

  @ApiProperty({
    description:
      'The caller holds it, or acts for the lender holding it: may sell and collect it',
  })
  actsForHolder: boolean;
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

  @ApiPropertyOptional({
    type: ProductRefDto,
    nullable: true,
    description: 'The standard product (its quality and warehouse)',
  })
  product: { code: string; name: string; nameBn: string } | null;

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

export class ListLotsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Whole words of a holder’s name, a mobile number or NID, a receipt number, or words of a product’s name or its code',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ example: 'MAIZE-BOG' })
  @IsOptional()
  @Matches(CODE_PATTERN, { message: '$property must be a catalog code' })
  productCode?: string;
}

export class ChoosePurposeDto {
  @ApiProperty({
    enum: ReceiptPurpose,
    enumName: 'ReceiptPurpose',
    example: ReceiptPurpose.FOR_SALE,
  })
  @IsIn([
    ReceiptPurpose.FOR_SALE,
    ReceiptPurpose.NEW_LOAN,
    ReceiptPurpose.LOAN_SETTLEMENT,
  ])
  purpose: ReceiptPurpose;
}

export class ReasonDto {
  @ApiProperty({
    example: 'Moisture 16.2% on re-sampling, above the 14% limit',
    minLength: 3,
    maxLength: 500,
  })
  @Text()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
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
