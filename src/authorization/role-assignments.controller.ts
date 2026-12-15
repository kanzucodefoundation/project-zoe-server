import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { RoleAssignmentsService } from './role-assignments.service';
import {
  CreateRoleAssignmentDto,
  RoleAssignmentQueryDto,
} from './dto/role-assignment.dto';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Authorization')
@Controller('api/role-assignments')
export class RoleAssignmentsController {
  constructor(private readonly service: RoleAssignmentsService) {}

  @Get()
  find(@Query() query: RoleAssignmentQueryDto) {
    if (query.userId !== undefined) {
      return this.service.getRolesForUser(query.userId);
    }
    if (query.groupId !== undefined) {
      return this.service.getUsersForGroup(query.groupId);
    }
    // No filter — tenant-scoped list handled by getRolesForUser / getUsersForGroup
    // Return empty to avoid an unfiltered full-table scan; callers should supply a param
    return [];
  }

  @Post()
  assign(@Body() dto: CreateRoleAssignmentDto, @Request() req: any) {
    return this.service.assign(dto, req.user);
  }

  @Delete(':id')
  revoke(@Param('id', ParseIntPipe) id: number, @Request() req: any) {
    return this.service.revoke(id, req.user);
  }
}
