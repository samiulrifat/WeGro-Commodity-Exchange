import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { NamedCodeDto, PersonRefDto } from '../../../common/dto/refs.dto';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import {
  AlertOutcome,
  AlertRule,
  AlertStatus,
  HoldingMeasure,
  PriceBasis,
} from '../surveillance.enums';

/** A percentage from 0.01 to 100, with at most two places: "5", "2.5", "0.25". */
const PERCENT = /^(100(\.0{1,2})?|[1-9]\d?(\.\d{1,2})?|0\.(0[1-9]|[1-9]\d?))$/;
const PERCENT_MESSAGE =
  '$property must be a percentage from 0.01 to 100 as text, e.g. "5"';

// --- Requests ---

/** Every threshold at once, each rule on or off. */
export class SurveillanceSettingsBody {
  @ApiProperty({ description: 'Watch for trades far from the recent price' })
  @IsBoolean()
  priceFarEnabled: boolean;

  @ApiProperty({
    example: '5',
    description: 'How far from the average, in % (0.01 to 100)',
  })
  @Matches(PERCENT, { message: PERCENT_MESSAGE })
  priceFarPercent: string;

  @ApiProperty({
    example: 24,
    description: 'Hours of trades the average is taken over (1 to 720)',
  })
  @IsInt()
  @Min(1)
  @Max(720)
  priceFarHours: number;

  @ApiProperty({
    description: 'Watch for two accounts that keep trading together',
  })
  @IsBoolean()
  pairEnabled: boolean;

  @ApiProperty({
    example: 5,
    description: 'Trades between the same two accounts (2 to 1000)',
  })
  @IsInt()
  @Min(2)
  @Max(1000)
  pairTrades: number;

  @ApiProperty({ example: 7, description: 'Within days (1 to 365)' })
  @IsInt()
  @Min(1)
  @Max(365)
  pairDays: number;

  @ApiProperty({ description: 'Watch for sudden price moves' })
  @IsBoolean()
  moveEnabled: boolean;

  @ApiProperty({
    example: '5',
    description: 'A move of more than, in % (0.01 to 100)',
  })
  @Matches(PERCENT, { message: PERCENT_MESSAGE })
  movePercent: string;

  @ApiProperty({ example: 60, description: 'Within minutes (1 to 1440)' })
  @IsInt()
  @Min(1)
  @Max(1440)
  moveMinutes: number;

  @ApiProperty({
    description: 'Watch for one account holding most of a product',
  })
  @IsBoolean()
  holdingEnabled: boolean;

  @ApiProperty({
    example: '50',
    description:
      'Share of a product’s kg in receipts, bids or asks, in % (0.01 to 100)',
  })
  @Matches(PERCENT, { message: PERCENT_MESSAGE })
  holdingPercent: string;

  @ApiProperty({
    example: 5000,
    description:
      'Only once the product has this many kg there (0 to 100,000,000)',
  })
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  holdingMinKg: number;
}

