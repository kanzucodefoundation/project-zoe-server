import { In } from 'typeorm';
import { DashboardService } from './dashboard.service';
import { ReportSubmission } from '../reports/entities/report.submission.entity';
import { Report } from '../reports/entities/report.entity';
import Group from '../groups/entities/group.entity';

describe('DashboardService — Sunday service summary scoping', () => {
  const user = { id: 100, contactId: 10 };
  let service: DashboardService;
  let authorization: { getGroupIdsByPermission: jest.Mock };
  let submissionRepo: { find: jest.Mock; createQueryBuilder: jest.Mock };
  let childrenOf: Record<number, number[]>;

  beforeEach(() => {
    childrenOf = {};
    const qb: any = {
      getRawMany: jest.fn().mockResolvedValue([]),
      getRawOne: jest.fn().mockResolvedValue(undefined),
    };
    for (const method of [
      'innerJoin',
      'select',
      'addSelect',
      'where',
      'andWhere',
      'groupBy',
      'orderBy',
      'limit',
    ]) {
      qb[method] = jest.fn().mockReturnValue(qb);
    }
    submissionRepo = {
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue(qb),
    };
    const reportRepo = { findOne: jest.fn().mockResolvedValue({ id: 7 }) };
    const groupRepo = {
      find: jest.fn(({ where }: any) =>
        Promise.resolve(
          (childrenOf[where.parentId] ?? []).map((id) => ({ id })),
        ),
      ),
    };
    const connection: any = {
      getRepository: (entity: any) => {
        if (entity === ReportSubmission) return submissionRepo;
        if (entity === Report) return reportRepo;
        if (entity === Group) return groupRepo;
        return {};
      },
    };
    authorization = { getGroupIdsByPermission: jest.fn() };
    service = new DashboardService(connection, authorization as any, {} as any);
  });

  const queriedGroups = () => submissionRepo.find.mock.calls[0][0].where.group;

  it('scopes submissions to the groups where the user holds VIEW_GROUP', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([1, 2]);

    await service.getSundayServiceSummary(user, 'month');

    expect(authorization.getGroupIdsByPermission).toHaveBeenCalledWith(
      user,
      'VIEW_GROUP',
    );
    expect(queriedGroups()).toEqual({ id: In([1, 2]) });
  });

  it('matches no submissions when the user can view no groups', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([]);

    await service.getSundayServiceSummary(user, 'month');

    expect(queriedGroups()).toEqual({ id: In([]) });
    expect(submissionRepo.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('matches no submissions when the selected group is not viewable', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([1, 2]);

    await service.getSundayServiceSummary(user, 'month', 99);

    expect(queriedGroups()).toEqual({ id: In([]) });
  });

  it('narrows to the selected group and its viewable descendants', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([1, 2, 3, 4]);
    childrenOf = { 2: [3], 3: [5] };

    await service.getSundayServiceSummary(user, 'month', 2);

    expect(queriedGroups()).toEqual({ id: In([2, 3]) });
  });
});
