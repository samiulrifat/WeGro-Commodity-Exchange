import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module';
import { Product } from '../products/entities/product.entity';
import { UsersModule } from '../users/users.module';
import { AlertWriter } from './alert-writer';
import { AlertsService } from './alerts.service';
import { SurveillanceAlert } from './entities/surveillance-alert.entity';
import { SurveillanceCursor } from './entities/surveillance-cursor.entity';
import { SurveillanceHit } from './entities/surveillance-hit.entity';
import { SurveillanceSettingsChange } from './entities/surveillance-settings-change.entity';
import { SurveillanceSettings } from './entities/surveillance-settings.entity';
import { HoldingWatch } from './holding-watch';
import { SurveillanceSettingsService } from './surveillance-settings.service';
import { SurveillanceController } from './surveillance.controller';
import {
  SurveillanceHoldingsJob,
  SurveillanceTradesJob,
} from './surveillance.jobs';
import { TradeWatch } from './trade-watch';

/**
 * Market surveillance: four rules watch trades and holdings and raise
 * alerts for auditors to review. Alerts only flag; they never block.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      SurveillanceSettings,
      SurveillanceSettingsChange,
      SurveillanceAlert,
      SurveillanceHit,
      SurveillanceCursor,
      Product,
    ]),
    NotificationsModule,
    UsersModule,
  ],
  controllers: [SurveillanceController],
  providers: [
    SurveillanceSettingsService,
    AlertsService,
    AlertWriter,
    TradeWatch,
    HoldingWatch,
    SurveillanceTradesJob,
    SurveillanceHoldingsJob,
  ],
})
export class SurveillanceModule {}
