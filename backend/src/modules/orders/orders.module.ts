import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Product } from '../products/entities/product.entity';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { Order } from './entities/order.entity';
import { ProductMarket } from './entities/product-market.entity';
import { Trade } from './entities/trade.entity';
import { MarketService } from './market.service';
import { OrderBookSync } from './order-book.sync';
import { OrderExpiryJob } from './order-expiry.job';
import { OrderMatchingJob } from './order-matching.job';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { TradeExpiryJob } from './trade-expiry.job';
import { TradePaymentsService } from './trade-payments.service';

/** The order book (OrderBook): orders, trades and each product's market. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      Trade,
      ProductMarket,
      Product,
      User,
      WarehouseReceipt,
    ]),
    UsersModule,
    CatalogModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    MarketService,
    OrderBookSync,
    OrderExpiryJob,
    OrderMatchingJob,
    TradePaymentsService,
    TradeExpiryJob,
  ],
  exports: [OrdersService, TradePaymentsService],
})
export class OrdersModule {}
