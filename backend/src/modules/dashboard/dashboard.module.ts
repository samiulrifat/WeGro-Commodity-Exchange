import { Module } from '@nestjs/common';
import { CashModule } from '../cash/cash.module';
import { OrdersModule } from '../orders/orders.module';
import { UsersModule } from '../users/users.module';
import { WarehouseModule } from '../warehouse/warehouse.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { MyDashboardService } from './my-dashboard.service';

/** The dashboards: read-only, from the database and the modules' services. */
@Module({
  imports: [UsersModule, CashModule, OrdersModule, WarehouseModule],
  controllers: [DashboardController],
  providers: [DashboardService, MyDashboardService],
})
export class DashboardModule {}
