import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module';
import { UsersModule } from '../users/users.module';
import { JobRun } from './entities/job-run.entity';
import { IndexerWatchdogJob } from './indexer-watchdog.job';
import { JobScheduler } from './job-scheduler';
import { JobsController, SystemController } from './jobs.controller';
import { SystemStatusService } from './system-status.service';

/**
 * Runs every @ScheduledJob in the app (found at startup) and shows their
 * status. Also home to the indexer watchdog.
 */
@Module({
  imports: [
    DiscoveryModule,
    TypeOrmModule.forFeature([JobRun]),
    UsersModule,
    NotificationsModule,
  ],
  controllers: [JobsController, SystemController],
  providers: [JobScheduler, IndexerWatchdogJob, SystemStatusService],
})
export class JobsModule {}
