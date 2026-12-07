import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Paginated } from '../../common/dto/pagination.dto';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, PublicPrices, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import {
  BidCostDto,
  BidCostQueryDto,
  BookQueryDto,
  FeeScheduleDto,
  ListMarketsQueryDto,
  ListOrdersQueryDto,
  ListTradesQueryDto,
  MarketDto,
  OrderBookDto,
  OrderDto,
  PlaceAskDto,
  PlaceBidDto,
  PriceHistoryDto,
  PriceHistoryQueryDto,
  SetFeeSlabsDto,
  SetOpeningPriceDto,
  TradeDto,
} from './dto/orders.dto';
import { MarketService } from './market.service';
import { OrdersService } from './orders.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const tradeNumber = new ParseIntPipe({
  errorHttpStatusCode: HttpStatus.NOT_FOUND,
});
const TRADERS = [Role.BUYER, Role.SELLER];
const OFFICE = [Role.SUPER_ADMIN, Role.ADMIN, Role.ACCOUNTS, Role.AUDITOR];

/**
 * The order book (OrderBook): each product's bids and asks, traders'
 * orders, and the trades they make. A trader's counterparty is always the
 * exchange: no answer here names the other side to a trader.
 */
@ApiTags('Orders')
@ApiBearerAuth()
@Controller()
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly market: MarketService,
  ) {}

  // --- The market ---

  @Get('markets')
  @PublicPrices()
  @ApiPaged()
  @ApiOkResponse({
    type: [MarketDto],
    description:
      'The products on the ledger, in catalog order, with their prices and the best bid and ask; open to all',
  })
  markets(@Query() q: ListMarketsQueryDto): Promise<Paginated<MarketDto>> {
    return this.market.list(q);
  }

  @Get('products/:code/book')
  @PublicPrices()
  @ApiOkResponse({
    type: OrderBookDto,
    description:
      "The best prices on each side with the kilograms waiting at each (never who), and today's price limit; open to all",
  })
  book(
    @Param('code') code: string,
    @Query() query: BookQueryDto,
  ): Promise<OrderBookDto> {
    return this.market.book(code, query.levels);
  }

  @Get('products/:code/history')
  @PublicPrices()
  @ApiOkResponse({
    type: PriceHistoryDto,
    description:
      "The product's trading by day (Dhaka time): open, high, low, close and kilograms, from trades on the ledger; open to all",
  })
  history(
    @Param('code') code: string,
    @Query() query: PriceHistoryQueryDto,
  ): Promise<PriceHistoryDto> {
    return this.market.history(code, query.range);
  }

  @Put('products/:code/opening-price')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: OrderBookDto,
    description:
      'Until the product first trades, its daily limit is measured from this; no order is taken before one is set',
  })
  setOpeningPrice(
    @CurrentUser() actor: AuthUser,
    @Param('code') code: string,
    @Body() dto: SetOpeningPriceDto,
  ): Promise<OrderBookDto> {
    return this.market.setOpeningPrice(actor, code, dto.price);
  }

  @Get('trading-fees')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({
    type: FeeScheduleDto,
    description: 'The fee each side of a trade pays, by the trade total',
  })
  fees(): Promise<FeeScheduleDto> {
    return this.market.feeSchedule();
  }

  @Put('trading-fees')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({
    type: FeeScheduleDto,
    description: 'For trades from now on; orders waiting pay them too',
  })
  setFees(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SetFeeSlabsDto,
  ): Promise<FeeScheduleDto> {
    return this.market.setFeeSchedule(actor, dto);
  }

  @Get('orders/bid-cost')
  @Roles(...TRADERS)
  @ApiOkResponse({
    type: BidCostDto,
    description: "What a bid would hold: its total and the buyer's fee",
  })
  bidCost(@Query() q: BidCostQueryDto): Promise<BidCostDto> {
    return this.market.bidCost(q.productCode, q.quantity, q.price);
  }

  // --- Orders ---

  @Post('orders/bids')
  @Roles(...TRADERS)
  @ApiCreatedResponse({
    type: OrderDto,
    description:
      'On the ledger, its money and fee held; it trades at once with any asks it meets, and the rest waits',
  })
  placeBid(
    @CurrentUser() actor: AuthUser,
    @Body() dto: PlaceBidDto,
  ): Promise<OrderDto> {
    return this.orders.placeBid(actor, dto);
  }

  @Post('orders/asks')
  @Roles(...TRADERS)
  @ApiCreatedResponse({
    type: OrderDto,
    description:
      'On the ledger, its kilograms held on the receipt; it trades at once with any bids it meets, and the rest waits',
  })
  placeAsk(
    @CurrentUser() actor: AuthUser,
    @Body() dto: PlaceAskDto,
  ): Promise<OrderDto> {
    return this.orders.placeAsk(actor, dto);
  }

  @Get('orders')
  @ApiPaged()
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({
    type: [OrderDto],
    description: 'A trader’s own orders, newest first; the office sees all',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() q: ListOrdersQueryDto,
  ): Promise<Paginated<OrderDto>> {
    return this.orders.list(actor, q);
  }

  @Get('orders/:id')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({ type: OrderDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<OrderDto> {
    return this.orders.one(actor, id);
  }

  @Get('orders/:id/trades')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({ type: [TradeDto], description: 'Oldest first' })
  orderTrades(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<TradeDto[]> {
    return this.orders.tradesOf(actor, id);
  }

  @Post('orders/:id/cancel')
  @Roles(...TRADERS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: OrderDto,
    description: 'What was left is released',
  })
  cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<OrderDto> {
    return this.orders.cancel(actor, id);
  }

  // --- Trades ---

  @Get('trades')
  @ApiPaged()
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({
    type: [TradeDto],
    description:
      'A trader’s own trades, newest first, each their side only; the office sees all, with both sides',
  })
  trades(
    @CurrentUser() actor: AuthUser,
    @Query() q: ListTradesQueryDto,
  ): Promise<Paginated<TradeDto>> {
    return this.orders.listTrades(actor, q);
  }

  @Get('trades/:id')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({ type: TradeDto })
  trade(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
  ): Promise<TradeDto> {
    return this.orders.trade(actor, id);
  }
}
