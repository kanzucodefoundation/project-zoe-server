import { Module } from '@nestjs/common';
import { MakerCheckerService } from './maker-checker.service';
import { MakerCheckerController } from './maker-checker.controller';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [AuditModule],
  controllers: [MakerCheckerController],
  providers: [MakerCheckerService],
  exports: [MakerCheckerService],
})
export class MakerCheckerModule {}
