import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Connection, Repository } from 'typeorm';
import { MakerCheckerLog } from './entities/maker-checker-log.entity';
import { MakerCheckerConfig } from './entities/maker-checker-config.entity';
import {
  MakerCheckerAction,
  MakerCheckerEntityType,
} from './enums/maker-checker.enum';
import { Tenant } from '../tenants/entities/tenant.entity';

export interface RecordActionParams {
  tenantId: number;
  entityType: MakerCheckerEntityType;
  entityId: number;
  action: MakerCheckerAction;
  level: number;
  performedById: number;
  performedByName: string;
  notes?: string;
}

@Injectable()
export class MakerCheckerService {
  private readonly logRepo: Repository<MakerCheckerLog>;
  private readonly configRepo: Repository<MakerCheckerConfig>;
  private readonly logger = new Logger(MakerCheckerService.name);

  constructor(@Inject('CONNECTION') connection: Connection) {
    this.logRepo = connection.getRepository(MakerCheckerLog);
    this.configRepo = connection.getRepository(MakerCheckerConfig);
  }

  async recordAction(params: RecordActionParams): Promise<MakerCheckerLog> {
    const entry = new MakerCheckerLog();
    entry.tenant = { id: params.tenantId } as Tenant;
    entry.entityType = params.entityType;
    entry.entityId = params.entityId;
    entry.action = params.action;
    entry.level = params.level;
    entry.performedById = params.performedById;
    entry.performedByName = params.performedByName;
    entry.notes = params.notes ?? null;
    return this.logRepo.save(entry);
  }

  async getHistory(
    tenantId: number,
    entityType: MakerCheckerEntityType,
    entityId: number,
  ): Promise<MakerCheckerLog[]> {
    return this.logRepo.find({
      where: { tenant: { id: tenantId }, entityType, entityId },
      order: { createdAt: 'ASC' },
    });
  }

  /**
   * Checks whether an entity may advance to the requested next action.
   *
   * Rules:
   *  - REVIEWED requires a prior SUBMITTED entry (level 1).
   *  - APPROVED requires a prior REVIEWED entry (level 2).
   *  - DISBURSED requires a prior APPROVED entry (level 3).
   *  - REJECTED / RETURNED_FOR_REVISION are always permitted (checker judgement).
   *  - A REJECTED or RETURNED_FOR_REVISION entry resets the cycle: only log
   *    entries recorded AFTER the most recent blocking action count toward
   *    satisfying prior-level requirements.
   */
  async canAdvance(
    tenantId: number,
    entityType: MakerCheckerEntityType,
    entityId: number,
    toAction: MakerCheckerAction,
  ): Promise<{ allowed: boolean; reason?: string }> {
    if (
      toAction === MakerCheckerAction.REJECTED ||
      toAction === MakerCheckerAction.RETURNED_FOR_REVISION
    ) {
      return { allowed: true };
    }

    const history = await this.getHistory(tenantId, entityType, entityId);

    const blockingActions = [
      MakerCheckerAction.REJECTED,
      MakerCheckerAction.RETURNED_FOR_REVISION,
    ];
    const lastBlockIndex = history.reduce(
      (acc, h, i) => (blockingActions.includes(h.action) ? i : acc),
      -1,
    );
    const effectiveHistory =
      lastBlockIndex >= 0 ? history.slice(lastBlockIndex + 1) : history;
    const actions = new Set(effectiveHistory.map((h) => h.action));

    if (toAction === MakerCheckerAction.REVIEWED) {
      if (!actions.has(MakerCheckerAction.SUBMITTED)) {
        return {
          allowed: false,
          reason: 'Entity must be submitted before it can be reviewed.',
        };
      }
      return { allowed: true };
    }

    if (toAction === MakerCheckerAction.APPROVED) {
      if (!actions.has(MakerCheckerAction.REVIEWED)) {
        return {
          allowed: false,
          reason: 'Entity must be reviewed before it can be approved.',
        };
      }
      return { allowed: true };
    }

    if (toAction === MakerCheckerAction.DISBURSED) {
      if (!actions.has(MakerCheckerAction.APPROVED)) {
        return {
          allowed: false,
          reason: 'Entity must be approved before it can be disbursed.',
        };
      }
      return { allowed: true };
    }

    return { allowed: true };
  }

  async assertCanAdvance(
    tenantId: number,
    entityType: MakerCheckerEntityType,
    entityId: number,
    toAction: MakerCheckerAction,
  ): Promise<void> {
    const result = await this.canAdvance(
      tenantId,
      entityType,
      entityId,
      toAction,
    );
    if (!result.allowed) {
      throw new BadRequestException(result.reason);
    }
  }

  async getConfig(
    tenantId: number,
    groupId: number,
    entityType: MakerCheckerEntityType,
  ): Promise<MakerCheckerConfig | null> {
    return this.configRepo.findOne({
      where: { tenant: { id: tenantId }, groupId, entityType },
    });
  }

  async upsertConfig(
    tenantId: number,
    groupId: number,
    entityType: MakerCheckerEntityType,
    reviewerUserId: number,
    approverUserId: number,
    currency: string,
    performedById: number,
    performedByName: string,
  ): Promise<MakerCheckerConfig> {
    let config = await this.getConfig(tenantId, groupId, entityType);

    if (!config) {
      config = new MakerCheckerConfig();
      config.tenant = { id: tenantId } as Tenant;
      config.groupId = groupId;
      config.entityType = entityType;
      config.createdById = performedById;
      config.createdByName = performedByName;
    }

    config.reviewerUserId = reviewerUserId;
    config.approverUserId = approverUserId;
    config.currency = currency;
    config.updatedById = performedById;
    config.updatedByName = performedByName;

    return this.configRepo.save(config);
  }
}
