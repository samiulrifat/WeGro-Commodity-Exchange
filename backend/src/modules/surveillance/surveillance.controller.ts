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
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Paginated } from '../../common/dto/pagination.dto';
import { ApiPaged } from '../../common/swagger/envelope';
import type { AuthUser } from '../auth/auth-user';
import { AuditAction, CurrentUser, Roles } from '../auth/decorators';
import { Role } from '../users/roles';
import { AlertsService } from './alerts.service';
import {
  AlertDetailDto,
  AlertDto,
  CloseAlertDto,
  ListAlertsQueryDto,
  ListSettingsChangesQueryDto,
  SettingsChangeDto,
  SurveillanceSettingsBody,
  SurveillanceSettingsDto,
} from './dto/surveillance.dto';
import { SurveillanceSettingsService } from './surveillance-settings.service';

const uuid = new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND });

/**
 * Market surveillance: admins set the thresholds; auditors (and the super
 * admin) review the alerts and close them with a note.
 */
@ApiTags('Surveillance')
@ApiBearerAuth()
@Controller('surveillance')
export class SurveillanceController {
  constructor(
    private readonly settings: SurveillanceSettingsService,
    private readonly alerts: AlertsService,
  ) {}

  @Get('settings')
  @Roles(Role.ADMIN, Role.AUDITOR)
  @ApiOkResponse({ type: SurveillanceSettingsDto })
  getSettings(): Promise<SurveillanceSettingsDto> {
    return this.settings.get();
  }

  @Put('settings')
  @Roles(Role.ADMIN)
  @ApiOkResponse({
    type: SurveillanceSettingsDto,
    description: 'Every threshold at once; a change is kept in the history',
  })
  setSettings(
    @CurrentUser() actor: AuthUser,
    @Body() body: SurveillanceSettingsBody,
  ): Promise<SurveillanceSettingsDto> {
    return this.settings.update(actor, body);
  }

  @Get('settings/changes')
  @ApiPaged()
  @Roles(Role.ADMIN, Role.AUDITOR)
  @ApiOkResponse({ type: [SettingsChangeDto], description: 'Newest first' })
  settingsChanges(
    @Query() query: ListSettingsChangesQueryDto,
  ): Promise<Paginated<SettingsChangeDto>> {
    return this.settings.history(query);
  }

  @Get('alerts')
  @ApiPaged()
  @Roles(Role.AUDITOR)
  @ApiOkResponse({
    type: [AlertDto],
    description: 'Latest seen first',
  })
  list(@Query() query: ListAlertsQueryDto): Promise<Paginated<AlertDto>> {
    return this.alerts.list(query);
  }

  @Get('alerts/:id')
  @Roles(Role.AUDITOR)
  @ApiOkResponse({ type: AlertDetailDto })
  one(@Param('id', uuid) id: string): Promise<AlertDetailDto> {
    return this.alerts.one(id);
  }

  @Post('alerts/:id/close')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.AUDITOR)
  // Auditors are read-only but for their own work, such as this.
  @AuditAction()
  @ApiOkResponse({
    type: AlertDetailDto,
    description: 'Closed with what the auditor found',
  })
  close(
    @CurrentUser() actor: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: CloseAlertDto,
  ): Promise<AlertDetailDto> {
    return this.alerts.close(actor, id, dto);
  }
}
