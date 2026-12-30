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
  ApplyLoanDto,
  ApproveLoanDto,
  DeclineLoanDto,
  DisburseLoanDto,
  ListLoansQueryDto,
  LoanDto,
  LoanLenderDto,
  RecommendLoanDto,
  RecordLoanDto,
  SendBackLoanDto,
} from './dto/loans.dto';
import { LoansService } from './loans.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** Who sees loans: the office, lenders' staff, and sellers (their own). */
const SEES = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.OPERATIONS,
  Role.CRM,
  Role.OUTPUT,
  Role.LENDER,
  Role.SELLER,
] as const;
/** Who may decide for a lender: Accounts for WeGro, a bank's own staff. */
const DECIDES = [Role.SUPER_ADMIN, Role.ACCOUNTS, Role.LENDER] as const;
/** Who declines: a bank's staff; for WeGro, CRM. */
const DECLINES = [...DECIDES, Role.CRM] as const;

/**
 * Loans against warehouse receipts: a seller applies to WeGro or a partner
 * bank. A bank approves or declines; WeGro's goes Operations (record), CRM
 * (terms or decline), the seller (a lower amount), Accounts (disburse or
 * send back). The lender then marks it repaid or, after the due date,
 * claims the receipt.
 */
@ApiTags('Loans')
@ApiBearerAuth()
@Controller('loans')
export class LoansController {
  constructor(private readonly loans: LoansService) {}

  @Get()
  @ApiPaged()
  @Roles(...SEES)
  @ApiOkResponse({ type: [LoanDto], description: 'Newest first' })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() q: ListLoansQueryDto,
  ): Promise<Paginated<LoanDto>> {
    return this.loans.list(actor, q);
  }

  @Get('lenders')
  @Roles(Role.SELLER)
  @ApiOkResponse({
    type: [LoanLenderDto],
    description:
      'Who takes applications now: WeGro first, then the banks by name',
  })
  lenders(): Promise<LoanLenderDto[]> {
    return this.loans.openLenders();
  }

  @Get(':id')
  @Roles(...SEES)
  @ApiOkResponse({ type: LoanDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LoanDto> {
    return this.loans.one(actor, id);
  }

  @Post()
  @Roles(Role.SELLER)
  @ApiCreatedResponse({
    type: LoanDto,
    description: 'Waiting for the lender; the receipt is held for it',
  })
  apply(
    @CurrentUser() actor: AuthUser,
    @Body() dto: ApplyLoanDto,
  ): Promise<LoanDto> {
    return this.loans.apply(actor, dto);
  }

  @Post(':id/withdraw')
  @Roles(Role.SELLER)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoanDto })
  withdraw(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LoanDto> {
    return this.loans.withdraw(actor, id);
  }

  @Post(':id/accept')
  @Roles(Role.SELLER)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LoanDto,
    description: 'The seller takes CRM’s lower amount: it goes to Accounts',
  })
  accept(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LoanDto> {
    return this.loans.accept(actor, id);
  }

  @Post(':id/record')
  @Roles(Role.SUPER_ADMIN, Role.OPERATIONS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LoanDto,
    description: 'Operations recorded a WeGro application: it goes to CRM',
  })
  record(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RecordLoanDto,
  ): Promise<LoanDto> {
    return this.loans.record(actor, id, dto.note);
  }

  @Post(':id/recommend')
  @Roles(Role.SUPER_ADMIN, Role.CRM)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LoanDto,
    description:
      'CRM’s terms: all that was asked goes to Accounts, less to the seller',
  })
  recommend(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RecommendLoanDto,
  ): Promise<LoanDto> {
    return this.loans.recommend(actor, id, dto);
  }

  @Post(':id/send-back')
  @Roles(Role.SUPER_ADMIN, Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LoanDto,
    description: 'Accounts sent the terms back: CRM recommends again',
  })
  sendBack(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SendBackLoanDto,
  ): Promise<LoanDto> {
    return this.loans.sendBack(actor, id, dto.reason);
  }

  @Post(':id/disburse')
  @Roles(Role.SUPER_ADMIN, Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoanDto, description: 'The loan is running' })
  disburse(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: DisburseLoanDto,
  ): Promise<LoanDto> {
    return this.loans.disburse(actor, id, dto.paymentReference);
  }

  @Post(':id/decline')
  @Roles(...DECLINES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoanDto })
  decline(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: DeclineLoanDto,
  ): Promise<LoanDto> {
    return this.loans.decline(actor, id, dto.reason);
  }

  @Post(':id/approve')
  @Roles(...DECIDES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoanDto, description: 'The loan is running' })
  approve(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ApproveLoanDto,
  ): Promise<LoanDto> {
    return this.loans.approve(actor, id, dto);
  }

  @Post(':id/repaid')
  @Roles(...DECIDES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LoanDto,
    description: 'The receipt is For Sale again',
  })
  markRepaid(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LoanDto> {
    return this.loans.markRepaid(actor, id);
  }

  @Post(':id/default')
  @Roles(...DECIDES)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LoanDto, description: 'The lender holds the receipt' })
  claimDefault(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LoanDto> {
    return this.loans.claimDefault(actor, id);
  }
}
