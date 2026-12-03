import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { Paginated } from '../../common/dto/pagination.dto';
import { ErrorCode } from '../../common/errors/error-code';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { RejectProofDto } from '../payment-proofs/dto/payment-proof.dto';
import { PaymentMethod } from '../payment-proofs/payment-proof.enums';
import {
  MAX_PROOF_BYTES,
  MAX_PROOF_FILES,
} from '../payment-proofs/proof-files';
import { Role } from '../users/roles';
import { CashService } from './cash.service';
import {
  BalanceDto,
  ListPayInsQueryDto,
  ListReconciliationsQueryDto,
  StatementEntryDto,
  StatementQueryDto,
  ReconciliationDto,
  RecordReconciliationDto,
  ListWithdrawalsQueryDto,
  PayInDto,
  PayWithdrawalDto,
  RecordPayInDto,
  RequestWithdrawalDto,
  SubmitPayInDto,
  WithdrawalDto,
} from './dto/cash.dto';
import { ReconciliationService } from './reconciliation.service';
import { StatementService } from './statement.service';
import { WithdrawalsService } from './withdrawals.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const TRADERS = [Role.BUYER, Role.SELLER];
const OFFICE = [Role.SUPER_ADMIN, Role.ADMIN, Role.ACCOUNTS, Role.AUDITOR];

/**
 * Traders' money held by the exchange: their balance, and pay-ins, each
 * recorded by one Accounts person and approved by another.
 */
@ApiTags('Cash')
@ApiBearerAuth()
@Controller()
export class CashController {
  constructor(
    private readonly cash: CashService,
    private readonly withdrawals: WithdrawalsService,
    private readonly reconciliation: ReconciliationService,
    private readonly statements: StatementService,
  ) {}

  @Get('me/balance')
  @Roles(...TRADERS)
  @ApiOkResponse({ type: BalanceDto })
  balance(@CurrentUser() actor: AuthUser): Promise<BalanceDto> {
    return this.cash.balance(actor);
  }

  @Get('me/statement')
  @ApiPaged()
  @Roles(...TRADERS)
  @ApiOkResponse({
    type: [StatementEntryDto],
    description:
      'Every move of the balance on the ledger, newest first, with the balance after it; q finds an amount',
  })
  statement(
    @CurrentUser() actor: AuthUser,
    @Query() query: StatementQueryDto,
  ): Promise<Paginated<StatementEntryDto>> {
    return this.statements.statement(actor, query);
  }

