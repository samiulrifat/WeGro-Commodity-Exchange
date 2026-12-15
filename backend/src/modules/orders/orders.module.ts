import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankListModule } from '../bank-list/bank-list.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentAccount } from '../payment-accounts/entities/payment-account.entity';
import { PaymentProofsModule } from '../payment-proofs/payment-proofs.module';
import { Product } from '../products/entities/product.entity';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { Order } from './entities/order.entity';
import { ProductMarket } from './entities/product-market.entity';
import { Trade } from './entities/trade.entity';
import { TradeProof } from './entities/trade-proof.entity';
import { TradeProofFile } from './entities/trade-proof-file.entity';
import { MarketService } from './market.service';
import { OrderBookSync } from './order-book.sync';
import { OrderExpiryJob } from './order-expiry.job';
import { OrderMatchingJob } from './order-matching.job';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { TradeExpiryJob } from './trade-expiry.job';
import { TradePaymentsService } from './trade-payments.service';
import { TradeProofsController } from './trade-proofs.controller';
import { TradeProofsService } from './trade-proofs.service';

/** The order book (OrderBook): orders, trades, their payments and each product's market. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Order,
      Trade,
      ProductMarket,
      Product,
      User,
      WarehouseReceipt,
      TradeProof,
      TradeProofFile,
      PaymentAccount,
    ]),
    UsersModule,
    CatalogModule,
    BankListModule,
    NotificationsModule,
    PaymentProofsModule,
  ],
  controllers: [OrdersController, TradeProofsController],
  providers: [
    OrdersService,
    MarketService,
    OrderBookSync,
    OrderExpiryJob,
    OrderMatchingJob,
    TradePaymentsService,
    TradeExpiryJob,
    TradeProofsService,
  ],
  exports: [OrdersService, TradePaymentsService],
})
export class OrdersModule {}
