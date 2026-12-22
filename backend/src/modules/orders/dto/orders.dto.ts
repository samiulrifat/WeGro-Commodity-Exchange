import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';
import { NamedCodeDto, PersonRefDto } from '../../../common/dto/refs.dto';
import { SEARCH_MAX_LENGTH } from '../../users/person-search';
import {
  OrderSide,
  OrderStatus,
  PriceRange,
  StopReason,
  TradeStatus,
} from '../orders.enums';
import { MIN_UNIT_KG } from '../../warehouse/entities/lot-unit.entity';

const TAKA = /^(0|[1-9]\d{0,13})(\.\d{1,2})?$/;
const PRODUCT_CODE = /^[A-Z0-9_-]{1,31}$/;
/** A tonne short of a million: more than any warehouse holds. */
const MAX_KG = 999_999_900;

// --- Requests ---

class OrderTermsDto {
  @ApiProperty({
    example: 1000,
    description: `Kilograms: a bid any whole number from ${MIN_UNIT_KG} (each fill is whole units of the seller's receipt, never more than asked); an ask whole units of its receipt`,
  })
  @Type(() => Number)
  @IsInt()
  @Min(MIN_UNIT_KG)
  @Max(MAX_KG)
  quantity: number;

  @ApiProperty({
    example: '30.50',
    description:
      "Taka per the product's price unit: a bid's most, an ask's least",
  })
  @Matches(TAKA, { message: 'price must be taka, e.g. "30" or "30.50"' })
  price: string;

  @ApiProperty({
    example: '2026-12-10',
    description:
      'The last day it stands (Dhaka time): today to 29 days ahead; an ask no later than its receipt’s term',
  })
  @IsDateString({ strict: true })
  endsOn: string;
}

export class PlaceBidDto extends OrderTermsDto {
  @ApiProperty({ example: 'MAIZE-BOG-A' })
  @Matches(PRODUCT_CODE)
  productCode: string;
}

export class PlaceAskDto extends OrderTermsDto {
  @ApiProperty({ description: 'The receipt whose kilograms are sold' })
  @Matches(/^0x[0-9a-f]{64}$/i)
  receiptId: string;

  @ApiProperty({
    example: 500,
    description:
      'The least kilograms to any one buyer, in whole units of the receipt, at most the quantity; when less is left, a buyer may take all of it',
  })
  @Type(() => Number)
  @IsInt()
  @Min(MIN_UNIT_KG)
  @Max(MAX_KG)
  minQuantity: number;
}

export class SetOpeningPriceDto {
  @ApiProperty({
    example: '30.00',
    description: "Taka per the product's price unit, on its tick",
  })
  @Matches(TAKA, { message: 'price must be taka, e.g. "30" or "30.50"' })
  price: string;
}

/** Open orders, or those that ended. */
export enum OrderListStatus {
  OPEN = 'open',
  CLOSED = 'closed',
}

export class ListOrdersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: OrderListStatus, enumName: 'OrderListStatus' })
  @IsOptional()
  @IsEnum(OrderListStatus)
  status?: OrderListStatus;

  @ApiPropertyOptional({ enum: OrderSide, enumName: 'OrderSide' })
  @IsOptional()
  @IsEnum(OrderSide)
  side?: OrderSide;

  @ApiPropertyOptional({
    description:
      "A product's code or whole words of its name; for the office, also a trader",
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class ListTradesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      "A product's code or whole words of its name, or an amount in taka; for the office, also a trader",
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;

  @ApiPropertyOptional({ enum: TradeStatus, enumName: 'TradeStatus' })
  @IsOptional()
  @IsEnum(TradeStatus)
  status?: TradeStatus;
}

export class ConfirmTradePaymentDto {
  @ApiProperty({
    example: 'BRAC-778812',
    description:
      "The bank's reference for the buyer's payment; kept encrypted, only its fingerprint goes on the ledger",
  })
  @IsString()
  @Matches(/\S/, { message: 'reference must not be blank' })
  @MaxLength(128)
  reference: string;
}

export class ListMarketsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: "A product's code or whole words of its name or variety",
  })
  @IsOptional()
  @IsString()
  @MaxLength(SEARCH_MAX_LENGTH)
  q?: string;
}

