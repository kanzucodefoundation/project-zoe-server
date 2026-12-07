import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { ChartOfAccountService } from './chart-of-account.service';
import {
  CreateChartOfAccountDto,
  SearchChartOfAccountDto,
  UpdateChartOfAccountDto,
} from './dto/chart-of-account.dto';
import { ChartOfAccount } from './entities/chart-of-account.entity';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Finance - Chart of Accounts')
@Controller('api/finance/chart-of-accounts')
export class ChartOfAccountController {
  constructor(private readonly service: ChartOfAccountService) {}

  @Get()
  findAll(@Query() query: SearchChartOfAccountDto): Promise<ChartOfAccount[]> {
    return this.service.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id') id: number): Promise<ChartOfAccount> {
    return this.service.findOne(id);
  }

  @Post()
  create(
    @Body() dto: CreateChartOfAccountDto,
    @Request() req: any,
  ): Promise<ChartOfAccount> {
    return this.service.create(dto, req.user);
  }

  @Put()
  update(
    @Body() dto: UpdateChartOfAccountDto,
    @Request() req: any,
  ): Promise<ChartOfAccount> {
    return this.service.update(dto, req.user);
  }

  @Patch(':id/toggle-active')
  toggleActive(
    @Param('id') id: number,
    @Request() req: any,
  ): Promise<ChartOfAccount> {
    return this.service.toggleActive(id, req.user);
  }

  @Delete(':id')
  remove(@Param('id') id: number, @Request() req: any): Promise<void> {
    return this.service.remove(id, req.user);
  }
}
