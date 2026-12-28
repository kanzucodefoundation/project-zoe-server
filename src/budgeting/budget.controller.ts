import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { BudgetService } from './budget.service';
import {
  BudgetActionDto,
  BudgetGapsQueryDto,
  CreateBudgetDto,
  SearchBudgetDto,
  UpdateBudgetDto,
} from './dto/budget.dto';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Budgeting')
@Controller('api/budgeting/budgets')
export class BudgetController {
  constructor(private readonly service: BudgetService) {}

  @Get()
  findAll(@Query() query: SearchBudgetDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  @Get('gaps')
  findGaps(@Query() query: BudgetGapsQueryDto, @Request() req: any) {
    return this.service.findGaps(query, req.user);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.findOneDisplay(id, req.user);
  }

  @Post()
  create(@Body() dto: CreateBudgetDto, @Request() req: any) {
    return this.service.create(dto, req.user);
  }

  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBudgetDto,
    @Request() req: any,
  ) {
    return this.service.update(id, dto, req.user);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.remove(id, req.user);
  }

  @Post(':id/submit')
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.submitForApproval(id, req.user, dto.notes);
  }

  @Post(':id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.review(id, req.user, dto.notes);
  }

  @Post(':id/approve')
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.approve(id, req.user, dto.notes);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.reject(id, req.user, dto.notes);
  }

  @Post(':id/return')
  returnForRevision(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: BudgetActionDto,
    @Request() req: any,
  ) {
    return this.service.returnForRevision(id, req.user, dto.notes);
  }

  @Post(':id/close')
  close(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.close(id, req.user);
  }

  @Get(':id/summary')
  summary(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.computeSummary(id, req.user);
  }

  @Get(':id/history')
  history(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.getHistory(id, req.user);
  }
}
