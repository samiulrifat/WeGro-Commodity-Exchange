import { ApiFile, ApiPaged } from '../../common/swagger/envelope';
import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  ParseUUIDPipe,
  type PipeTransform,
  Post,
  Put,
  Delete,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { Paginated } from '../../common/dto/pagination.dto';
import { PersonRefDto } from '../../common/dto/refs.dto';
import { RawResponse } from '../../common/decorators/raw-response.decorator';
import { qrSvg } from '../../common/qr';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Public, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import {
  CreateSiteDto,
  DepositorQueryDto,
  IssueReceiptDto,
  ListLotsQueryDto,
  ListReceiptsQueryDto,
  LotDto,
  ListSitesQueryDto,
  RecheckDto,
  RejectIntakeDto,
  ReceiptDetailDto,
  ReceiptDto,
  ReceiptVerificationDto,
  SiteDto,
  UpdateSiteDto,
} from './dto/warehouse.dto';
import { RECEIPT_ID } from './warehouse.enums';
import { WarehouseService } from './warehouse.service';
import { ErrorCode } from '../../common/errors/error-code';

const uuid = new ParseUUIDPipe({ version: '4' });

/** A malformed receipt id can never exist: 404 without a lookup. */
class ReceiptIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const id = value.toLowerCase();
    if (!RECEIPT_ID.test(id))
      throw new NotFoundException({
        message: 'Receipt not found',
        code: ErrorCode.RECEIPT_NOT_FOUND,
      });
    return id;
  }
}
const receiptId = new ReceiptIdPipe();

class AssignOperatorDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'null removes them from their site',
  })
  @IsOptional()
  @IsUUID('4')
  siteId: string | null;
}

const STAFF = [Role.SUPER_ADMIN, Role.ADMIN, Role.ACCOUNTS, Role.AUDITOR];
/** Those who work at sites see only theirs. */
const SITE_STAFF = [Role.WAREHOUSE, Role.INSPECTOR];
const RECEIPT_READERS = [...STAFF, ...SITE_STAFF, Role.BUYER, Role.SELLER];

/** Warehouse sites, operators and receipts (WarehouseReceipt). */
@ApiTags('Warehouse')
@ApiBearerAuth()
@Controller()
export class WarehouseController {
  constructor(private readonly warehouse: WarehouseService) {}

  @Post('warehouse-sites')
  @Roles(Role.ADMIN)
  @ApiCreatedResponse({ type: SiteDto })
  createSite(
    @CurrentUser() actor: AuthUser,
    @Body() dto: CreateSiteDto,
  ): Promise<SiteDto> {
    return this.warehouse.createSite(actor, dto);
  }

  @Get('warehouse-sites')
  @Roles(...STAFF, ...SITE_STAFF)
  @ApiOkResponse({ type: [SiteDto] })
  listSites(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListSitesQueryDto,
  ): Promise<SiteDto[]> {
    return this.warehouse.listSites(actor, query);
  }

  @Get('warehouse-sites/:id/lots')
  @ApiPaged()
  @Roles(...STAFF, ...SITE_STAFF)
  @ApiOkResponse({
    type: [LotDto],
    description: 'The site’s lot register, lot by lot',
  })
  lots(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Query() query: ListLotsQueryDto,
  ): Promise<Paginated<LotDto>> {
    return this.warehouse.lots(actor, id, query);
  }

