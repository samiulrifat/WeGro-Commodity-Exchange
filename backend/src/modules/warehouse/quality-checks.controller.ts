import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  type PipeTransform,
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
import { ErrorCode } from '../../common/errors/error-code';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import {
  IssueQualityCheckDto,
  ListQualityChecksQueryDto,
  QualityCheckDto,
} from './dto/quality-check.dto';
import { ReasonDto } from './dto/warehouse.dto';
import { QualityChecksService } from './quality-checks.service';

/** A malformed QC id can never exist: 404 without a lookup. */
class QcIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const id = value.toLowerCase();
    if (!/^0x[0-9a-f]{64}$/.test(id))
      throw new NotFoundException({
        message: 'QC not found',
        code: ErrorCode.QC_NOT_FOUND,
      });
    return id;
  }
}
const qcId = new QcIdPipe();

const READERS = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
  Role.INSPECTOR,
  Role.WAREHOUSE,
  Role.SELLER,
];

/** Quality certificates: an inspector checks crop before it is taken in. */
@ApiTags('Warehouse')
@ApiBearerAuth()
@Controller('quality-checks')
export class QualityChecksController {
  constructor(private readonly qcs: QualityChecksService) {}

  @Post()
  @Roles(Role.INSPECTOR)
  @ApiCreatedResponse({
    type: QualityCheckDto,
    description:
      'A QC on the ledger, for the seller to present to an operator of the site',
  })
  issue(
    @CurrentUser() actor: AuthUser,
    @Body() dto: IssueQualityCheckDto,
  ): Promise<QualityCheckDto> {
    return this.qcs.issue(actor, dto);
  }

  @Get()
  @ApiPaged()
  @Roles(...READERS)
  @ApiOkResponse({ type: [QualityCheckDto] })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListQualityChecksQueryDto,
  ): Promise<Paginated<QualityCheckDto>> {
    return this.qcs.list(actor, query);
  }

  @Get(':id')
  @Roles(...READERS)
  @ApiOkResponse({ type: QualityCheckDto })
  findOne(
    @CurrentUser() actor: AuthUser,
    @Param('id', qcId) id: string,
  ): Promise<QualityCheckDto> {
    return this.qcs.findOne(actor, id);
  }

  @Post(':id/withdraw')
  @Roles(Role.INSPECTOR)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: QualityCheckDto,
    description: 'An inspector of the site took back an unused QC. Final.',
  })
  withdraw(
    @CurrentUser() actor: AuthUser,
    @Param('id', qcId) id: string,
    @Body() dto: ReasonDto,
  ): Promise<QualityCheckDto> {
    return this.qcs.withdraw(actor, id, dto.reason);
  }
}
