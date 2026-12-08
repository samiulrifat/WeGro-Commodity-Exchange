import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { AuthUser } from '../auth/auth-user';
import { CurrentUser, Roles } from '../auth/decorators';
import { DASHBOARD_ROLES } from './dashboard-queues';
import { DashboardService } from './dashboard.service';
import { DashboardDto } from './dto/dashboard.dto';
import { MyDashboardDto } from './dto/my-dashboard.dto';
import { MyDashboardService } from './my-dashboard.service';
import { Role } from '../users/roles';

/**
 * Dashboards: the office's (queues, figures and trends, tailored to the
 * role), and everyone else's own (`mine`).
 */
@ApiTags('Dashboard')
@ApiBearerAuth()
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly my: MyDashboardService,
  ) {}

  @Get()
  @Roles(...DASHBOARD_ROLES)
  @ApiOkResponse({
    type: DashboardDto,
    description:
      'The queues your role acts on, marketplace figures and 12-month trends',
  })
  get(@CurrentUser() actor: AuthUser): Promise<DashboardDto> {
    return this.dashboard.dashboard(actor);
  }

  @Get('mine')
  @Roles(Role.BUYER, Role.SELLER, Role.WAREHOUSE, Role.INSPECTOR)
  @ApiOkResponse({
    type: MyDashboardDto,
    description:
      'What waits for you or at your sites; for a buyer or seller also their balance, open orders, latest trades and receipts; for an operator or inspector their sites',
  })
  mine(@CurrentUser() actor: AuthUser): Promise<MyDashboardDto> {
    return this.my.mine(actor);
  }
}
