import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankAccountsModule } from '../bank-accounts/bank-accounts.module';
import { Lender } from '../lenders/entities/lender.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { ExchangeSetting } from '../payouts/entities/exchange-setting.entity';
import { Product } from '../products/entities/product.entity';
import { UsersModule } from '../users/users.module';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { ProductMarket } from '../orders/entities/product-market.entity';
import { LoanSettlement } from './entities/loan-settlement.entity';
import { Loan } from './entities/loan.entity';
import { SettlementCost } from './entities/settlement-cost.entity';
import { SettlementStepRow } from './entities/settlement-step.entity';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';
import { LoansSync } from './loans.sync';
import { SettlementPayoutsController } from './settlement-payouts.controller';
import { SettlementPayoutsService } from './settlement-payouts.service';
import { SettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';
import { SettlementsSync } from './settlements.sync';

/** Sellers' loans against their receipts, from WeGro and partner banks, and WeGro loans settled with crop. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Loan,
      LoanSettlement,
      SettlementStepRow,
      SettlementCost,
      ExchangeSetting,
      Lender,
      WarehouseReceipt,
      WarehouseSite,
      Product,
      ProductMarket,
    ]),
    BankAccountsModule,
    NotificationsModule,
    UsersModule,
  ],
  controllers: [
    LoansController,
    SettlementsController,
    SettlementPayoutsController,
  ],
  providers: [
    LoansService,
    LoansSync,
    SettlementsService,
    SettlementsSync,
    SettlementPayoutsService,
  ],
})
export class LoansModule {}
