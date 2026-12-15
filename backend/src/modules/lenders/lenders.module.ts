import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ListedBank } from '../bank-list/entities/listed-bank.entity';
import { User } from '../users/entities/user.entity';
import { UsersModule } from '../users/users.module';
import { Lender } from './entities/lender.entity';
import { LendersController } from './lenders.controller';
import { LendersService } from './lenders.service';
import { LendersSync } from './lenders.sync';

/** WeGro and the partner banks that lend against receipts, and their staff. */
@Module({
  imports: [TypeOrmModule.forFeature([Lender, ListedBank, User]), UsersModule],
  controllers: [LendersController],
  providers: [LendersService, LendersSync],
  exports: [LendersService],
})
export class LendersModule {}
