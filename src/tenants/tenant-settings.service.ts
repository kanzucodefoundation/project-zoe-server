import { Injectable, Inject } from '@nestjs/common';
import { Connection, Repository } from 'typeorm';
import { TenantContext } from 'src/shared/tenant/tenant-context';
import { TenantSetting } from './entities/tenant-setting.entity';
import { SETTING_DEFAULTS } from './constants/tenant-setting-keys';

@Injectable()
export class TenantSettingsService {
  private readonly repo: Repository<TenantSetting>;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly tenantContext: TenantContext,
  ) {
    this.repo = connection.getRepository(TenantSetting);
  }

  async get(name: string): Promise<string | null> {
    const tenantId = this.tenantContext.requireTenant();
    const row = await this.repo.findOne({ where: { tenantId, name } });
    return row?.value ?? null;
  }

  async getNumber(name: string): Promise<number | null> {
    const val = await this.get(name);
    if (val === null) return null;
    const n = Number(val);
    return isNaN(n) ? null : n;
  }

  async list(module?: string): Promise<TenantSetting[]> {
    const tenantId = this.tenantContext.requireTenant();
    const where: any = { tenantId };
    if (module) where.module = module;
    return this.repo.find({ where, order: { name: 'ASC' } });
  }

  async upsert(
    name: string,
    value: string,
    meta?: { description?: string; module?: string },
  ): Promise<TenantSetting> {
    const tenantId = this.tenantContext.requireTenant();
    const defaults: { description?: string; module?: string } =
      SETTING_DEFAULTS[name] ?? {};

    let row = await this.repo.findOne({ where: { tenantId, name } });
    if (!row) {
      row = this.repo.create({
        tenantId,
        name,
        module: meta?.module ?? defaults.module ?? null,
        description: meta?.description ?? defaults.description ?? null,
      });
    } else {
      if (meta?.description !== undefined) row.description = meta.description;
      if (meta?.module !== undefined) row.module = meta.module;
    }
    row.value = value;
    return this.repo.save(row);
  }

  async delete(name: string): Promise<void> {
    const tenantId = this.tenantContext.requireTenant();
    await this.repo.delete({ tenantId, name });
  }
}
