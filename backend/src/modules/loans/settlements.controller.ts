import {
  Body,
  Controller,
  Get,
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
import { Role } from '../users/roles';
import {
  ListSettlementsQueryDto,
  ListWaitingQueryDto,
  ReceiptSettlementDto,
  ReturnReceiptDto,
  SettleLoanDto,
  SettlementDto,
  SettlementWaitingDto,
} from './dto/settlements.dto';
import { SettlementsService } from './settlements.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Who sees every settlement: the office. */
const OFFICE = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
] as const;
/** Who settles for WeGro: Accounts (the super admin holds its power). */
const SETTLES = [Role.SUPER_ADMIN, Role.ACCOUNTS] as const;

/**
 * Loan Settlement: Accounts settles a seller's WeGro loan with the crop of
 * their Loan Settlement receipt, or hands the receipt back to a seller who
 * owes WeGro nothing.
 */
@ApiTags('Loan Settlements')
@ApiBearerAuth()
@Controller('loan-settlements')
export class SettlementsController {
  constructor(private readonly settlements: SettlementsService) {}

  @Get('waiting')
  @ApiPaged()
  @Roles(...OFFICE)
  @ApiOkResponse({
    type: [SettlementWaitingDto],
    description: 'Loan Settlement receipts held by sellers, oldest first',
  })
  waiting(
    @Query() q: ListWaitingQueryDto,
  ): Promise<Paginated<SettlementWaitingDto>> {
    return this.settlements.waiting(q);
  }

  @Get()
  @ApiPaged()
  @Roles(...OFFICE)
  @ApiOkResponse({ type: [SettlementDto], description: 'Newest first' })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() q: ListSettlementsQueryDto,
  ): Promise<Paginated<SettlementDto>> {
    return this.settlements.list(actor, q);
  }

  @Get('receipt/:receiptId')
  @Roles(...OFFICE, Role.SELLER)
  @ApiOkResponse({ type: ReceiptSettlementDto })
  forReceipt(
    @CurrentUser() actor: AuthUser,
    @Param('receiptId') receiptId: string,
  ): Promise<ReceiptSettlementDto> {
    return this.settlements.forReceipt(actor, receiptId);
  }

  @Get(':id')
  @Roles(...OFFICE, Role.SELLER)
  @ApiOkResponse({ type: SettlementDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SettlementDto> {
    return this.settlements.one(actor, id);
  }

  @Post()
  @Roles(...SETTLES)
  @ApiCreatedResponse({
    type: SettlementDto,
    description: 'WeGro takes the whole units the loan needs',
  })
  settle(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SettleLoanDto,
  ): Promise<SettlementDto> {
    return this.settlements.settle(actor, dto);
  }

  @Post('return')
  @Roles(...SETTLES)
  @ApiCreatedResponse({
    type: SettlementDto,
    description: 'The receipt goes back to the seller, Not Chosen',
  })
  returnReceipt(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ReturnReceiptDto,
  ): Promise<SettlementDto> {
    return this.settlements.returnReceipt(actor, dto);
  }
}
