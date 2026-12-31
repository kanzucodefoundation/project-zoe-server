import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RolesService } from './roles.service';
import { RoleAssignmentsService } from './role-assignments.service';
import { Role } from './entities/role.entity';

const principal: any = { id: 10, fullName: 'Test User' };

describe('RolesService', () => {
  let service: RolesService;
  let roleRepo: any;
  let assignmentRepo: any;
  let authorization: any;
  let auditLog: any;

  beforeEach(() => {
    roleRepo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({
        id: 6,
        name: 'FOB Finance Admin',
        permissions: ['VIEW_FINANCE'],
      }),
      create: jest.fn((entity: any) => entity),
      save: jest.fn((entity: any) => Promise.resolve({ ...entity, id: 6 })),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    assignmentRepo = { find: jest.fn().mockResolvedValue([]) };
    authorization = {
      getGroupIdsByPermission: jest.fn().mockResolvedValue([67]),
    };
    auditLog = { record: jest.fn().mockResolvedValue(undefined) };
    const connection: any = {
      getRepository: (entity: any) =>
        entity === Role ? roleRepo : assignmentRepo,
    };

    service = new RolesService(
      connection,
      auditLog,
      { requireTenant: () => 1 } as any,
      authorization,
    );
  });

  const changes: Array<[string, () => Promise<any>]> = [
    [
      'create',
      () =>
        service.create(
          { name: 'New', permissions: ['VIEW_FINANCE'] },
          principal,
        ),
    ],
    [
      'update',
      () => service.update(6, { permissions: ['APPROVE_BUDGET'] }, principal),
    ],
    ['remove', () => service.remove(6, principal)],
  ];

  it.each(changes)(
    '%s is refused without MANAGE_ROLES and changes nothing',
    async (_name, call) => {
      authorization.getGroupIdsByPermission.mockResolvedValue([]);

      await expect(call()).rejects.toThrow(ForbiddenException);

      expect(roleRepo.save).not.toHaveBeenCalled();
      expect(roleRepo.remove).not.toHaveBeenCalled();
    },
  );

  it.each(changes)('%s is allowed with MANAGE_ROLES', async (_name, call) => {
    await call();

    expect(authorization.getGroupIdsByPermission).toHaveBeenCalledWith(
      principal,
      'MANAGE_ROLES',
    );
  });

  it('still rejects unknown permissions', async () => {
    await expect(
      service.update(6, { permissions: ['NOT_REAL'] }, principal),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates roles as active', async () => {
    const role = await service.create(
      { name: 'New', permissions: ['VIEW_FINANCE'] },
      principal,
    );
    expect(role.isActive).toBe(true);
  });

  it.each([
    [true, false],
    [false, true],
  ])('changes isActive from %s to %s and audits it', async (from, to) => {
    roleRepo.findOne.mockResolvedValue({
      id: 6,
      permissions: ['VIEW_FINANCE'],
      isActive: from,
    });

    const role = await service.update(6, { isActive: to }, principal);

    expect(role.isActive).toBe(to);
    expect(auditLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        field: 'isActive',
        previousValue: from,
        newValue: to,
      }),
    );
  });

  describe('with a role that has MANAGE_ROLES', () => {
    const lockouts: Array<[string, () => Promise<any>]> = [
      ['deactivate', () => service.update(6, { isActive: false }, principal)],
      [
        'deactivate while dropping MANAGE_ROLES',
        () =>
          service.update(6, { isActive: false, permissions: [] }, principal),
      ],
      ['delete', () => service.remove(6, principal)],
    ];

    beforeEach(() => {
      roleRepo.findOne.mockResolvedValue({
        id: 6,
        permissions: ['MANAGE_ROLES'],
        isActive: true,
      });
    });

    it.each(lockouts)('refuses to %s the last one', async (_name, call) => {
      await expect(call()).rejects.toThrow(BadRequestException);
      expect(roleRepo.save).not.toHaveBeenCalled();
      expect(roleRepo.remove).not.toHaveBeenCalled();
      expect(assignmentRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ role: { isActive: true } }),
        }),
      );
    });

    it.each(lockouts)('can %s when another remains', async (_name, call) => {
      assignmentRepo.find.mockResolvedValue([
        { roleId: 7, role: { permissions: ['MANAGE_ROLES'] } },
      ]);
      await expect(call()).resolves.not.toThrow();
    });
  });

  it('lists roles without MANAGE_ROLES, for the assignment picker', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([]);
    await expect(service.findAll()).resolves.toEqual([]);
  });
});

describe('RoleAssignmentsService user fields', () => {
  it('never selects private user fields', async () => {
    const repo = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue({ id: 1 }),
    };
    const service = new RoleAssignmentsService(
      { getRepository: () => repo } as any,
      {} as any,
      { requireTenant: () => 1 } as any,
      {} as any,
    );

    await service.getUsersForGroup(114);
    await service.findOne(1);

    for (const [options] of [
      repo.find.mock.calls[0],
      repo.findOne.mock.calls[0],
    ]) {
      expect(Object.keys(options.select.user).sort()).toEqual([
        'contactId',
        'id',
        'isActive',
        'username',
      ]);
    }
  });
});

describe('RoleAssignmentsService inactive roles', () => {
  it('refuses to assign an inactive role', async () => {
    const repo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, isActive: false }),
      save: jest.fn(),
    };
    const service = new RoleAssignmentsService(
      { getRepository: () => repo } as any,
      {} as any,
      { requireTenant: () => 1 } as any,
      {} as any,
    );

    await expect(
      service.assign({ userId: 1, roleId: 1, groupId: 1 }, principal),
    ).rejects.toThrow('inactive');
    expect(repo.save).not.toHaveBeenCalled();
  });
});
