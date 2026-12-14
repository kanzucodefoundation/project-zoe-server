import { Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationService } from './authorization.service';
import { RolesService } from './roles.service';
import { RoleAssignmentsService } from './role-assignments.service';

@Module({
  imports: [GroupsModule, AuditModule],
  providers: [AuthorizationService, RolesService, RoleAssignmentsService],
  controllers: [],
  exports: [AuthorizationService, RolesService, RoleAssignmentsService],
})
export class AuthorizationModule {}
