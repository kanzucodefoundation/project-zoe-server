import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { getConnectionToken } from '@nestjs/typeorm';
import { Connection } from 'typeorm';
import { NotificationsCleanupService } from './notifications-cleanup.service';

describe('NotificationsCleanupService', () => {
  let module: TestingModule;
  let service: NotificationsCleanupService;
  let mockNotificationRepo: { delete: jest.Mock };

  beforeEach(async () => {
    mockNotificationRepo = { delete: jest.fn() };
    const mockConnection: Pick<Connection, 'getRepository'> = {
      getRepository: jest.fn().mockReturnValue(mockNotificationRepo),
    };

    module = await Test.createTestingModule({
      imports: [ScheduleModule.forRoot()],
      providers: [
        NotificationsCleanupService,
        { provide: getConnectionToken(), useValue: mockConnection },
      ],
    }).compile();
    // init() runs the schedule explorer, which is what registers @Cron jobs.
    await module.init();

    service = module.get(NotificationsCleanupService);
  });

  afterEach(async () => {
    await module.close();
    jest.restoreAllMocks();
  });

  describe('scheduling', () => {
    // Guards the original bug: the job was declared on a request-scoped
    // provider and silently never registered.
    it('registers the cleanup as a cron job', () => {
      const jobs = module.get(SchedulerRegistry).getCronJobs();

      expect(jobs.size).toBe(1);
      expect([...jobs.values()][0].running).toBe(true);
    });
  });

  describe('deleteOldNotifications', () => {
    it('deletes notifications older than the retention window', async () => {
      mockNotificationRepo.delete.mockResolvedValue({ affected: 7 });

      const result = await service.deleteOldNotifications();

      expect(mockNotificationRepo.delete).toHaveBeenCalledTimes(1);
      const callArg = mockNotificationRepo.delete.mock.calls[0][0];
      expect(callArg.createdAt.type).toBe('lessThan');
      expect(callArg.isRead).toBe(true);
      expect(result).toEqual({ deleted: 7 });
    });

    it('computes the cutoff as ~90 days before now', async () => {
      mockNotificationRepo.delete.mockResolvedValue({ affected: 0 });

      const before = Date.now();
      await service.deleteOldNotifications();
      const after = Date.now();

      const cutoff: Date =
        mockNotificationRepo.delete.mock.calls[0][0].createdAt.value;

      const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
      expect(cutoff.getTime()).toBeGreaterThanOrEqual(
        before - NINETY_DAYS_MS - 1000,
      );
      expect(cutoff.getTime()).toBeLessThanOrEqual(
        after - NINETY_DAYS_MS + 1000,
      );
    });

    it('is not scoped to a tenant or user', async () => {
      mockNotificationRepo.delete.mockResolvedValue({ affected: 1 });

      await service.deleteOldNotifications();

      const callArg = mockNotificationRepo.delete.mock.calls[0][0];
      expect(Object.keys(callArg)).toEqual(['createdAt', 'isRead']);
    });

    it('returns 0 deleted when affected is null', async () => {
      mockNotificationRepo.delete.mockResolvedValue({ affected: null });

      const result = await service.deleteOldNotifications();

      expect(result).toEqual({ deleted: 0 });
    });

    it('logs the number of deleted notifications', async () => {
      const logSpy = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      mockNotificationRepo.delete.mockResolvedValue({ affected: 5 });

      await service.deleteOldNotifications();

      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining('Deleted 5 notifications older than 90 days'),
      );
    });
  });
});
