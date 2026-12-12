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
   *  - SENIOR_APPROVED requires a prior APPROVED entry.
   *  - DISBURSED requires SENIOR_APPROVED when the config has a seniorApproverUserId
   *    and the amount meets the threshold (or no threshold is set). Otherwise requires APPROVED.
   *  - REJECTED / RETURNED_FOR_REVISION are always permitted (checker judgement).
   *
   * @param context.groupId  Required for the DISBURSED senior-approval gate.
   * @param context.amount   The requisition amount; used to evaluate the senior-approver threshold.
   */
  async canAdvance(
    tenantId: number,
    entityType: MakerCheckerEntityType,
    entityId: number,
    toAction: MakerCheckerAction,
    context?: { groupId?: number; amount?: number },
  ): Promise<{ allowed: boolean; reason?: string }> {
    if (
      toAction === MakerCheckerAction.REJECTED ||
      toAction === MakerCheckerAction.RETURNED_FOR_REVISION
    ) {
      return { allowed: true };
    }

    const history = await this.getHistory(tenantId, entityType, entityId);
    const actions = new Set(history.map((h) => h.action));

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
      const lastSubmitted = [...history]
        .reverse()
        .find((h) => h.action === MakerCheckerAction.SUBMITTED);
      const lastReviewed = [...history]
        .reverse()
        .find((h) => h.action === MakerCheckerAction.REVIEWED);
      if (
        !lastReviewed ||
        !lastSubmitted ||
        lastReviewed.createdAt <= lastSubmitted.createdAt
      ) {
        return {
          allowed: false,
          reason:
            'Entity must be reviewed after the most recent submission before it can be approved.',
        };
      }
      return { allowed: true };
    }

    if (toAction === MakerCheckerAction.SENIOR_APPROVED) {
      if (!actions.has(MakerCheckerAction.APPROVED)) {
        return {
          allowed: false,
          reason: 'Entity must be approved before senior approval.',
        };
      }
      return { allowed: true };
    }

    if (toAction === MakerCheckerAction.DISBURSED) {
      if (context?.groupId) {
        const config = await this.getConfig(
          tenantId,
          context.groupId,
          entityType,
        );
        if (config?.seniorApproverUserId) {
          const aboveThreshold =
            config.seniorApproverMinAmount === null ||
            config.seniorApproverMinAmount === undefined ||
            (context.amount !== undefined &&
              context.amount >= Number(config.seniorApproverMinAmount));
          if (aboveThreshold) {
            if (!actions.has(MakerCheckerAction.SENIOR_APPROVED)) {
              return {
                allowed: false,
                reason:
                  'Senior approval is required before this requisition can be disbursed.',
              };
            }
            return { allowed: true };
          }
        }
      }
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
    context?: { groupId?: number; amount?: number },
  ): Promise<void> {
    const result = await this.canAdvance(
      tenantId,
      entityType,
      entityId,
      toAction,
      context,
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
    seniorApproverUserId?: number | null,
    seniorApproverMinAmount?: number | null,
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
    config.seniorApproverUserId = seniorApproverUserId ?? null;
    config.seniorApproverMinAmount = seniorApproverMinAmount ?? null;
    config.updatedById = performedById;
    config.updatedByName = performedByName;

    return this.configRepo.save(config);
  }
}
