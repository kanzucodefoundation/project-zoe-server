import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Query,
  Request,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { MakerCheckerService } from './maker-checker.service';
import {
  GetMakerCheckerConfigDto,
  UpsertMakerCheckerConfigDto,
} from './dto/maker-checker-config.dto';
import { AuditLogService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { TenantContext } from '../shared/tenant/tenant-context';
import { GroupPermissionsService } from '../groups/services/group-permissions.service';

@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@ApiTags('Maker-Checker')
@Controller('api/maker-checker')
export class MakerCheckerController {
  constructor(
    private readonly service: MakerCheckerService,
    private readonly auditLog: AuditLogService,
    private readonly tenantContext: TenantContext,
    private readonly groupPermissions: GroupPermissionsService,
  ) {}

  @Get('config')
  getConfig(@Query() query: GetMakerCheckerConfigDto) {
    const tenantId = this.tenantContext.requireTenant();
    return this.service.getConfig(tenantId, query.groupId, query.entityType);
  }

  @Post('config')
  async upsertConfig(
    @Body() dto: UpsertMakerCheckerConfigDto,
    @Request() req: any,
  ) {
    const tenantId = this.tenantContext.requireTenant();
    const user = req.user;
    const userName = user?.name ?? user?.username ?? 'system';

    const hasPermission = await this.groupPermissions.hasPermissionForGroup(
      user,
      dto.groupId,
    );
    if (!hasPermission) {
      throw new ForbiddenException(
        'You do not have permission to configure the approval workflow for this group.',
      );
    }

    const existing = await this.service.getConfig(
      tenantId,
      dto.groupId,
      dto.entityType,
    );

    const saved = await this.service.upsertConfig(
      tenantId,
      dto.groupId,
      dto.entityType,
      dto.reviewerUserId,
      dto.approverUserId,
      dto.currency,
      user?.id,
      userName,
      dto.seniorApproverUserId ?? null,
      dto.seniorApproverMinAmount ?? null,
    );

    if (!existing) {
      await this.auditLog.record({
        tenantId,
        entityType: 'MakerCheckerConfig',
        entityId: saved.id,
        action: AuditAction.CREATED,
        newValue: {
          groupId: saved.groupId,
          entityType: saved.entityType,
          reviewerUserId: saved.reviewerUserId,
          approverUserId: saved.approverUserId,
          currency: saved.currency,
          seniorApproverUserId: saved.seniorApproverUserId,
          seniorApproverMinAmount: saved.seniorApproverMinAmount,
        },
        performedById: user?.id,
        performedByName: userName,
      });
    } else {
      const fieldsToCheck: Array<keyof typeof dto> = [
        'reviewerUserId',
        'approverUserId',
        'currency',
        'seniorApproverUserId',
        'seniorApproverMinAmount',
      ];
      for (const field of fieldsToCheck) {
        if (dto[field] !== existing[field as keyof typeof existing]) {
          await this.auditLog.record({
            tenantId,
            entityType: 'MakerCheckerConfig',
            entityId: saved.id,
            action: AuditAction.UPDATED,
            field: field as string,
            previousValue: existing[field as keyof typeof existing],
            newValue: dto[field],
            performedById: user?.id,
            performedByName: userName,
          });
        }
      }
    }

    return saved;
  }
}
