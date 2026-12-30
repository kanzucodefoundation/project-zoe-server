import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';
import { VendorModule } from 'src/vendor/vendor.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { appEntities } from 'src/config';
import { GroupsService } from 'src/groups/services/groups.service';
import { GroupPermissionsService } from 'src/groups/services/group-permissions.service';
import { GroupTreeService } from 'src/groups/services/group-tree.service';
import { AppLogger } from 'src/utils/app-logger.service';
import { AttendanceModule } from 'src/attendance/attendance.module';
import { AuthorizationModule } from '../authorization/authorization.module';
import { NotificationsModule } from 'src/notifications/notifications.module';

@Module({
  imports: [
    NotificationsModule,
    VendorModule,
    HttpModule,
    TypeOrmModule.forFeature([...appEntities]),
    AttendanceModule,
    AuthorizationModule,
  ],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    GroupsService,
    GroupPermissionsService,
    GroupTreeService,
    AppLogger,
  ],
})
export class ReportsModule {}
