import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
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
import {
  AcceptProofDto,
  ListProofsQueryDto,
  ProofRefundDto,
  RejectProofDto,
} from '../payment-proofs/dto/payment-proof.dto';
import { PaymentMethod } from '../payment-proofs/payment-proof.enums';
import {
  MAX_PROOF_BYTES,
  MAX_PROOF_FILES,
} from '../payment-proofs/proof-files';
import { Role } from '../users/roles';
import { SubmitTradeProofDto, TradeProofDto } from './dto/trade-proof.dto';
import { TradeProofsService } from './trade-proofs.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const tradeNumber = new ParseIntPipe({
  errorHttpStatusCode: HttpStatus.NOT_FOUND,
});
const PAYMENT_STAFF = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
];

/**
 * Buyers' proofs of payment for their trades, and Accounts' review of them
 * against the bank statement. Sellers never see them.
 */
@ApiTags('Orders')
@ApiBearerAuth()
@Controller()
export class TradeProofsController {
  constructor(private readonly proofs: TradeProofsService) {}

  @Post('trades/:id/proofs')
  @Roles(Role.BUYER)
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
        amount: { type: 'string', example: '10000' },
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
    type: TradeProofDto,
    description: 'Under review; the trade’s clock stops until Accounts decides',
  })
  submit(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
    @Body() dto: SubmitTradeProofDto,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<TradeProofDto> {
    if (!files || files.length === 0) {
      throw new BadRequestException({
        message: 'Attach the proof as "files"',
        code: ErrorCode.PROOF_FILE_COUNT,
        details: { max: MAX_PROOF_FILES },
      });
    }
    return this.proofs.submit(
      actor,
      id,
      dto,
      files.map((f) => f.buffer),
    );
  }

  @Get('trades/:id/proofs')
  @Roles(Role.BUYER, ...PAYMENT_STAFF)
  @ApiOkResponse({ type: [TradeProofDto], description: 'Newest first' })
  forTrade(
    @CurrentUser() actor: AuthUser,
    @Param('id', tradeNumber) id: number,
  ): Promise<TradeProofDto[]> {
    return this.proofs.forTrade(actor, id);
  }

  @Get('trade-proofs')
  @ApiPaged()
  @Roles(...PAYMENT_STAFF)
  @ApiOkResponse({
    type: [TradeProofDto],
    description: 'Waiting ones oldest first; or refunds',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListProofsQueryDto,
  ): Promise<Paginated<TradeProofDto>> {
    return this.proofs.list(actor, query);
  }

  @Post('trade-proofs/:id/accept')
  @Roles(Role.SUPER_ADMIN, Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: TradeProofDto,
    description:
      'When accepted proofs cover the trade’s total, the trade is confirmed on the ledger',
  })
  accept(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: AcceptProofDto,
  ): Promise<TradeProofDto> {
    return this.proofs.accept(actor, id, dto.paymentReference);
  }

  @Post('trade-proofs/:id/reject')
  @Roles(Role.SUPER_ADMIN, Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: TradeProofDto })
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectProofDto,
  ): Promise<TradeProofDto> {
    return this.proofs.reject(actor, id, dto.reason);
  }

  @Post('trade-proofs/:id/refund')
  @Roles(Role.SUPER_ADMIN, Role.ACCOUNTS)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: TradeProofDto,
    description: 'Money accepted for a trade that lapsed unpaid, paid back',
  })
  refund(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ProofRefundDto,
  ): Promise<TradeProofDto> {
    return this.proofs.recordRefund(actor, id, dto.paymentReference);
  }

  @Get('trade-proofs/files/:fileId')
  @Roles(Role.BUYER, ...PAYMENT_STAFF)
  @ApiProduces('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
  @ApiOkResponse({ description: 'The file, decrypted' })
  async file(
    @CurrentUser() actor: AuthUser,
    @Param('fileId', uuid) fileId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { data, mimeType } = await this.proofs.file(actor, fileId);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(data);
  }
}
