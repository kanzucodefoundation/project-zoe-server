import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { UserApiKeyService } from './user-api-key.service';
import { GroupsService } from '../groups/services/groups.service';

describe('Users Controller', () => {
  let controller: UsersController;

  const mockUsersService = {
    createUser: jest.fn((dto) => {
      return {
        id: dto.contactId,
        fullName: 'Herbert Otim',
        avatar: 'http://avatar.com/1',
        ...dto,
      };
    }),
    findOne: jest.fn((id) => {
      return {
        id: id,
        username: 'janedoe@test.com',
        fullName: 'Jane Doe',
        contactId: Date.now(),
        contact: {
          id: Date.now(),
          name: 'Jane Doe',
        },
        avatar: 'http://avatar.com/2',
        roles: ['USER_VIEW', 'DASHBOARD', 'CRM_VIEW'],
        isActive: false,
      };
    }),
    findUsersInGroup: jest.fn((groupId, user) => {
      return [
        {
          id: 1,
          username: 'memberone@test.com',
          fullName: 'Member One',
          contactId: 1,
          contact: {
            id: 1,
            name: 'Member One',
          },
          avatar: null,
          roles: ['USER_VIEW'],
          isActive: true,
        },
      ];
    }),
  };

  const mockApiKeyService = {
    list: jest.fn().mockResolvedValue([]),
    issue: jest.fn(),
    revoke: jest.fn(),
  };

  const mockGroupsService = {
    getGroupsByMembership: jest.fn().mockResolvedValue([]),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [UsersService, UserApiKeyService, GroupsService],
    })
      .overrideProvider(UsersService)
      .useValue(mockUsersService)
      .overrideProvider(UserApiKeyService)
      .useValue(mockApiKeyService)
      .overrideProvider(GroupsService)
      .useValue(mockGroupsService)
      .compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should create and register a user account', async () => {
    const userDto = {
      contactId: Math.floor(Math.random() * 100),
      username: 'htest@email.com',
      password: 'RarePassString.123',
      roles: ['TestUser', 'User'],
      isActive: true,
    };
    const result = await controller.create(userDto);

    expect(result).toEqual({
      ...userDto,
      id: expect.any(Number),
      fullName: expect.any(String),
      avatar: expect.any(String),
    });
  });

  it('should view the details of a user', async () => {
    const id = Date.now();
    const usr = {
      username: expect.any(String),
      fullName: expect.any(String),
      contactId: expect.any(Number),
      contact: {
        id: expect.any(Number),
        name: expect.any(String),
      },
      avatar: expect.any(String),
      roles: expect.any(Array),
      isActive: expect.any(Boolean),
    };

    const result = await controller.findOne(id);

    expect(result).toEqual({
      id: id,
      ...usr,
    });
    result.roles.forEach((it) => {
      expect(it).toEqual(expect.any(String));
    });
  });

  it('should list the users belonging to a location group', async () => {
    const groupId = 42;
    const rawRequest = { user: { id: 1 }, headers: {} };

    const result = await controller.findByLocationGroup(groupId, rawRequest);

    expect(mockUsersService.findUsersInGroup).toHaveBeenCalledWith(
      groupId,
      rawRequest.user,
    );
    expect(result).toHaveLength(1);
    result.forEach((it) => {
      expect(it).toMatchObject({
        id: expect.any(Number),
        username: expect.any(String),
        fullName: expect.any(String),
        contactId: expect.any(Number),
        roles: expect.any(Array),
        isActive: expect.any(Boolean),
      });
    });
  });
});
