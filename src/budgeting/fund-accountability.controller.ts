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
import { FundAccountabilityService } from './fund-accountability.service';
import {
  AccountabilityActionDto,
  AddUnplannedLineItemDto,
  CreateAccountabilityDto,
  SearchAccountabilityDto,
  UpdateAccountabilityDto,
} from './dto/accountability.dto';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Budgeting')
@Controller('api/budgeting/accountabilities')
export class FundAccountabilityController {
  constructor(private readonly service: FundAccountabilityService) {}

  @Get()
  findAll(@Query() query: SearchAccountabilityDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.findOneForUser(id, req.user);
  }

  @Post()
  create(@Body() dto: CreateAccountabilityDto, @Request() req: any) {
    return this.service.create(dto, req.user);
  }

  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateAccountabilityDto,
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
    @Body() dto: AccountabilityActionDto,
    @Request() req: any,
  ) {
    return this.service.submitForApproval(id, req.user, dto.notes);
  }

  @Post(':id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountabilityActionDto,
    @Request() req: any,
  ) {
    return this.service.review(id, req.user, dto.notes);
  }

  @Post(':id/approve')
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountabilityActionDto,
    @Request() req: any,
  ) {
    return this.service.approve(id, req.user, dto.notes);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountabilityActionDto,
    @Request() req: any,
  ) {
    return this.service.reject(id, req.user, dto.notes);
  }

  @Post(':id/return')
  returnForRevision(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AccountabilityActionDto,
    @Request() req: any,
  ) {
    return this.service.returnForRevision(id, req.user, dto.notes);
  }

  @Post(':id/close')
  close(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.close(id, req.user);
  }

  @Get(':id/balance')
  balance(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.getClosingBalance(id, req.user);
  }

  @Get(':id/history')
  history(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.getHistory(id, req.user);
  }

  @Post(':id/line-items/unplanned')
  addUnplanned(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AddUnplannedLineItemDto,
    @Request() req: any,
  ) {
    return this.service.addUnplannedLineItem(id, dto, req.user);
  }

  @Delete(':id/line-items/:lineItemId')
  removeUnplanned(
    @Param('id', ParseIntPipe) id: number,
    @Param('lineItemId', ParseIntPipe) lineItemId: number,
    @Request() req: any,
  ) {
    return this.service.removeUnplannedLineItem(id, lineItemId, req.user);
  }
}
