import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { GroupsService } from './groups.service';
import { AuthorizationService } from '../../authorization/authorization.service';
import { GoogleService } from '../../vendor/google.service';
import { AppLogger } from '../../utils/app-logger.service';
import { TenantContext } from '../../shared/tenant/tenant-context';
import { AfricasTalkingService } from '../../vendor/africas-talking.service';
import Group from '../entities/group.entity';
import GroupMembership from '../entities/groupMembership.entity';
import GroupEvent from '../../events/entities/event.entity';
import GroupCategory from '../entities/groupCategory.entity';
import Phone from '../../crm/entities/phone.entity';
import { FellowshipSchedule } from '../../attendance/entities/fellowship-schedule.entity';

let tenantAwareGroupRepoForTest: any;
jest.mock('../../shared/repository/tenant-aware.repository', () => ({
  TenantAwareRepository: jest
    .fn()
    .mockImplementation(() => tenantAwareGroupRepoForTest),
}));

describe('GroupsService', () => {
  let service: GroupsService;
  let mockRepositories: any;
  let mockDataSource: any;
  let mockAuthorization: any;
  let mockGoogleService: Partial<GoogleService>;
  let mockAfricasTalkingService: Partial<AfricasTalkingService>;
  let mockTenantContext: Partial<TenantContext>;
  let mockTenantAwareGroupRepo: any;
  let mockTreeRepo: any;

  beforeEach(async () => {
    mockRepositories = {
      group: {
        find: jest.fn(),
        findOne: jest.fn(),
        count: jest.fn(),
        createQueryBuilder: jest.fn(),
      },
      membership: {
        find: jest.fn(),
        count: jest.fn(),
        createQueryBuilder: jest.fn(),
      },
      event: {
        find: jest.fn(),
      },
      category: {
        find: jest.fn(),
        findOne: jest.fn(),
      },
      phone: {},
      fellowshipSchedule: {
        save: jest.fn(),
        create: jest.fn((data) => data),
      },
    };

    mockTreeRepo = { save: jest.fn(), delete: jest.fn(), find: jest.fn() };
    mockDataSource = {
      getRepository: jest.fn((entity: any) => {
        if (entity === Group) return mockRepositories.group;
        if (entity === GroupMembership) return mockRepositories.membership;
        if (entity === GroupEvent) return mockRepositories.event;
        if (entity === GroupCategory) return mockRepositories.category;
        if (entity === Phone) return mockRepositories.phone;
        if (entity === FellowshipSchedule)
          return mockRepositories.fellowshipSchedule;
        return {};
      }),
      getTreeRepository: jest.fn(() => mockTreeRepo),
    };

    mockAuthorization = {
      getGroupIdsByPermission: jest.fn().mockResolvedValue([]),
      hasPermission: jest.fn().mockResolvedValue(false),
      assertPermission: jest.fn().mockResolvedValue(undefined),
    };

    mockGoogleService = { getPlaceDetails: jest.fn() };
    mockAfricasTalkingService = {
      normalizePhoneNumber: jest.fn((v: string) => v),
      sendBulkSms: jest.fn(),
    };
    mockTenantContext = {
      requireTenant: jest.fn().mockReturnValue(1),
      tenantId: 1,
    } as any;

    mockTenantAwareGroupRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
    };
    tenantAwareGroupRepoForTest = mockTenantAwareGroupRepo;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GroupsService,
        {
          provide: getDataSourceToken(),
          useValue: mockDataSource,
        },
        { provide: AuthorizationService, useValue: mockAuthorization },
        { provide: GoogleService, useValue: mockGoogleService },
        {
          provide: AppLogger,
          useValue: {
            createContextLogger: jest.fn(() => ({
              business: jest.fn(),
              security: jest.fn(),
              error: jest.fn(),
              startTracking: jest.fn(() => ({})),
              endTracking: jest.fn(),
            })),
          },
        },
        { provide: TenantContext, useValue: mockTenantContext },
        { provide: AfricasTalkingService, useValue: mockAfricasTalkingService },
      ],
    }).compile();

    service = module.get<GroupsService>(GroupsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('getGroupMembers', () => {
    it('throws when the user lacks permission for the group', async () => {
      mockAuthorization.assertPermission.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await expect(service.getGroupMembers(1, { id: 1 })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('returns paginated members mapped to a simple shape', async () => {
      const membershipQb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            contact: {
              id: 10,
              person: { firstName: 'Ann', lastName: 'Otim' },
              emails: [],
            },
            role: 'Member',
            joinedAt: new Date('2024-01-01'),
          },
        ]),
      };
      mockRepositories.membership.createQueryBuilder.mockReturnValue(
        membershipQb,
      );
      mockRepositories.membership.count.mockResolvedValue(1);

      const result = await service.getGroupMembers(1, { id: 1 }, 20, 0);

      expect(membershipQb.skip).toHaveBeenCalledWith(0);
      expect(membershipQb.take).toHaveBeenCalledWith(20);
      expect(result).toEqual({
        members: [
          {
            id: 10,
            fullName: 'Ann Otim',
            role: 'Member',
            joinedAt: new Date('2024-01-01'),
          },
        ],
        total: 1,
        limit: 20,
        offset: 0,
      });
    });

    it('falls back to email when the contact has no person record', async () => {
      const membershipQb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            contact: {
              id: 11,
              person: null,
              emails: [{ value: 'noone@test.com' }],
            },
            role: 'Member',
            joinedAt: new Date('2024-01-01'),
          },
        ]),
      };
      mockRepositories.membership.createQueryBuilder.mockReturnValue(
        membershipQb,
      );
      mockRepositories.membership.count.mockResolvedValue(1);

      const result = await service.getGroupMembers(1, { id: 1 });

      expect(result.members[0].fullName).toBe('noone@test.com');
    });
  });

  describe('getGroupSmsInfo', () => {
    it('throws when the user lacks permission for the group', async () => {
      mockAuthorization.assertPermission.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await expect(service.getGroupSmsInfo(1, { id: 1 })).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('counts members with and without a phone number', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { contact: { phones: [{ value: '0700000000' }] } },
        { contact: { phones: [] } },
        { contact: { phones: undefined } },
      ]);

      const result = await service.getGroupSmsInfo(1, { id: 1 });

      expect(result).toEqual({
        totalMembers: 3,
        membersWithPhone: 1,
        membersWithoutPhone: 2,
      });
    });
  });

  describe('sendGroupSms', () => {
    const user = { id: 1 };

    it('throws NotFoundException when the group does not exist', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce(null);

      await expect(service.sendGroupSms(1, 'hello', user)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws when the user lacks permission for the group', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({
        id: 1,
        name: 'Group A',
      });
      mockAuthorization.assertPermission.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await expect(service.sendGroupSms(1, 'hello', user)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('rejects an empty message', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({
        id: 1,
        name: 'Group A',
      });

      await expect(service.sendGroupSms(1, '   ', user)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a group with no active members', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({
        id: 1,
        name: 'Group A',
      });
      mockRepositories.membership.find.mockResolvedValueOnce([]);

      await expect(service.sendGroupSms(1, 'hello', user)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('skips members with no valid phone number and sends to the rest', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({
        id: 1,
        name: 'Group A',
      });
      mockRepositories.membership.find.mockResolvedValueOnce([
        {
          contactId: 1,
          contact: { phones: [{ isPrimary: true, value: '0700000001' }] },
        },
        { contactId: 2, contact: { phones: [] } },
      ]);
      (
        mockAfricasTalkingService.normalizePhoneNumber as jest.Mock
      ).mockReturnValueOnce('+256700000001');
      (mockAfricasTalkingService.sendBulkSms as jest.Mock).mockResolvedValue({
        success: true,
        sentCount: 1,
        failedCount: 0,
      });

      const result = await service.sendGroupSms(1, 'hello', user);

      expect(mockAfricasTalkingService.sendBulkSms).toHaveBeenCalledWith(
        ['+256700000001'],
        'hello',
      );
      expect(result).toEqual({
        success: true,
        sentCount: 1,
        totalMembers: 2,
        skippedCount: 1,
      });
    });

    it('throws when every phone number fails to normalize', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({
        id: 1,
        name: 'Group A',
      });
      mockRepositories.membership.find.mockResolvedValueOnce([
        {
          contactId: 1,
          contact: { phones: [{ isPrimary: true, value: 'bad-number' }] },
        },
      ]);
      (
        mockAfricasTalkingService.normalizePhoneNumber as jest.Mock
      ).mockReturnValueOnce(null);

      await expect(service.sendGroupSms(1, 'hello', user)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('getContactLocationGroup', () => {
    const requestingUser = { id: 1 };

    it('returns null when the contact has no location group, without checking permissions', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([]);

      const result = await service.getContactLocationGroup(5, requestingUser);

      expect(result).toBeNull();
      expect(mockAuthorization.assertPermission).not.toHaveBeenCalled();
      expect(mockTenantAwareGroupRepo.findOne).not.toHaveBeenCalled();
    });

    it('throws when the requesting user lacks permission for the resolved location group', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { groupId: 3, group: { category: { purpose: 'location' } } },
      ]);
      mockAuthorization.assertPermission.mockRejectedValueOnce(
        new ForbiddenException(),
      );

      await expect(
        service.getContactLocationGroup(5, requestingUser),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        requestingUser,
        'VIEW_GROUP',
        3,
      );
      expect(mockTenantAwareGroupRepo.findOne).not.toHaveBeenCalled();
    });

    it('returns the id/name of the resolved location group when the user has access', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { groupId: 3, group: { category: { purpose: 'location' } } },
      ]);
      mockTenantAwareGroupRepo.findOne.mockResolvedValueOnce({
        id: 3,
        name: 'Downtown',
      });

      const result = await service.getContactLocationGroup(5, requestingUser);

      expect(result).toEqual({ id: 3, name: 'Downtown' });
      expect(mockTenantAwareGroupRepo.findOne).toHaveBeenCalledWith({
        where: { id: 3 },
        select: ['id', 'name'],
      });
    });
  });

  describe('findAll — sameLocation scoping', () => {
    it("scopes purpose-filtered groups to the requesting user's own location", async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { groupId: 2, group: { category: { purpose: 'location' } } },
      ]);
      mockTenantAwareGroupRepo.find
        .mockResolvedValueOnce([{ id: 20 }, { id: 21 }])
        .mockResolvedValueOnce([]);
      const purposeQb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      mockRepositories.group.createQueryBuilder.mockReturnValue(purposeQb);

      await service.findAll(
        { purpose: 'Fellowship', sameLocation: true } as any,
        { contactId: 7 },
      );

      expect(mockRepositories.membership.find).toHaveBeenCalledWith(
        expect.objectContaining({ where: { contactId: 7, isActive: true } }),
      );
      expect(purposeQb.andWhere).toHaveBeenCalledWith(
        'group.id IN (:...accessibleGroupIds)',
        { accessibleGroupIds: [2, 20, 21] },
      );
    });

    it('returns an empty array when the requesting user has no location group', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([]);

      const result = await service.findAll(
        { purpose: 'Fellowship', sameLocation: true } as any,
        { contactId: 7 },
      );

      expect(result).toEqual([]);
      expect(mockRepositories.group.createQueryBuilder).not.toHaveBeenCalled();
    });
  });

  describe('permission checks', () => {
    const user = { id: 1, contactId: 7 };
    const denied = () =>
      mockAuthorization.assertPermission.mockRejectedValueOnce(
        new ForbiddenException(),
      );

    it('findAll returns nothing, without querying groups, when VIEW_GROUP is held nowhere', async () => {
      expect(await service.findAll({} as any, user)).toEqual([]);
      expect(mockAuthorization.getGroupIdsByPermission).toHaveBeenCalledWith(
        user,
        'VIEW_GROUP',
      );
      expect(mockRepositories.group.find).not.toHaveBeenCalled();
    });

    it('findAll limits the tree to VIEW_GROUP groups, treating orphans as roots', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValueOnce([5, 6]);
      mockRepositories.group.find.mockResolvedValueOnce([
        { id: 5, parentId: 1 },
        { id: 6, parentId: 5 },
      ]);

      const tree = await service.findAll({} as any, user);

      expect(
        mockRepositories.group.find.mock.calls[0][0].where.id.value,
      ).toEqual([5, 6]);
      expect(tree).toHaveLength(1);
      expect(tree[0].id).toBe(5);
      expect(tree[0].children[0].id).toBe(6);
    });

    it('getDrillDownGroups only returns groups under VIEW_CHILD_GROUPS', async () => {
      mockAuthorization.getGroupIdsByPermission.mockResolvedValueOnce([2]);
      mockRepositories.group.find.mockResolvedValueOnce([{ id: 2 }, { id: 3 }]);
      mockRepositories.group.count.mockResolvedValue(0);
      mockRepositories.membership.count.mockResolvedValue(0);

      const result = await service.getDrillDownGroups(null, undefined, user);

      expect(mockAuthorization.getGroupIdsByPermission).toHaveBeenCalledWith(
        user,
        'VIEW_CHILD_GROUPS',
      );
      expect(result.groups.map((g: any) => g.id)).toEqual([2]);
    });

    it.each(['combo', 'getMyGroups'])(
      '%s is scoped by VIEW_GROUP',
      async (method) => {
        const result =
          method === 'combo'
            ? await service.combo({} as any, user)
            : await service.getMyGroups(user);

        expect(result).toEqual([]);
        expect(mockAuthorization.getGroupIdsByPermission).toHaveBeenCalledWith(
          user,
          'VIEW_GROUP',
        );
      },
    );

    it('findOne checks VIEW_GROUP with a numeric ID even when given a string', async () => {
      mockRepositories.group.findOne.mockResolvedValueOnce({ id: 4 });

      await service.findOne('4' as any, false, user);

      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        user,
        'VIEW_GROUP',
        4,
      );
    });

    it.each([true, false])(
      'findOne sets canEditGroup from MANAGE_GROUP (%s)',
      async (canManage) => {
        mockRepositories.group.findOne.mockResolvedValueOnce({ id: 4 });
        mockRepositories.group.find.mockResolvedValue([]);
        mockRepositories.event.find.mockResolvedValue([]);
        mockRepositories.membership.find.mockResolvedValue([]);
        mockAuthorization.hasPermission.mockResolvedValueOnce(canManage);

        const result = await service.findOne(4, true, user);

        expect(result.canEditGroup).toBe(canManage);
        expect(mockAuthorization.hasPermission).toHaveBeenCalledWith(
          user,
          'MANAGE_GROUP',
          4,
        );
      },
    );

    it('create requires MANAGE_GROUP on the parent and saves nothing when denied', async () => {
      denied();

      await expect(
        service.create({ name: 'MC', parentId: 9 } as any, user),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        user,
        'MANAGE_GROUP',
        9,
      );
      expect(mockTreeRepo.save).not.toHaveBeenCalled();
    });

    it('update requires MANAGE_GROUP and writes nothing when denied', async () => {
      denied();

      await expect(
        service.update({ id: 9, name: 'MC' } as any, user),
      ).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        user,
        'MANAGE_GROUP',
        9,
      );
      expect(mockRepositories.group.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('remove requires MANAGE_GROUP and deletes nothing when denied', async () => {
      denied();

      await expect(service.remove(9, user)).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        user,
        'MANAGE_GROUP',
        9,
      );
      expect(mockTreeRepo.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['getGroupMembers', 'MANAGE_MEMBERS'],
      ['getGroupSmsInfo', 'MANAGE_GROUP'],
      ['sendGroupSms', 'MANAGE_GROUP'],
    ])('%s requires %s', async (method, permission) => {
      denied();
      mockRepositories.group.findOne.mockResolvedValue({ id: 9 });
      const call =
        method === 'sendGroupSms'
          ? service.sendGroupSms(9, 'hello', user)
          : (service as any)[method](9, user);

      await expect(call).rejects.toThrow(ForbiddenException);
      expect(mockAuthorization.assertPermission).toHaveBeenCalledWith(
        user,
        permission,
        9,
      );
    });
  });

  describe('getContactLocationGroup — location lookup', () => {
    it('prefers a direct location membership over an earlier fellowship one', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { groupId: 1, group: { category: { purpose: 'fellowship' } } },
        { groupId: 8, group: { category: { purpose: 'location' } } },
      ]);
      mockTenantAwareGroupRepo.findOne.mockResolvedValueOnce({
        id: 8,
        name: 'Home',
      });

      expect(await service.getContactLocationGroup(5, { id: 1 })).toEqual({
        id: 8,
        name: 'Home',
      });
    });

    it('walks up from a fellowship to its location ancestor', async () => {
      mockRepositories.membership.find.mockResolvedValueOnce([
        { groupId: 30, group: { category: { purpose: 'fellowship' } } },
      ]);
      mockTenantAwareGroupRepo.findOne
        .mockResolvedValueOnce({
          id: 30,
          parentId: 20,
          category: { purpose: 'fellowship' },
        })
        .mockResolvedValueOnce({
          id: 20,
          parentId: null,
          category: { purpose: 'location' },
        })
        .mockResolvedValueOnce({ id: 20, name: 'Downtown' });

      expect(await service.getContactLocationGroup(5, { id: 1 })).toEqual({
        id: 20,
        name: 'Downtown',
      });
    });
  });
});
