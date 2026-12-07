import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { PersonalDetails } from '../users/entities/personal-details.entity';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
import { WarehouseOperator } from '../warehouse/entities/warehouse-operator.entity';
import { WarehouseReceipt } from '../warehouse/entities/warehouse-receipt.entity';
import { Release } from './entities/release.entity';
import { ReleaseLedgerSync } from './release-ledger.sync';
import { ReleasesController } from './releases.controller';
import { ReleasesService } from './releases.service';

/** Collecting crop: holders' requests, the hand-over at the gate, disputes. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Release,
      WarehouseReceipt,
      WarehouseOperator,
      User,
      PersonalDetails,
    ]),
    AuthModule,
    UsersModule,
  ],
  controllers: [ReleasesController],
  providers: [ReleasesService, ReleaseLedgerSync],
})
export class ReleasesModule {}
