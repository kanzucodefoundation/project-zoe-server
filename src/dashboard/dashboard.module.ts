import { Module } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';
import { GroupsModule } from '../groups/groups.module';
import { AuthorizationModule } from '../authorization/authorization.module';

@Module({
  imports: [GroupsModule, AuthorizationModule],
  controllers: [DashboardController],
  providers: [DashboardService],
  exports: [DashboardService],
})
export class DashboardModule {}
