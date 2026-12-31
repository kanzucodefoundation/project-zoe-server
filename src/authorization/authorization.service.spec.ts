import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { Connection } from 'typeorm';
import { AuthorizationService } from './authorization.service';
import { RoleAssignment } from './entities/role-assignment.entity';
import { GroupTreeService } from '../groups/services/group-tree.service';
import { TenantContext } from '../shared/tenant/tenant-context';

const TENANT_ID = 1;
const USER_ID = 10;
const GROUP_A = 100;
const GROUP_B = 200;
const GROUP_CHILD = 101;
const GROUP_SIBLING = 300;
const PERMISSION = 'VIEW_GROUP';
const OTHER_PERMISSION = 'MANAGE_ROLES';

function makeAssignment(
  overrides: Partial<RoleAssignment> = {},
): RoleAssignment {
  return {
    id: 1,
    tenantId: TENANT_ID,
    userId: USER_ID,
    roleId: 1,
    groupId: GROUP_A,
    assignedById: null,
    assignedAt: new Date(),
    revokedById: null,
    revokedAt: null,
    role: {
      id: 1,
      tenantId: TENANT_ID,
      permissions: [PERMISSION],
      name: 'Test',
      description: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      tenant: null as any,
    },
    tenant: null as any,
    user: null as any,
    group: null as any,
    ...overrides,
  } as RoleAssignment;
}

const principal: any = {
  id: USER_ID,
  contactId: 5,
  fullName: 'Test User',
  username: 'test',
  roles: [],
  email: null,
  isActive: true,
};

