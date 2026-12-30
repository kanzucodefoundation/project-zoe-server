import { ForbiddenException } from '@nestjs/common';
import { MakerCheckerController } from './maker-checker.controller';
import { MakerCheckerEntityType } from './enums/maker-checker.enum';

describe('MakerCheckerController', () => {
  const user = { id: 7, username: 'pastor' };
  const dto = {
    groupId: 5,
    entityType: Object.values(MakerCheckerEntityType)[0],
    reviewerUserId: 2,
    approverUserId: 3,
    currency: 'UGX',
  };

  let service: { getConfig: jest.Mock; upsertConfig: jest.Mock };
  let auditLog: { record: jest.Mock };
  let authorization: { assertPermission: jest.Mock };
  let controller: MakerCheckerController;

  beforeEach(() => {
    service = {
      getConfig: jest.fn().mockResolvedValue(null),
      upsertConfig: jest.fn().mockResolvedValue({ id: 1, ...dto }),
    };
    auditLog = { record: jest.fn() };
    authorization = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
    };
    controller = new MakerCheckerController(
      service as any,
      auditLog as any,
      { requireTenant: () => 1 } as any,
      authorization as any,
    );
  });

  it('requires MANAGE_GROUP and writes nothing when denied', async () => {
    authorization.assertPermission.mockRejectedValueOnce(
      new ForbiddenException(),
    );

    await expect(controller.upsertConfig(dto, { user })).rejects.toThrow(
      ForbiddenException,
    );
    expect(authorization.assertPermission).toHaveBeenCalledWith(
      user,
      'MANAGE_GROUP',
      5,
    );
    expect(service.upsertConfig).not.toHaveBeenCalled();
    expect(auditLog.record).not.toHaveBeenCalled();
  });

  it('saves and audits the config when allowed', async () => {
    const saved = await controller.upsertConfig(dto, { user });

    expect(saved).toEqual({ id: 1, ...dto });
    expect(service.upsertConfig).toHaveBeenCalledTimes(1);
    expect(auditLog.record).toHaveBeenCalledTimes(1);
  });
});
