import {
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { FinanceOverviewService } from './finance-overview.service';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Finance Overview')
@Controller('api/finance')
export class FinanceOverviewController {
  constructor(private readonly service: FinanceOverviewService) {}

  @Get('overview/:groupId')
  getOverview(
    @Param('groupId', ParseIntPipe) groupId: number,
    @Request() req: any,
  ) {
    return this.service.getGroupOverview(groupId, req.user);
  }

  @Get('pending-my-action')
  getPendingMyAction(@Request() req: any) {
    return this.service.getPendingMyAction(req.user);
  }
}
