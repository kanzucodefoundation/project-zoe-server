import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectConnection } from '@nestjs/typeorm';
import { Connection, LessThan, Repository } from 'typeorm';
import Notification from './entities/notification.entity';

const NOTIFICATION_RETENTION_DAYS = 90;

// Kept out of NotificationsService: that service depends on the
// request-scoped 'CONNECTION' provider, and @nestjs/schedule does not
// register cron jobs on request-scoped providers. Spans all tenants, so it
// intentionally bypasses TenantContext.
@Injectable()
export class NotificationsCleanupService {
  private readonly logger = new Logger(NotificationsCleanupService.name);
  private readonly notificationRepository: Repository<Notification>;

  constructor(@InjectConnection() connection: Connection) {
    this.notificationRepository = connection.getRepository(Notification);
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async deleteOldNotifications(): Promise<{ deleted: number }> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - NOTIFICATION_RETENTION_DAYS);
    const result = await this.notificationRepository.delete({
      createdAt: LessThan(cutoff),
      isRead: true,
    });
    this.logger.log(
      `Deleted ${
        result.affected ?? 0
      } notifications older than ${NOTIFICATION_RETENTION_DAYS} days`,
    );
    return { deleted: result.affected ?? 0 };
  }
}
