import { ApiPaged } from '../../common/swagger/envelope';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import {
  ListParticipantsQueryDto,
  RegisterParticipantDto,
  RejectParticipantDto,
  RevokeAccessDto,
  VerifyParticipantDto,
} from './dto/participant-request.dto';
import {
  IntegrityReportDto,
  OpenWorkDto,
  ParticipantDetailDto,
  ParticipantSummaryDto,
  RegisteredParticipantDto,
  RegistrationCheckDto,
  TemporaryPasswordDto,
} from './dto/participant-response.dto';
import { ParticipantsService } from './participants.service';

const uuid = new ParseUUIDPipe({ version: '4' });

/**
 * The practice ID check and everything AccessRegistry records about people.
 * Roles are checked here and again by the contracts.
 */
@ApiTags('Participants')
@ApiBearerAuth()
@Controller('participants')
export class ParticipantsController {
  constructor(private readonly participants: ParticipantsService) {}

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiCreatedResponse({ type: RegisteredParticipantDto })
  register(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RegisterParticipantDto,
  ): Promise<RegisteredParticipantDto> {
    return this.participants.register(actor, dto);
  }

  @Post('check')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({
    type: RegistrationCheckDto,
    description:
      'The ID check and duplicate checks of a registration, nothing saved: what the registrar confirms before registering',
  })
  check(
    @CurrentUser() actor: AuthUser,
    @Body() dto: RegisterParticipantDto,
  ): Promise<RegistrationCheckDto> {
    return this.participants.check(actor, dto);
  }

  @Get()
  @ApiPaged()
  @Roles(Role.SUPER_ADMIN, Role.ADMIN, Role.AUDITOR)
  @ApiOkResponse({ type: [ParticipantSummaryDto] })
  list(
    @CurrentUser() actor: AuthUser,
    @Query() query: ListParticipantsQueryDto,
  ): Promise<Paginated<ParticipantSummaryDto>> {
    return this.participants.list(actor, query);
  }

  @Get(':id')
  @Roles(Role.SUPER_ADMIN, Role.ADMIN, Role.AUDITOR)
  @ApiOkResponse({ type: ParticipantDetailDto })
  findOne(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ParticipantDetailDto> {
    return this.participants.findOne(actor, id);
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({ type: ParticipantDetailDto })
  verify(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: VerifyParticipantDto,
  ): Promise<ParticipantDetailDto> {
    return this.participants.verify(actor, id, dto.acknowledgeFlags);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({ type: ParticipantDetailDto })
  reject(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RejectParticipantDto,
  ): Promise<ParticipantDetailDto> {
    return this.participants.reject(actor, id, dto.reason);
  }

  @Get(':id/open-work')
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({
    type: OpenWorkDto,
    description: 'What they still have open, to see before revoking access',
  })
  openWork(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<OpenWorkDto> {
    return this.participants.openWork(actor, id);
  }

  @Post(':id/revoke')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({
    type: ParticipantDetailDto,
    description:
      'A verified person loses their role on the ledger and is signed out; their records stay. Verify restores access.',
  })
  revoke(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RevokeAccessDto,
  ): Promise<ParticipantDetailDto> {
    return this.participants.revoke(actor, id, dto);
  }

  @Post(':id/replace-key')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({ type: ParticipantDetailDto })
  replaceKey(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ParticipantDetailDto> {
    return this.participants.replaceKey(actor, id);
  }

  @Post(':id/reset-password')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({ type: TemporaryPasswordDto })
  resetPassword(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<TemporaryPasswordDto> {
    return this.participants.resetPassword(actor, id);
  }

  @Post(':id/sync')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN, Role.ADMIN)
  @ApiOkResponse({ type: ParticipantDetailDto })
  sync(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
  ): Promise<ParticipantDetailDto> {
    return this.participants.syncWithLedger(actor, id);
  }

  @Get(':id/integrity')
  @Roles(Role.SUPER_ADMIN, Role.ADMIN, Role.AUDITOR)
  @ApiOkResponse({ type: IntegrityReportDto })
  integrity(@Param('id', uuid) id: string): Promise<IntegrityReportDto> {
    return this.participants.integrity(id);
  }
}