export class BookQueryDto {
  @ApiPropertyOptional({
    type: Number,
    default: 10,
    description: 'Prices shown on each side',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  levels = 10;
}

// --- Responses ---

export class OrderDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ enum: OrderSide, enumName: 'OrderSide' })
  side: OrderSide;

  @ApiProperty({
    enum: OrderStatus,
    enumName: 'OrderStatus',
    description: 'open, filled, cancelled, expired (its end passed) or stopped',
  })
  status: OrderStatus;

  @ApiPropertyOptional({
    enum: StopReason,
    enumName: 'StopReason',
    nullable: true,
    type: String,
  })
  stopReason: StopReason | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "An ask's receipt",
  })
  receiptId: string | null;

  @ApiProperty({ example: '30.50', description: 'Taka per the price unit' })
  price: string;

  @ApiProperty({
    example: 'KG',
    description: "What the price is per: the unit's catalog code",
  })
  priceUnit: string;

  @ApiProperty({ example: 'kg', description: "The price unit's symbol" })
  priceUnitSymbol: string;

  @ApiProperty({
    example: 'কেজি',
    description: "The price unit's Bengali symbol",
  })
  priceUnitSymbolBn: string;

  @ApiProperty({ example: 1, description: 'Kilograms in the price unit' })
  priceUnitSize: number;

  @ApiProperty({ example: 1000, description: 'Kilograms' })
  quantity: number;

  @ApiProperty({ example: 400, description: 'Kilograms traded' })
  filled: number;

  @ApiProperty({ example: 600, description: 'Kilograms still to trade' })
  remaining: number;

  @ApiProperty({
    example: 500,
    description: "An ask's least to one buyer; 0 for a bid",
  })
  minQuantity: number;

  @ApiProperty({ example: '2026-12-10', description: 'Its last day' })
  endsOn: string;

  @ApiProperty({ description: 'When it ends' })
  expiresAt: Date;

  @ApiPropertyOptional({ nullable: true, type: Date })
  placedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: Date })
  closedAt: Date | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  txHash: string | null;

  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'Whose it is: shown to the office only',
  })
  owner?: PersonRefDto | null;
}

/** One side of a trade: which, its order and receipt. */
/** What the buyer's proofs add up to, against the trade's total. */
export class TradePaymentDto {
  @ApiProperty({ example: '10000.00', description: 'Accepted by Accounts' })
  paid: string;

  @ApiProperty({ example: '5000.00', description: 'Sent, still under review' })
  underReview: string;

  @ApiProperty({ example: '2700.00', description: 'Still to send' })
  remaining: string;
}

export class TradeSideDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string;

  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The receipt: the seller's the kg came from, or the buyer's new one (none until paid)",
  })
  receiptId: string | null;

  @ApiPropertyOptional({
    type: PersonRefDto,
    description: 'Shown to the office only',
  })
  person?: PersonRefDto;
}

export class TradeDto {
  @ApiProperty({ example: 17, description: "The ledger's trade number" })
  id: number;

  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ example: 1000, description: 'Kilograms' })
  quantity: number;

  @ApiProperty({ example: '30.50', description: 'Taka per the price unit' })
  price: string;

  @ApiProperty({ example: 'KG', description: "The price unit's catalog code" })
  priceUnit: string;

  @ApiProperty({ example: 'kg', description: "The price unit's symbol" })
  priceUnitSymbol: string;

  @ApiProperty({
    example: 'কেজি',
    description: "The price unit's Bengali symbol",
  })
  priceUnitSymbolBn: string;

  @ApiProperty({ example: 1 })
  priceUnitSize: number;

  @ApiProperty({
    example: '30500.00',
    description: 'Taka: the kg at the price',
  })
  total: string;

  @ApiProperty()
  tradedAt: Date;

  @ApiProperty({ enum: TradeStatus, enumName: 'TradeStatus' })
  status: TradeStatus;

  @ApiProperty({
    description:
      'The buyer pays WeGro before this; past it, unpaid, the crop goes back to the seller',
  })
  dueAt: Date;

  @ApiProperty({
    nullable: true,
    type: Date,
    description: 'When Accounts confirmed the payment',
  })
  paidAt: Date | null;

  @ApiProperty({
    nullable: true,
    type: Date,
    description: 'When it went back to the seller, unpaid',
  })
  expiredAt: Date | null;

  @ApiProperty({
    description: 'The payment clock stands still while a proof is under review',
  })
  onHold: boolean;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Seconds left to pay, kept while the clock stands still',
  })
  pausedRemainingSeconds: number | null;

  @ApiPropertyOptional({
    type: () => TradePaymentDto,
    description: 'For the buyer and the office only',
  })
  payment?: TradePaymentDto;

  @ApiProperty()
  txHash: string;

  @ApiPropertyOptional({
    enum: ['bought', 'sold'],
    description:
      "A trader's side of it. The other side is the exchange: never who",
  })
  mySide?: 'bought' | 'sold';

  @ApiPropertyOptional({
    type: TradeSideDto,
    description: 'A trader sees their own side only',
  })
  buy?: TradeSideDto;

  @ApiPropertyOptional({ type: TradeSideDto })
  sell?: TradeSideDto;
}

export class BookLevelDto {
  @ApiProperty({ example: '30.50', description: 'Taka per the price unit' })
  price: string;

  @ApiProperty({ example: 2400, description: 'Kilograms waiting at it' })
  quantity: number;

  @ApiProperty({ example: 3, description: 'Orders waiting at it' })
  orders: number;
}

