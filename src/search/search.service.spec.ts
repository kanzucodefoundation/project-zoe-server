import { Brackets, In } from 'typeorm';
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';
import { TenantContextInterceptor } from '../interceptors/tenant-context.interceptor';
import Contact from '../crm/entities/contact.entity';

describe('SearchService — VIEW_GROUP scoping', () => {
  const user = { id: 100, contactId: 10 };
  let service: SearchService;
  let authorization: { getGroupIdsByPermission: jest.Mock };
  let groupRepo: { find: jest.Mock };
  let contactQb: any;

  beforeEach(() => {
    contactQb = { getMany: jest.fn().mockResolvedValue([]) };
    for (const method of [
      'leftJoinAndSelect',
      'leftJoin',
      'where',
      'andWhere',
      'take',
    ]) {
      contactQb[method] = jest.fn().mockReturnValue(contactQb);
    }
    groupRepo = { find: jest.fn().mockResolvedValue([]) };
    const connection: any = {
      getRepository: (entity: any) =>
        entity === Contact
          ? { createQueryBuilder: () => contactQb }
          : groupRepo,
    };
    authorization = { getGroupIdsByPermission: jest.fn() };
    service = new SearchService(connection, authorization as any);
  });

  it('limits group results to groups where the user holds VIEW_GROUP', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([1, 2]);

    await service.search('hope', 'groups', 20, user);

    expect(authorization.getGroupIdsByPermission).toHaveBeenCalledWith(
      user,
      'VIEW_GROUP',
    );
    expect(groupRepo.find.mock.calls[0][0].where.id).toEqual(In([1, 2]));
  });

  it('returns no groups when the user can view none', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([]);

    const result = await service.search('hope', 'groups', 20, user);

    expect(result.groups).toEqual([]);
    expect(groupRepo.find).not.toHaveBeenCalled();
  });

  it('filters contacts by membership in the viewable groups', async () => {
    authorization.getGroupIdsByPermission.mockResolvedValue([1, 2]);

    await service.search('hope', 'contacts', 20, user);

    expect(authorization.getGroupIdsByPermission).toHaveBeenCalledWith(
      user,
      'VIEW_GROUP',
    );
    expect(contactQb.andWhere).toHaveBeenCalledWith(
      'membership.groupId IN (:...groupIds)',
      { groupIds: [1, 2] },
    );
    // The name/email alternatives must be grouped, or AND binds only to the last.
    expect(contactQb.where).toHaveBeenCalledWith(expect.any(Brackets));
  });

  it('sets the tenant context that permission checks require', () => {
    expect(
      Reflect.getMetadata(INTERCEPTORS_METADATA, SearchController),
    ).toContain(TenantContextInterceptor);
  });
});
