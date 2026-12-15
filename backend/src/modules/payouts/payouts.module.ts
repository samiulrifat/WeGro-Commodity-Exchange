import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankAccountsModule } from '../bank-accounts/bank-accounts.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { Trade } from '../orders/entities/trade.entity';
import { Product } from '../products/entities/product.entity';
import { UsersModule } from '../users/users.module';
import { ExchangeSetting } from './entities/exchange-setting.entity';
import { TradeCost } from './entities/trade-cost.entity';
import { PayoutsController } from './payouts.controller';
import { PayoutsService } from './payouts.service';

/** Sellers' payouts for paid trades, and WeGro's commission rate. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Trade, TradeCost, Product, ExchangeSetting]),
    BankAccountsModule,
    NotificationsModule,
    UsersModule,
  ],
  controllers: [PayoutsController],
  providers: [PayoutsService],
})
export class PayoutsModule {}
