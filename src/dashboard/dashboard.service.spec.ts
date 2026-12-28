import { DashboardService } from './dashboard.service';
import { ReportSubmission } from '../reports/entities/report.submission.entity';
import { Report } from '../reports/entities/report.entity';
import Group from '../groups/entities/group.entity';

describe('DashboardService.getSundayServiceSummary group scoping', () => {
  const user = { id: 1, contactId: 1 };
  // FOB 10 -> locations 11 and 12; location 20 is elsewhere
  const children: Record<number, number[]> = { 10: [11, 12] };
  const pgaByGroup: Record<number, number> = { 11: 100, 12: 50, 20: 900 };

  const buildService = (ledGroupIds: number[]) => {
    const queryBuilder: any = {
      getRawMany: jest.fn().mockResolvedValue([]),
      getRawOne: jest.fn().mockResolvedValue(undefined),
    };
    [
      'innerJoin',
      'select',
      'addSelect',
      'where',
      'andWhere',
      'groupBy',
      'orderBy',
      'limit',
    ].forEach((method) => {
      queryBuilder[method] = jest.fn().mockReturnValue(queryBuilder);
    });

    // Like the database, returns every submission when no group filter is given
    const submissionRepo = {
      find: jest.fn(({ where }) => {
        const ids: number[] | undefined = where.group?.id?.value;
        return Promise.resolve(
          Object.entries(pgaByGroup)
            .filter(([id]) => !ids || ids.includes(Number(id)))
            .map(([id, pga]) => ({
              id: Number(id),
              reportingPeriod: '2026-12-27',
              group: { id: Number(id), name: `Location ${id}` },
              submissionData: [
                { reportField: { name: 'pga' }, fieldValue: String(pga) },
              ],
            })),
        );
      }),
      createQueryBuilder: jest.fn(() => queryBuilder),
    };
    const repositories = new Map<any, any>([
      [ReportSubmission, submissionRepo],
      [Report, { find: jest.fn().mockResolvedValue([{ id: 6 }]) }],
      [
        Group,
        {
          find: jest.fn(({ where }) =>
            Promise.resolve(
              (children[where.parentId] ?? []).map((id) => ({ id })),
            ),
          ),
        },
      ],
    ]);

    return new DashboardService(
      { getRepository: (entity: any) => repositories.get(entity) ?? {} } as any,
      { getUserGroupIds: jest.fn().mockResolvedValue(ledGroupIds) } as any,
      { requireTenant: () => 1 } as any,
    );
  };

  it('returns no numbers to a user who leads no groups', async () => {
    const result = await buildService([]).getSundayServiceSummary(user);
    expect(result.metrics.summary.totalAttendance).toBe(0);
    expect(result.recentSubmissions).toEqual([]);
    expect(result.totalSubmissions).toBe(0);
  });

  it('returns no numbers for a selected group the user does not lead', async () => {
    const result = await buildService([11]).getSundayServiceSummary(
      user,
      'month',
      20,
    );
    expect(result.metrics.summary.totalAttendance).toBe(0);
    expect(result.recentSubmissions).toEqual([]);
  });

  it('limits a location leader to that location', async () => {
    const result = await buildService([11]).getSundayServiceSummary(user);
    expect(result.metrics.summary.totalAttendance).toBe(100);
  });

  it('includes the locations under a parent group the user leads', async () => {
    const service = buildService([10, 11, 12]);
    const all = await service.getSundayServiceSummary(user);
    expect(all.metrics.summary.totalAttendance).toBe(150);
    const selected = await service.getSundayServiceSummary(user, 'month', 10);
    expect(selected.metrics.summary.totalAttendance).toBe(150);
  });
});
