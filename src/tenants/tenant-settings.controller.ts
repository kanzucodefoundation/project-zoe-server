import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Put,
  Query,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SentryInterceptor } from '../utils/sentry.interceptor';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { RequirePermissions } from '../auth/decorators/permissions.decorator';
import { appPermissions } from '../auth/constants';
import { TenantSettingsService } from './tenant-settings.service';
import { UpsertSettingDto } from './dto/upsert-setting.dto';

// Permission note: all current settings are finance-related, so we gate on
// FINANCE_VIEW/FINANCE_EDIT. When settings for other modules are added,
// consider a dedicated SETTINGS permission or per-module gating.
@UseInterceptors(SentryInterceptor, TenantContextInterceptor)
@UseGuards(PermissionsGuard)
@ApiTags('Settings')
@Controller('api/settings')
export class TenantSettingsController {
  constructor(private readonly settingsService: TenantSettingsService) {}

  @Get()
  @RequirePermissions(appPermissions.roleFinanceView)
  list(@Query('module') module?: string) {
    return this.settingsService.list(module);
  }

  @Put(':name')
  @RequirePermissions(appPermissions.roleFinanceEdit)
  upsert(@Param('name') name: string, @Body() dto: UpsertSettingDto) {
    return this.settingsService.upsert(name, dto.value, {
      description: dto.description,
      module: dto.module,
    });
  }

  @Delete(':name')
  @RequirePermissions(appPermissions.roleFinanceEdit)
  delete(@Param('name') name: string) {
    return this.settingsService.delete(name);
  }
}
