import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankListModule } from '../bank-list/bank-list.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentAccount } from '../payment-accounts/entities/payment-account.entity';
import { PaymentProofsModule } from '../payment-proofs/payment-proofs.module';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
import { CashController } from './cash.controller';
import { CashLedgerSync } from './cash-ledger.sync';
import { CashService } from './cash.service';
import { CashBalance } from './entities/cash-balance.entity';
import { CashMove } from './entities/cash-move.entity';
import { PayIn } from './entities/pay-in.entity';
import { PayInFile } from './entities/pay-in-file.entity';
import { Withdrawal } from './entities/withdrawal.entity';
import { Reconciliation } from './entities/reconciliation.entity';
import { ReconciliationLine } from './entities/reconciliation-line.entity';
import { ReconciliationService } from './reconciliation.service';
import { StatementService } from './statement.service';
import { WithdrawalsService } from './withdrawals.service';
import { BankAccountsModule } from '../bank-accounts/bank-accounts.module';

/** Traders' money held by the exchange (CashLedger): balances, pay-ins and withdrawals. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      PayIn,
      PayInFile,
      CashBalance,
      CashMove,
      Withdrawal,
      Reconciliation,
      ReconciliationLine,
      PaymentAccount,
      User,
    ]),
    BankListModule,
    BankAccountsModule,
    NotificationsModule,
    PaymentProofsModule,
    UsersModule,
  ],
  controllers: [CashController],
  providers: [
    CashService,
    WithdrawalsService,
    ReconciliationService,
    StatementService,
    CashLedgerSync,
  ],
  exports: [CashService],
})
export class CashModule {}
