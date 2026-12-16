import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import {
  type EnvironmentVariables,
  validateEnv,
} from './config/env.validation';
import { BlockchainModule } from './blockchain/blockchain.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { DataModule } from './data/data.module';
import { DatabaseModule } from './database/database.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BankAccountsModule } from './modules/bank-accounts/bank-accounts.module';
import { BankListModule } from './modules/bank-list/bank-list.module';
import { PaymentAccountsModule } from './modules/payment-accounts/payment-accounts.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { throttlers } from './common/throttle/throttlers';
import { JwtAuthGuard, RolesGuard } from './modules/auth/guards';
import { HealthModule } from './modules/health/health.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ParticipantsModule } from './modules/participants/participants.module';
import { UsersModule } from './modules/users/users.module';
import { WarehouseModule } from './modules/warehouse/warehouse.module';
import { ProductsModule } from './modules/products/products.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { LendersModule } from './modules/lenders/lenders.module';
import { LoansModule } from './modules/loans/loans.module';
import { ReleasesModule } from './modules/releases/releases.module';
import { SurveillanceModule } from './modules/surveillance/surveillance.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvironmentVariables, true>) => ({
        throttlers: throttlers(config),
      }),
    }),
    DatabaseModule,
    BlockchainModule,
    CryptoModule,
    UsersModule,
    AuthModule,
    ParticipantsModule,
    CatalogModule,
    WarehouseModule,
    ProductsModule,
    OrdersModule,
    PayoutsModule,
    LendersModule,
    LoansModule,
    ReleasesModule,
    SurveillanceModule,
    BankListModule,
    PaymentAccountsModule,
    BankAccountsModule,
    AuditModule,
    DashboardModule,
    NotificationsModule,
    JobsModule,
    DataModule,
    HealthModule,
  ],
  // In this order: rate limit, then authenticate, then check the role.
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
