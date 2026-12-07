import { Module } from '@nestjs/common';
import { MakerCheckerService } from './maker-checker.service';

@Module({
  providers: [MakerCheckerService],
  exports: [MakerCheckerService],
})
export class MakerCheckerModule {}
