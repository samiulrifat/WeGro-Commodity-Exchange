import {
  Body,
  Controller,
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
import { Role } from '../users/roles';
import {
  CounterSettlementDto,
  ListSettlementsQueryDto,
  ListWaitingQueryDto,
  OfferSettlementDto,
  ReceiptSettlementDto,
  ReturnReceiptDto,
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
  Role.OUTPUT,
] as const;
/** Who settles for WeGro: Output (the super admin holds its power). */
const SETTLES = [Role.SUPER_ADMIN, Role.OUTPUT] as const;

/**
 * Loan Settlement: Output offers terms to settle a seller's WeGro loan with
 * the crop of their Loan Settlement receipt; the seller accepts, turns them
 * down or asks a higher price; Output confirms what both agreed. Or Output
 * hands the receipt back to a seller who owes WeGro nothing.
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
    description:
      'Loan Settlement receipts held by sellers, nothing being agreed, oldest first',
  })
  waiting(
    @Query() q: ListWaitingQueryDto,
  ): Promise<Paginated<SettlementWaitingDto>> {
    return this.settlements.waiting(q);
  }

  @Get()
  @ApiPaged()
  @Roles(...OFFICE)
  @ApiOkResponse({
    type: [SettlementDto],
    description: 'Being agreed, waiting longest first; else newest first',
  })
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

  @Post('offer')
  @Roles(...SETTLES)
  @ApiCreatedResponse({
    type: SettlementDto,
    description:
      'Terms for the seller to answer: a first offer, or new terms in answer to their price',
  })
  offer(
    @CurrentUser() actor: AuthUser,
    @Body() dto: OfferSettlementDto,
  ): Promise<SettlementDto> {
    return this.settlements.offer(actor, dto);
  }

  @Post(':id/counter')
  @Roles(Role.SELLER)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SettlementDto,
    description: 'The seller asks a higher price; Output answers',
  })
  counter(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CounterSettlementDto,
  ): Promise<SettlementDto> {
    return this.settlements.counter(actor, id, dto);
  }

  @Post(':id/accept')
  @Roles(Role.SELLER, ...SETTLES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SettlementDto,
    description:
      'The seller accepts Output’s terms, or Output the seller’s price; Output then confirms',
  })
  accept(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SettlementDto> {
    return this.settlements.accept(actor, id);
  }

  @Post(':id/reject')
  @Roles(Role.SELLER)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SettlementDto,
    description:
      'The seller turns the terms down: the receipt is theirs, Not Chosen',
  })
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SettlementDto> {
    return this.settlements.reject(actor, id);
  }

  @Post(':id/confirm')
  @Roles(...SETTLES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SettlementDto,
    description:
      'WeGro takes the whole units the loan and its commission need; what is over is the seller’s',
  })
  confirm(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SettlementDto> {
    return this.settlements.confirm(actor, id);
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