  @Get('warehouse-sites/:id')
  @Roles(...STAFF, ...SITE_STAFF)
  @ApiOkResponse({ type: SiteDto })
  site(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SiteDto> {
    return this.warehouse.site(actor, id);
  }

  @Patch('warehouse-sites/:id')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: SiteDto,
    description: 'New details; their fingerprint goes to the ledger',
  })
  updateSite(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateSiteDto,
  ): Promise<SiteDto> {
    return this.warehouse.updateSite(actor, id, dto);
  }

  @Post('warehouse-sites/:id/close')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: SiteDto,
    description:
      'No new goods or operators; its receipts stay valid and are still re-checked and released there',
  })
  closeSite(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SiteDto> {
    return this.warehouse.setClosed(actor, id, true);
  }

  @Post('warehouse-sites/:id/reopen')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: SiteDto })
  reopenSite(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<SiteDto> {
    return this.warehouse.setClosed(actor, id, false);
  }

  @Put('warehouse-operators/:operatorId')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: SiteDto,
    description: 'The site they now work at, or null',
  })
  assignOperator(
    @CurrentUser() actor: AuthUser,
    @Param('operatorId', uuid) operatorId: string,
    @Body() dto: AssignOperatorDto,
  ): Promise<SiteDto | null> {
    return this.warehouse.assignOperator(actor, operatorId, dto.siteId ?? null);
  }

  @Put('warehouse-sites/:id/inspectors/:inspectorId')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: SiteDto,
    description:
      'A verified quality inspector covers this open site too; nothing changes if they already do',
  })
  addInspector(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Param('inspectorId', uuid) inspectorId: string,
  ): Promise<SiteDto> {
    return this.warehouse.setInspector(actor, id, inspectorId, true);
  }

  @Delete('warehouse-sites/:id/inspectors/:inspectorId')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: SiteDto,
    description: 'The inspector no longer covers this site, open or closed',
  })
  removeInspector(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Param('inspectorId', uuid) inspectorId: string,
  ): Promise<SiteDto> {
    return this.warehouse.setInspector(actor, id, inspectorId, false);
  }

  @Post('warehouse-receipts')
  @Roles(Role.WAREHOUSE)
  @ApiCreatedResponse({
    type: ReceiptDetailDto,
    description:
      'An intake recorded on the ledger, waiting for an inspector of the site; the receipt is issued to the depositing seller when one confirms it',
  })
  issue(
    @CurrentUser() actor: AuthUser,
    @Body() dto: IssueReceiptDto,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.issue(actor, dto);
  }

  @Get('warehouse-receipts/depositor')
  @Roles(Role.WAREHOUSE)
  @ApiOkResponse({
    type: PersonRefDto,
    description: 'The verified seller with exactly this phone number',
  })
  depositor(
    @CurrentUser() actor: AuthUser,
    @Query() query: DepositorQueryDto,
  ): Promise<PersonRefDto> {
    return this.warehouse.depositor(actor, query.phone);
  }

  @Get('warehouse-receipts')
  @ApiPaged()
  @Roles(...RECEIPT_READERS)
  @ApiOkResponse({ type: [ReceiptDto] })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListReceiptsQueryDto,
  ): Promise<Paginated<ReceiptDto>> {
    return this.warehouse.list(actor, query);
  }

  @Get('warehouse-receipts/:id')
  @Roles(...RECEIPT_READERS)
  @ApiOkResponse({ type: ReceiptDetailDto })
  findOne(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.findOne(actor, id);
  }

  @Post('warehouse-receipts/:id/confirm')
  @Roles(Role.INSPECTOR)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description: 'An inspector of the site confirmed the intake: issued',
  })
  confirm(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.confirm(actor, id);
  }

  @Post('warehouse-receipts/:id/reject')
  @Roles(Role.INSPECTOR)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description: 'An inspector of the site rejected the intake. Final.',
  })
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
    @Body() dto: RejectIntakeDto,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.reject(actor, id, dto.reason);
  }

  @Post('warehouse-receipts/:id/extend')
  @Roles(Role.WAREHOUSE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description:
      'A quality re-check at the issuing site, waiting for an inspector of the site to extend the term',
  })
  extend(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
    @Body() dto: RecheckDto,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.extend(actor, id, dto);
  }

  @Post('warehouse-receipts/:id/recheck/confirm')
  @Roles(Role.INSPECTOR)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description: 'An inspector of the site confirmed the re-check: extended',
  })
  confirmRecheck(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.confirmRecheck(actor, id);
  }

  @Post('warehouse-receipts/:id/recheck/reject')
  @Roles(Role.INSPECTOR)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description:
      'An inspector of the site rejected the re-check; the term stays',
  })
  rejectRecheck(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
    @Body() dto: RejectIntakeDto,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.rejectRecheck(actor, id, dto.reason);
  }

  @Post('warehouse-receipts/:id/collect')
  @Roles(Role.WAREHOUSE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReceiptDetailDto,
    description: 'Unsold goods left the warehouse. Final.',
  })
  collect(
    @CurrentUser() actor: AuthUser,
    @Param('id', receiptId) id: string,
  ): Promise<ReceiptDetailDto> {
    return this.warehouse.collect(actor, id);
  }
}

/** Open to anyone with a receipt QR: no sign-in, never shows the owner. */
@ApiTags('Verify')
@Public()
@Controller('verify/receipts')
export class ReceiptVerifyController {
  constructor(private readonly warehouse: WarehouseService) {}

  @Get(':id')
  @ApiOkResponse({ type: ReceiptVerificationDto })
  verify(@Param('id') id: string): Promise<ReceiptVerificationDto> {
    return this.warehouse.verify(id.toLowerCase());
  }

  @Get(':id/qr.svg')
  @RawResponse()
  @Header('Content-Type', 'image/svg+xml')
  @Header('Cache-Control', 'public, max-age=86400, immutable')
  @ApiFile('image/svg+xml')
  @ApiOkResponse({ description: 'Print-ready QR linking to the verify page' })
  qr(@Param('id', receiptId) id: string): Promise<string> {
    return qrSvg(this.warehouse.verifyUrl(id));
  }
}
