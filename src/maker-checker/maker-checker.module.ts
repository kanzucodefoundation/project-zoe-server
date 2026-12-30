import { Module } from '@nestjs/common';
import { MakerCheckerService } from './maker-checker.service';
import { MakerCheckerController } from './maker-checker.controller';
import { AuditModule } from '../audit/audit.module';
import { AuthorizationModule } from '../authorization/authorization.module';

@Module({
  imports: [AuditModule, AuthorizationModule],
  controllers: [MakerCheckerController],
  providers: [MakerCheckerService],
  exports: [MakerCheckerService],
})
export class MakerCheckerModule {}
