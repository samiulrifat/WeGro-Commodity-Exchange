import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Paginated } from '../../common/dto/pagination.dto';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { AddTradeCostDto, PaySellerDto } from '../payouts/dto/payouts.dto';
import { Role } from '../users/roles';
import {
  ListSettlementPayoutsQueryDto,
  SettlementPayoutDto,
} from './dto/settlements.dto';
import { SettlementPayoutsService } from './settlement-payouts.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Those who pay sellers or check the books. */
const PAYOUT_STAFF = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
] as const;
/** Those who pay sellers. */
const PAYERS = [Role.SUPER_ADMIN, Role.ACCOUNTS] as const;

/**
 * What a confirmed Loan Settlement leaves the seller (the crop taken's
 * worth, less WeGro's commission, the loan and any Other Costs) and
 * Accounts paying it. Kept apart from trades' payouts.
 */
@ApiTags('Settlement Payouts')
@ApiBearerAuth()
@Controller('settlement-payouts')
export class SettlementPayoutsController {
  constructor(private readonly payouts: SettlementPayoutsService) {}

  @Get()
  @ApiPaged()
  @Roles(...PAYOUT_STAFF)
  @ApiOkResponse({
    type: [SettlementPayoutDto],
    description: 'To pay, longest waiting first; or paid, latest first',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListSettlementPayoutsQueryDto,
  ): Promise<Paginated<SettlementPayoutDto>> {
    return this.payouts.list(actor, query);
  }

  @Get(':id')
  @Roles(Role.SELLER, ...PAYOUT_STAFF)
  @ApiOkResponse({ type: SettlementPayoutDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SettlementPayoutDto> {
    return this.payouts.one(actor, id);
  }

  @Post(':id/costs')
  @Roles(...PAYERS)
  @ApiCreatedResponse({
    type: SettlementPayoutDto,
    description: 'The payout with the cost taken off',
  })
  addCost(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: AddTradeCostDto,
  ): Promise<SettlementPayoutDto> {
    return this.payouts.addCost(actor, id, dto);
  }

  @Delete(':id/costs/:costId')
  @Roles(...PAYERS)
  @ApiOkResponse({ type: SettlementPayoutDto })
  removeCost(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Param('costId', uuid) costId: string,
  ): Promise<SettlementPayoutDto> {
    return this.payouts.removeCost(actor, id, costId);
  }

  @Post(':id/pay')
  @Roles(...PAYERS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SettlementPayoutDto,
    description:
      'Accounts paid the seller’s Final Payable into their verified bank account',
  })
  pay(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: PaySellerDto,
  ): Promise<SettlementPayoutDto> {
    return this.payouts.pay(actor, id, dto.paymentReference);
  }
}
