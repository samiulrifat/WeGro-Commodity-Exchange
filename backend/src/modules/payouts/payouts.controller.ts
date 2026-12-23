import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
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
import { Role } from '../users/roles';
import {
  AddTradeCostDto,
  CommissionDto,
  ListPayoutsQueryDto,
  PaySellerDto,
  PayoutDto,
  SetCommissionDto,
} from './dto/payouts.dto';
import { PayoutsService } from './payouts.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const tradeNumber = new ParseIntPipe({
  errorHttpStatusCode: HttpStatus.NOT_FOUND,
});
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
 * What each paid trade's seller is owed (its price, less WeGro's commission
 * and any Other Costs) and Accounts paying it. Buyers never see it.
 */
@ApiTags('Payouts')
@ApiBearerAuth()
@Controller()
export class PayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('payouts/commission')
  @Roles(Role.SELLER, ...PAYOUT_STAFF)
  @ApiOkResponse({ type: CommissionDto })
  commission(): Promise<CommissionDto> {
    return this.payouts.commission();
  }

  @Put('payouts/commission')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({
    type: CommissionDto,
    description: 'Set on the ledger, for trades paid from now on',
  })
  setCommission(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SetCommissionDto,
  ): Promise<CommissionDto> {
    return this.payouts.setCommission(actor, dto.percent);
  }

  @Get('payouts')
  @ApiPaged()
  @Roles(...PAYOUT_STAFF)
  @ApiOkResponse({
    type: [PayoutDto],
    description: 'To pay, longest waiting first; or paid, latest first',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListPayoutsQueryDto,
  ): Promise<Paginated<PayoutDto>> {
    return this.payouts.list(actor, query);
  }

  @Get('trades/:id/payout')
  // A bank's staff too: what is due to their bank for the crop it sold.
  @Roles(Role.SELLER, Role.LENDER, ...PAYOUT_STAFF)
  @ApiOkResponse({ type: PayoutDto })
  forTrade(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
  ): Promise<PayoutDto> {
    return this.payouts.forTrade(actor, id);
  }

  @Post('trades/:id/costs')
  @Roles(...PAYERS)
  @ApiCreatedResponse({
    type: PayoutDto,
    description: 'The payout with the cost taken off',
  })
  addCost(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
    @Body() dto: AddTradeCostDto,
  ): Promise<PayoutDto> {
    return this.payouts.addCost(actor, id, dto);
  }

  @Delete('trades/:id/costs/:costId')
  @Roles(...PAYERS)
  @ApiOkResponse({ type: PayoutDto })
  removeCost(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
    @Param('costId', uuid) costId: string,
  ): Promise<PayoutDto> {
    return this.payouts.removeCost(actor, id, costId);
  }

  @Post('trades/:id/payout')
  @Roles(...PAYERS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: PayoutDto,
    description:
      'Accounts paid the seller’s Final Payable into their verified bank account',
  })
  pay(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
    @Body() dto: PaySellerDto,
  ): Promise<PayoutDto> {
    return this.payouts.pay(actor, id, dto.paymentReference);
  }
}