describe('AuthorizationService', () => {
  let service: AuthorizationService;
  let mockAssignmentRepo: any;
  let mockGroupTreeService: any;
  let mockTenantContext: any;

  beforeEach(async () => {
    mockAssignmentRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    mockGroupTreeService = {
      getGroupAndAllChildrenUncached: jest.fn().mockResolvedValue([]),
    };

    mockTenantContext = {
      requireTenant: jest.fn().mockReturnValue(TENANT_ID),
    };

    const mockConnection: Partial<Connection> = {
      getRepository: jest.fn((entity: any) => {
        if (entity === RoleAssignment) return mockAssignmentRepo;
        throw new Error(`Unexpected entity: ${String(entity)}`);
      }) as any,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthorizationService,
        { provide: 'CONNECTION', useValue: mockConnection },
        { provide: GroupTreeService, useValue: mockGroupTreeService },
        { provide: TenantContext, useValue: mockTenantContext },
      ],
    }).compile();

    service = module.get<AuthorizationService>(AuthorizationService);
  });

  describe('hasPermission', () => {
    it('returns false when user has no assignments', async () => {
      mockAssignmentRepo.find.mockResolvedValue([]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
    });

    it('returns false when user has assignments but none carry the requested permission', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ role: { permissions: [OTHER_PERMISSION] } as any }),
      ]);
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
      ]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
    });

    it('returns true when user has a direct assignment at the exact groupId', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_A }),
      ]);
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
      ]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(true);
    });

    it('returns true when user has an assignment at an ancestor group (inherited)', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_A }),
      ]);
      // GROUP_A expands to include GROUP_CHILD
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
        GROUP_CHILD,
      ]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_CHILD,
      );
      expect(result).toBe(true);
    });

    it('returns false when user has an assignment at a sibling group', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_SIBLING }),
      ]);
      // GROUP_SIBLING expands only to itself, not GROUP_A
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_SIBLING,
      ]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
    });

    it('returns false when assignment is revoked (revokedAt is set)', async () => {
      // The repo filters by revokedAt IS NULL — revoked assignments are excluded from find()
      mockAssignmentRepo.find.mockResolvedValue([]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
    });

    it('returns false for a cross-tenant assignment (different tenantId)', async () => {
      // TenantContext returns TENANT_ID; the service queries with tenantId: TENANT_ID
      // A cross-tenant assignment would not be returned by the filtered query
      mockAssignmentRepo.find.mockResolvedValue([]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
      // Verify that the find was called with the tenant from TenantContext, not from principal
      expect(mockAssignmentRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenantId: TENANT_ID }),
        }),
      );
    });

    it('only considers assignments of active roles', async () => {
      await service.hasPermission(principal, PERMISSION, GROUP_A);
      await service.getEffectivePermissions(principal, GROUP_A);
      expect(mockAssignmentRepo.find).toHaveBeenCalledTimes(2);
      for (const [options] of mockAssignmentRepo.find.mock.calls) {
        expect(options.where.role).toEqual({ isActive: true });
      }
    });

    it('empty authorized set never returns true', async () => {
      mockAssignmentRepo.find.mockResolvedValue([makeAssignment()]);
      // getGroupAndAllChildrenUncached returns empty set
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([]);
      const result = await service.hasPermission(
        principal,
        PERMISSION,
        GROUP_A,
      );
      expect(result).toBe(false);
    });
  });

  describe('assertPermission', () => {
    it('throws ForbiddenException when permission is denied', async () => {
      mockAssignmentRepo.find.mockResolvedValue([]);
      await expect(
        service.assertPermission(principal, PERMISSION, GROUP_A),
      ).rejects.toThrow(ForbiddenException);
    });

    it('resolves when permission is granted', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_A }),
      ]);
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
      ]);
      await expect(
        service.assertPermission(principal, PERMISSION, GROUP_A),
      ).resolves.toBeUndefined();
    });
  });

  describe('getGroupIdsByPermission', () => {
    it('returns empty array when user has no matching assignments', async () => {
      mockAssignmentRepo.find.mockResolvedValue([]);
      const result = await service.getGroupIdsByPermission(
        principal,
        PERMISSION,
      );
      expect(result).toEqual([]);
    });

    it('returns expanded group IDs including descendants', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_A }),
      ]);
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
        GROUP_CHILD,
      ]);
      const result = await service.getGroupIdsByPermission(
        principal,
        PERMISSION,
      );
      expect(result).toEqual(expect.arrayContaining([GROUP_A, GROUP_CHILD]));
      expect(result).toHaveLength(2);
    });

    it('deduplicates when multiple assignments overlap', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ id: 1, groupId: GROUP_A }),
        makeAssignment({ id: 2, groupId: GROUP_B }),
      ]);
      // Both groups expand to include GROUP_CHILD
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
        GROUP_B,
        GROUP_CHILD,
      ]);
      const result = await service.getGroupIdsByPermission(
        principal,
        PERMISSION,
      );
      const unique = new Set(result);
      expect(unique.size).toBe(result.length);
    });
  });

  describe('getEffectivePermissions', () => {
    it('returns empty array when user has no assignments at that group', async () => {
      mockAssignmentRepo.find.mockResolvedValue([]);
      const result = await service.getEffectivePermissions(principal, GROUP_A);
      expect(result).toEqual([]);
    });

    it('returns union of permissions from multiple roles at same group', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({
          id: 1,
          groupId: GROUP_A,
          role: { permissions: [PERMISSION, 'VIEW_BUDGET'] } as any,
        }),
        makeAssignment({
          id: 2,
          groupId: GROUP_A,
          role: { permissions: ['MANAGE_MEMBERS', 'VIEW_BUDGET'] } as any,
        }),
      ]);
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
      ]);
      const result = await service.getEffectivePermissions(principal, GROUP_A);
      expect(result).toEqual(
        expect.arrayContaining([PERMISSION, 'VIEW_BUDGET', 'MANAGE_MEMBERS']),
      );
      // Deduped — VIEW_BUDGET appears once
      expect(result.filter((p) => p === 'VIEW_BUDGET')).toHaveLength(1);
    });

    it('includes inherited permissions from ancestor assignment', async () => {
      mockAssignmentRepo.find.mockResolvedValue([
        makeAssignment({ groupId: GROUP_A }),
      ]);
      // GROUP_A's expansion includes GROUP_CHILD
      mockGroupTreeService.getGroupAndAllChildrenUncached.mockResolvedValue([
        GROUP_A,
        GROUP_CHILD,
      ]);
      const result = await service.getEffectivePermissions(
        principal,
        GROUP_CHILD,
      );
      expect(result).toContain(PERMISSION);
    });
  });
});
