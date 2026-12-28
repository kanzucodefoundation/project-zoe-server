import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Connection, IsNull, Repository } from 'typeorm';
import { UserDto } from '../auth/dto/user.dto';
import { RoleAssignment } from './entities/role-assignment.entity';
import { GroupTreeService } from '../groups/services/group-tree.service';
import { TenantContext } from '../shared/tenant/tenant-context';

@Injectable()
export class AuthorizationService {
  private readonly assignmentRepo: Repository<RoleAssignment>;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly groupTreeService: GroupTreeService,
    private readonly tenantContext: TenantContext,
  ) {
    this.assignmentRepo = connection.getRepository(RoleAssignment);
  }

  async hasPermission(
    principal: UserDto,
    permission: string,
    groupId: number,
  ): Promise<boolean> {
    const tenantId = this.tenantContext.requireTenant();

    const assignments = await this.assignmentRepo.find({
      where: { userId: principal.id, tenantId, revokedAt: IsNull() },
      relations: ['role'],
    });

    const matchingAssignments = assignments.filter((a) =>
      a.role.permissions.includes(permission),
    );

    if (matchingAssignments.length === 0) return false;

    for (const assignment of matchingAssignments) {
      const expandedIds = await this.groupTreeService.getGroupAndAllChildren([
        assignment.groupId,
      ]);
      if (expandedIds.includes(groupId)) return true;
    }

    return false;
  }

  async assertPermission(
    principal: UserDto,
    permission: string,
    groupId: number,
  ): Promise<void> {
    const allowed = await this.hasPermission(principal, permission, groupId);
    if (!allowed) {
      throw new ForbiddenException(
        `Permission '${permission}' denied for group ${groupId}`,
      );
    }
  }

  async getGroupIdsByPermission(
    principal: UserDto,
    permission: string,
  ): Promise<number[]> {
    const tenantId = this.tenantContext.requireTenant();

    const assignments = await this.assignmentRepo.find({
      where: { userId: principal.id, tenantId, revokedAt: IsNull() },
      relations: ['role'],
    });

    const matchingGroupIds = assignments
      .filter((a) => a.role.permissions.includes(permission))
      .map((a) => a.groupId);

    if (matchingGroupIds.length === 0) return [];

    const expandedIds =
      await this.groupTreeService.getGroupAndAllChildren(matchingGroupIds);

    return [...new Set(expandedIds)];
  }

  async getEffectivePermissions(
    principal: UserDto,
    groupId: number,
  ): Promise<string[]> {
    const tenantId = this.tenantContext.requireTenant();

    const assignments = await this.assignmentRepo.find({
      where: { userId: principal.id, tenantId, revokedAt: IsNull() },
      relations: ['role'],
    });

    const permissions = new Set<string>();

    for (const assignment of assignments) {
      const expandedIds = await this.groupTreeService.getGroupAndAllChildren([
        assignment.groupId,
      ]);
      if (expandedIds.includes(groupId)) {
        for (const perm of assignment.role.permissions) {
          permissions.add(perm);
        }
      }
    }

    return Array.from(permissions);
  }
}
