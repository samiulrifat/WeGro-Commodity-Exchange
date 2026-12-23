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
  DisputeReleaseDto,
  HandOverDto,
  ListReleasesQueryDto,
  ReleaseDto,
  RequestReleaseDto,
  ResolveReleaseDto,
} from './dto/releases.dto';
import { ReleasesService } from './releases.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
const TRADERS = [Role.BUYER, Role.SELLER];
/** Who collects a lender's own crop: an admin for WeGro, a bank's staff for it. */
const LENDER_SIDE = [Role.ADMIN, Role.LENDER];

/**
 * Collecting crop from the warehouse. A holder sees their own requests, an
 * operator those at their site, and admins and auditors all of them.
 */
@ApiTags('Collection')
@ApiBearerAuth()
@Controller('releases')
export class ReleasesController {
  constructor(private readonly releases: ReleasesService) {}

  @Post()
  @Roles(...TRADERS, ...LENDER_SIDE)
  @ApiCreatedResponse({
    type: ReleaseDto,
    description:
      'On the ledger, its kilograms set aside; the gate code goes by SMS to whoever collects, and the holder sees it here',
  })
  request(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RequestReleaseDto,
  ): Promise<ReleaseDto> {
    return this.releases.request(actor, dto);
  }

  @Get()
  @ApiPaged()
  @Roles(...TRADERS, Role.WAREHOUSE, Role.ADMIN, Role.AUDITOR, Role.LENDER)
  @ApiOkResponse({
    type: [ReleaseDto],
    description: 'Open ones oldest first, the rest newest first',
  })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() q: ListReleasesQueryDto,
  ): Promise<Paginated<ReleaseDto>> {
    return this.releases.list(actor, q);
  }

  @Get(':id')
  @Roles(...TRADERS, Role.WAREHOUSE, Role.ADMIN, Role.AUDITOR, Role.LENDER)
  @ApiOkResponse({ type: ReleaseDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ReleaseDto> {
    return this.releases.one(actor, id);
  }

  @Post(':id/cancel')
  @Roles(...TRADERS, ...LENDER_SIDE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReleaseDto,
    description: 'Until the crop is handed over; its kilograms are free again',
  })
  cancel(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ReleaseDto> {
    return this.releases.cancel(actor, id);
  }

  @Post(':id/code')
  @Roles(...TRADERS, ...LENDER_SIDE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReleaseDto,
    description:
      'A new gate code, sent again to whoever collects; the old one stops working',
  })
  newCode(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ReleaseDto> {
    return this.releases.newCode(actor, id);
  }

  @Post(':id/hand-over')
  @Roles(Role.WAREHOUSE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReleaseDto,
    description:
      "An operator of the site records what was handed over with the collector's code: the kilograms leave the receipt",
  })
  handOver(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: HandOverDto,
  ): Promise<ReleaseDto> {
    return this.releases.handOver(actor, id, dto);
  }

  @Post(':id/dispute')
  @Roles(...TRADERS, ...LENDER_SIDE, Role.WAREHOUSE)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReleaseDto,
    description: 'The holder or an operator of the site; an admin settles it',
  })
  dispute(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: DisputeReleaseDto,
  ): Promise<ReleaseDto> {
    return this.releases.dispute(actor, id, dto.reason);
  }

  @Post(':id/resolve')
  @Roles(Role.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: ReleaseDto,
    description:
      'What left the warehouse closes it; 0 cancels it, its kilograms free again',
  })
  resolve(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ResolveReleaseDto,
  ): Promise<ReleaseDto> {
    return this.releases.resolve(actor, id, dto);
  }
}
