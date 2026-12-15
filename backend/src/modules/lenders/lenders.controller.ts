import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
  AddLenderDto,
  LenderDto,
  ListLendersQueryDto,
  PlaceStaffDto,
  RenameLenderDto,
  SetLenderActiveDto,
} from './dto/lenders.dto';
import { LendersService } from './lenders.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });
/** The super admin and the office see every lender. */
const OFFICE = [
  Role.SUPER_ADMIN,
  Role.ADMIN,
  Role.ACCOUNTS,
  Role.AUDITOR,
] as const;

/**
 * Who lends against receipts: WeGro (Accounts acts for it) and the partner
 * banks the super admin adds from the bank list, each with its own staff.
 */
@ApiTags('Lenders')
@ApiBearerAuth()
@Controller('lenders')
export class LendersController {
  constructor(private readonly lenders: LendersService) {}

  @Get()
  @ApiPaged()
  @Roles(...OFFICE)
  @ApiOkResponse({
    type: [LenderDto],
    description: 'WeGro first, then the banks by name',
  })
  list(@Query() q: ListLendersQueryDto): Promise<Paginated<LenderDto>> {
    return this.lenders.list(q);
  }

  @Get('mine')
  @Roles(Role.LENDER)
  @ApiOkResponse({ type: LenderDto, description: 'The bank you work for' })
  mine(@CurrentUser() actor: AuthUser): Promise<LenderDto> {
    return this.lenders.mine(actor);
  }

  @Get(':id')
  @Roles(...OFFICE, Role.LENDER)
  @ApiOkResponse({ type: LenderDto })
  one(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<LenderDto> {
    return this.lenders.one(actor, id);
  }

  @Post()
  @Roles(Role.SUPER_ADMIN)
  @ApiCreatedResponse({
    type: LenderDto,
    description: 'A partner bank, taking applications',
  })
  add(
    @CurrentUser() actor: AuthUser,
    @Body() dto: AddLenderDto,
  ): Promise<LenderDto> {
    return this.lenders.add(actor, dto);
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN)
  @ApiOkResponse({ type: LenderDto })
  rename(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RenameLenderDto,
  ): Promise<LenderDto> {
    return this.lenders.rename(actor, id, dto.nameBn);
  }

  @Post(':id/active')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: LenderDto })
  setActive(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetLenderActiveDto,
  ): Promise<LenderDto> {
    return this.lenders.setActive(actor, id, dto.active);
  }

  @Post(':id/staff')
  @Roles(Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({
    type: LenderDto,
    description: 'Placed at the bank for good',
  })
  placeStaff(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: PlaceStaffDto,
  ): Promise<LenderDto> {
    return this.lenders.placeStaff(actor, id, dto.staffId);
  }
}