/** A product's trading today (Dhaka time), from trades on the ledger. */
export class DayPricesDto {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '-0.50',
    description:
      'The last price less the previous close (referencePrice), signed; none until a price is set',
  })
  change: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '-1.61',
    description: 'The change as a percentage of the previous close, signed',
  })
  changePercent: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "Today's highest trade price; none before today's first trade",
  })
  high: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "Today's lowest trade price",
  })
  low: string | null;

  @ApiProperty({ example: 2400, description: 'Kilograms traded today' })
  volume: number;

  @ApiProperty({ example: 3, description: 'Trades today' })
  trades: number;
}

export class OrderBookDto {
  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ example: 'KG', description: "The price unit's catalog code" })
  priceUnit: string;

  @ApiProperty({ example: 'kg', description: "The price unit's symbol" })
  priceUnitSymbol: string;

  @ApiProperty({
    example: 'কেজি',
    description: "The price unit's Bengali symbol",
  })
  priceUnitSymbolBn: string;

  @ApiProperty({ example: 1 })
  priceUnitSize: number;

  @ApiProperty({ example: '0.10', description: 'The smallest price step' })
  tick: string;

  @ApiProperty({ description: 'Whether it takes orders' })
  active: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      "Today's limit is measured from it: the last price before today, or the opening price; none until an admin sets one",
  })
  referencePrice: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "Today's lowest price",
  })
  low: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "Today's highest price",
  })
  high: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  lastPrice: string | null;

  @ApiProperty({
    description:
      'Whether it has traded; until then an admin may change the opening price',
  })
  traded: boolean;

  @ApiProperty({
    type: DayPricesDto,
    description: 'Today so far; referencePrice is the previous close',
  })
  day: DayPricesDto;

  @ApiProperty({ type: [BookLevelDto], description: 'Best (highest) first' })
  bids: BookLevelDto[];

  @ApiProperty({ type: [BookLevelDto], description: 'Best (lowest) first' })
  asks: BookLevelDto[];
}

/** One product's market in a list: its prices, and the best on each side. */
export class MarketDto {
  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ example: 'KG', description: "The price unit's catalog code" })
  priceUnit: string;

  @ApiProperty({ example: 'kg', description: "The price unit's symbol" })
  priceUnitSymbol: string;

  @ApiProperty({
    example: 'কেজি',
    description: "The price unit's Bengali symbol",
  })
  priceUnitSymbolBn: string;

  @ApiProperty({ example: 1 })
  priceUnitSize: number;

  @ApiProperty({ description: 'Whether it takes orders' })
  active: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: "What today's limit is measured from; none until set",
  })
  referencePrice: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  lastPrice: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The highest bid waiting',
  })
  bestBid: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'The lowest ask waiting',
  })
  bestAsk: string | null;

  @ApiProperty()
  traded: boolean;

  @ApiProperty({
    type: DayPricesDto,
    description: 'Today so far; referencePrice is the previous close',
  })
  day: DayPricesDto;
}

export class PriceHistoryQueryDto {
  @ApiPropertyOptional({
    enum: PriceRange,
    default: PriceRange.THREE_MONTHS,
    description: 'How far back: 30 days, 90 days, 365 days, or every day',
  })
  @IsOptional()
  @IsEnum(PriceRange)
  range: PriceRange = PriceRange.THREE_MONTHS;
}

/** One day's trading in a product (Dhaka time). */
export class DailyPriceDto {
  @ApiProperty({ example: '2026-12-01', description: 'The day, Dhaka time' })
  day: string;

  @ApiProperty({ example: '30.00', description: "The day's first trade price" })
  open: string;

  @ApiProperty({ example: '31.20' })
  high: string;

  @ApiProperty({ example: '29.80' })
  low: string;

  @ApiProperty({ example: '31.00', description: "The day's last trade price" })
  close: string;

  @ApiProperty({ example: 2400, description: 'Kilograms traded' })
  volume: number;

  @ApiProperty({ example: 3 })
  trades: number;
}

export class PriceHistoryDto {
  @ApiProperty({ type: NamedCodeDto })
  product: NamedCodeDto;

  @ApiProperty({ example: 'KG', description: "The price unit's catalog code" })
  priceUnit: string;

  @ApiProperty({ example: 'kg', description: "The price unit's symbol" })
  priceUnitSymbol: string;

  @ApiProperty({
    example: 'কেজি',
    description: "The price unit's Bengali symbol",
  })
  priceUnitSymbolBn: string;

  @ApiProperty({ example: 1 })
  priceUnitSize: number;

  @ApiProperty({ enum: PriceRange })
  range: PriceRange;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    example: '2026-09-09',
    description: 'The first day covered; none for every day',
  })
  from: string | null;

  @ApiProperty({
    type: [DailyPriceDto],
    description: 'Days with a trade, oldest first; days without are left out',
  })
  days: DailyPriceDto[];
}
