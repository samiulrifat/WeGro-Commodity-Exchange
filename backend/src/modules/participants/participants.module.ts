import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { BankListModule } from '../bank-list/bank-list.module';
import { Lender } from '../lenders/entities/lender.entity';
import { LendersModule } from '../lenders/lenders.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { DemoAccountsService } from './demo-accounts.service';
import { DetailChangesController } from './detail-changes.controller';
import { DetailChangesService } from './detail-changes.service';
import { DetailChangeRequest } from './entities/detail-change-request.entity';
import { ParticipantLedgerSync } from './participant-ledger.sync';
import { ParticipantsController } from './participants.controller';
import { ParticipantsService } from './participants.service';
import { SignUpController } from './sign-up.controller';
import { SignUpRetryJob } from './sign-up-retry.job';

/** Practice ID check, registration and everything AccessRegistry records about people. */
@Module({
  imports: [
    UsersModule,
    AuthModule,
    NotificationsModule,
    LendersModule,
    BankListModule,
    TypeOrmModule.forFeature([DetailChangeRequest, Lender]),
  ],
  controllers: [
    ParticipantsController,
    DetailChangesController,
    SignUpController,
  ],
  providers: [
    ParticipantsService,
    ParticipantLedgerSync,
    DemoAccountsService,
    DetailChangesService,
    SignUpRetryJob,
  ],
  exports: [ParticipantsService],
})
export class ParticipantsModule {}
