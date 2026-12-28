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
    const connection: any = {
      getRepository: (entity: any) =>
        entity === Role ? roleRepo : assignmentRepo,
    };

    service = new RolesService(
      connection,
      { record: jest.fn().mockResolvedValue(undefined) } as any,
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
