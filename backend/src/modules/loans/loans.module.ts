import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Lender } from '../lenders/entities/lender.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { Product } from '../products/entities/product.entity';
import { UsersModule } from '../users/users.module';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { WarehouseSite } from '../warehouse/entities/warehouse-site.entity';
import { Loan } from './entities/loan.entity';
import { LoansController } from './loans.controller';
import { LoansService } from './loans.service';
import { LoansSync } from './loans.sync';

/** Sellers' loans against their receipts, from WeGro and partner banks. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Loan,
      Lender,
      WarehouseReceipt,
      WarehouseSite,
      Product,
    ]),
    NotificationsModule,
    UsersModule,
  ],
  controllers: [LoansController],
  providers: [LoansService, LoansSync],
})
export class LoansModule {}
