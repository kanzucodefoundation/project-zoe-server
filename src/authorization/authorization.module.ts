import { Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [GroupsModule, AuditModule],
  providers: [],
  controllers: [],
  exports: [],
})
export class AuthorizationModule {}