  @Post('pay-ins')
  @Roles(...TRADERS)
  @UseInterceptors(
    FilesInterceptor('files', MAX_PROOF_FILES, {
      limits: { fileSize: MAX_PROOF_BYTES, files: MAX_PROOF_FILES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: [
        'files',
        'paymentAccountId',
        'amount',
        'transferredOn',
        'method',
      ],
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description: `1 to ${MAX_PROOF_FILES} photos or PDFs, up to 10 MB each`,
        },
        paymentAccountId: { type: 'string', format: 'uuid' },
        amount: { type: 'string', example: '50000' },
        transferredOn: { type: 'string', format: 'date' },
        method: { type: 'string', enum: Object.values(PaymentMethod) },
        routingNumber: {
          type: 'string',
          pattern: '^\\d{9}$',
          description: 'The branch paid from (deposit or cheque)',
        },
        reference: { type: 'string' },
        note: { type: 'string' },
      },
    },
  })
  @ApiCreatedResponse({
    type: PayInDto,
    description: 'Waits for Accounts to check it against the bank statement',
  })
  submitPayIn(
    @CurrentUser() actor: AuthUser,
    @Body() dto: SubmitPayInDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PayInDto> {
    if (!files || files.length === 0) {
      throw new BadRequestException({
        message: 'Attach the proof as "files"',
        code: ErrorCode.PROOF_FILE_COUNT,
        details: { max: MAX_PROOF_FILES },
      });
    }
    return this.cash.submit(
      actor,
      dto,
      files.map((f) => f.buffer),
    );
  }

  @Get('pay-ins')
  @ApiPaged()
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({
    type: [PayInDto],
    description:
      'A trader’s own; the office sees all (waiting ones oldest first)',
  })
  listPayIns(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListPayInsQueryDto,
  ): Promise<Paginated<PayInDto>> {
    return this.cash.list(actor, query);
  }

  @Get('pay-ins/:id')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({ type: PayInDto })
  payIn(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<PayInDto> {
    return this.cash.one(actor, id);
  }

  @Post('pay-ins/:id/record')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: PayInDto,
    description:
      'Matched to the bank statement and on the ledger, waiting for a second Accounts person',
  })
  recordPayIn(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RecordPayInDto,
  ): Promise<PayInDto> {
    return this.cash.record(actor, id, dto);
  }

  @Post('pay-ins/:id/approve')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: PayInDto,
    description: 'By a second Accounts person: the balance goes up',
  })
  approvePayIn(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<PayInDto> {
    return this.cash.approve(actor, id);
  }

  @Post('pay-ins/:id/reject')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: PayInDto })
  rejectPayIn(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectProofDto,
  ): Promise<PayInDto> {
    return this.cash.reject(actor, id, dto.reason);
  }

  // --- Taking money out ---

  @Post('withdrawals')
  @Roles(...TRADERS)
  @ApiCreatedResponse({
    type: WithdrawalDto,
    description:
      'Asked for on the ledger: the amount is locked until paid, refused or cancelled',
  })
  requestWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RequestWithdrawalDto,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.request(actor, dto.amount);
  }

  @Get('withdrawals')
  @ApiPaged()
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({
    type: [WithdrawalDto],
    description:
      'A trader’s own; the office sees all (waiting ones oldest first)',
  })
  listWithdrawals(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListWithdrawalsQueryDto,
  ): Promise<Paginated<WithdrawalDto>> {
    return this.withdrawals.list(actor, query);
  }

  @Get('withdrawals/:id')
  @Roles(...TRADERS, ...OFFICE)
  @ApiOkResponse({ type: WithdrawalDto })
  withdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.one(actor, id);
  }

  @Post('withdrawals/:id/cancel')
  @Roles(...TRADERS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: WithdrawalDto,
    description: 'By the trader, before it is paid: unlocked',
  })
  cancelWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.cancel(actor, id);
  }

  @Post('withdrawals/:id/pay')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: WithdrawalDto,
    description: 'Paid, waiting for a second Accounts person to confirm',
  })
  payWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: PayWithdrawalDto,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.pay(actor, id, dto.paymentReference);
  }

  @Post('withdrawals/:id/confirm')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: WithdrawalDto,
    description: 'By a second Accounts person: the money leaves the balance',
  })
  confirmWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.confirm(actor, id);
  }

  @Post('withdrawals/:id/refuse')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: WithdrawalDto,
    description: 'Before it is paid, with a reason the trader reads: unlocked',
  })
  refuseWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectProofDto,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.refuse(actor, id, dto.reason);
  }

  @Post('withdrawals/:id/return')
  @Roles(Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: WithdrawalDto,
    description:
      'By a second Accounts person: the payout did not stand; it waits to be paid again',
  })
  returnWithdrawal(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectProofDto,
  ): Promise<WithdrawalDto> {
    return this.withdrawals.sendBack(actor, id, dto.reason);
  }

  // --- The daily reconciliation ---

  @Post('reconciliations')
  @Roles(Role.ACCOUNTS)
  @ApiCreatedResponse({
    type: ReconciliationDto,
    description:
      'The balance accounts’ balances now, compared with the cash ledger; a mismatch alerts admins',
  })
  recordReconciliation(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RecordReconciliationDto,
  ): Promise<ReconciliationDto> {
    return this.reconciliation.record(actor, dto);
  }

  @Get('reconciliations')
  @ApiPaged()
  @Roles(...OFFICE)
  @ApiOkResponse({ type: [ReconciliationDto], description: 'Newest first' })
  reconciliations(
    @Query() query: ListReconciliationsQueryDto,
  ): Promise<Paginated<ReconciliationDto>> {
    return this.reconciliation.list(query);
  }

  @Get('reconciliations/:id')
  @Roles(...OFFICE)
  @ApiOkResponse({ type: ReconciliationDto })
  reconciliationOne(@Param('id', uuid) id: string): Promise<ReconciliationDto> {
    return this.reconciliation.one(id);
  }

  @Get('pay-ins/files/:fileId')
  @Roles(...TRADERS, ...OFFICE)
  @ApiProduces('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  @ApiOkResponse({ description: 'The file, decrypted' })
  async payInFile(
    @CurrentUser() actor: AuthUser,
    @Param('fileId', uuid) fileId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { data, mimeType } = await this.cash.file(actor, fileId);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(data);
  }
}