export class ListAlertsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AlertStatus, enumName: 'AlertStatus' })
  @IsOptional()
  @IsEnum(AlertStatus)
  status?: AlertStatus;

  @ApiPropertyOptional({ enum: AlertRule, enumName: 'AlertRule' })
  @IsOptional()
  @IsEnum(AlertRule)
  rule?: AlertRule;

  @ApiPropertyOptional({
    description:
      'A product (code or name), a person (a word of the name, phone or NID) or a trade number',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class ListSettingsChangesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Who made the change: a word of the name, phone or NID',
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class CloseAlertDto {
  @ApiProperty({ enum: AlertOutcome, enumName: 'AlertOutcome' })
  @IsEnum(AlertOutcome)
  outcome: AlertOutcome;

  @ApiProperty({
    example: 'Two branches of the same mill; trades at market prices.',
    description: 'What was looked at and found',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  note: string;
}

// --- Responses ---

export class SurveillanceSettingsDto extends SurveillanceSettingsBody {
  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  updatedBy: PersonRefDto | null;

  @ApiProperty()
  updatedAt: Date;
}

class SettingsValuesDto extends SurveillanceSettingsBody {}

export class SettingsChangeDto {
  @ApiProperty({ example: 3 })
  id: number;

  @ApiProperty({ type: PersonRefDto })
  changedBy: PersonRefDto;

  @ApiProperty()
  changedAt: Date;

  @ApiProperty({ type: SettingsValuesDto })
  before: SettingsValuesDto;

  @ApiProperty({ type: SettingsValuesDto })
  after: SettingsValuesDto;
}

/** The figures an alert was raised on; which are given depends on the rule. */
export class AlertFiguresDto {
  @ApiPropertyOptional({ example: '33.00', description: 'The trade’s price' })
  price?: string;

  @ApiPropertyOptional({
    example: '30.00',
    description:
      'Compared with: the average, last or opening price, or where the move started',
  })
  reference?: string;

  @ApiPropertyOptional({ enum: PriceBasis, enumName: 'PriceBasis' })
  basis?: PriceBasis;

  @ApiPropertyOptional({ enum: ['up', 'down'] })
  direction?: 'up' | 'down';

  @ApiPropertyOptional({
    example: '10.00',
    description: 'How far it went, or the share held, in %',
  })
  percent?: string;

  @ApiPropertyOptional({ example: '5.00', description: 'The threshold, in %' })
  limit?: string;

  @ApiPropertyOptional({ example: 24 })
  hours?: number;

  @ApiPropertyOptional({ example: 60 })
  minutes?: number;

  @ApiPropertyOptional({ example: 7 })
  days?: number;

  @ApiPropertyOptional({
    example: 6,
    description: 'Trades between the two in the window',
  })
  trades?: number;

  @ApiPropertyOptional({ example: 5, description: 'The pair threshold' })
  limitTrades?: number;

  @ApiPropertyOptional({ example: 1000, description: 'Kg traded' })
  quantity?: number;

  @ApiPropertyOptional({ example: 6000, description: 'Kg the account holds' })
  held?: number;

  @ApiPropertyOptional({
    example: 10000,
    description: 'All the product’s kg there',
  })
  total?: number;

  @ApiPropertyOptional({ enum: HoldingMeasure, enumName: 'HoldingMeasure' })
  measure?: HoldingMeasure;
}

export class AlertTradeDto {
  @ApiProperty({ example: 42 })
  tradeId: number;

  @ApiProperty()
  tradedAt: Date;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ type: PersonRefDto })
  buyer: PersonRefDto;

  @ApiProperty({ type: PersonRefDto })
  seller: PersonRefDto;

  @ApiProperty({ type: AlertFiguresDto })
  figures: AlertFiguresDto;
}

export class AlertDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: AlertRule, enumName: 'AlertRule' })
  rule: AlertRule;

  @ApiProperty({ enum: AlertStatus, enumName: 'AlertStatus' })
  status: AlertStatus;

  @ApiPropertyOptional({ type: NamedCodeDto, nullable: true })
  product: NamedCodeDto | null;

  @ApiProperty({
    type: [PersonRefDto],
    description: 'The account it is about, or the two of the pair',
  })
  accounts: PersonRefDto[];

  @ApiProperty({ type: AlertFiguresDto, description: 'The latest figures' })
  figures: AlertFiguresDto;

  @ApiProperty({ example: 1, description: 'Trades that set it off' })
  hits: number;

  @ApiProperty()
  raisedAt: Date;

  @ApiProperty()
  lastSeenAt: Date;

  @ApiPropertyOptional({
    nullable: true,
    type: Date,
    description: 'Holding: when the account no longer held that much',
  })
  endedAt: Date | null;

  @ApiPropertyOptional({
    enum: AlertOutcome,
    enumName: 'AlertOutcome',
    nullable: true,
  })
  outcome: AlertOutcome | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  note: string | null;

  @ApiPropertyOptional({ type: PersonRefDto, nullable: true })
  closedBy: PersonRefDto | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  closedAt: Date | null;
}

export class AlertDetailDto extends AlertDto {
  @ApiProperty({
    type: [AlertTradeDto],
    description: 'The trades that set it off, newest first (at most 100)',
  })
  trades: AlertTradeDto[];
}
