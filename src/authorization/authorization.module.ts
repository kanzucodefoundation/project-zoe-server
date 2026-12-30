import { forwardRef, Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationService } from './authorization.service';
import { RolesService } from './roles.service';
import { RoleAssignmentsService } from './role-assignments.service';
import { RolesController } from './roles.controller';
import { RoleAssignmentsController } from './role-assignments.controller';

@Module({
  imports: [forwardRef(() => GroupsModule), AuditModule],
  providers: [AuthorizationService, RolesService, RoleAssignmentsService],
  controllers: [RolesController, RoleAssignmentsController],
  exports: [AuthorizationService, RolesService, RoleAssignmentsService],
})
export class AuthorizationModule {}
