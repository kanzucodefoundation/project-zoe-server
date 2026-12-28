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
import { FundRequisitionService } from './fund-requisition.service';
import {
  CreateRequisitionDto,
  DisburseRequisitionDto,
  RequisitionActionDto,
  SearchRequisitionDto,
  UpdateRequisitionDto,
} from './dto/requisition.dto';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Budgeting')
@Controller('api/budgeting/requisitions')
export class FundRequisitionController {
  constructor(private readonly service: FundRequisitionService) {}

  @Get()
  findAll(@Query() query: SearchRequisitionDto, @Request() req: any) {
    return this.service.findAll(query, req.user);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.findOneForUser(id, req.user);
  }

  @Post()
  create(@Body() dto: CreateRequisitionDto, @Request() req: any) {
    return this.service.create(dto, req.user);
  }

  @Put(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateRequisitionDto,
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
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.submitForApproval(id, req.user, dto.notes);
  }

  @Post(':id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.review(id, req.user, dto.notes);
  }

  @Post(':id/approve')
  approve(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.approve(id, req.user, dto.notes);
  }

  @Post(':id/reject')
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.reject(id, req.user, dto.notes);
  }

  @Post(':id/return')
  returnForRevision(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.returnForRevision(id, req.user, dto.notes);
  }

  @Post(':id/senior-approve')
  seniorApprove(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RequisitionActionDto,
    @Request() req: any,
  ) {
    return this.service.seniorApprove(id, req.user, dto.notes);
  }

  @Post(':id/disburse')
  disburse(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: DisburseRequisitionDto,
    @Request() req: any,
  ) {
    return this.service.disburse(id, dto, req.user);
  }

  @Get(':id/history')
  history(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.getHistory(id, req.user);
  }
}
