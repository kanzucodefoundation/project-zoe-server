import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Connection, IsNull, Repository } from 'typeorm';
import { Role } from './entities/role.entity';
import { RoleAssignment } from './entities/role-assignment.entity';
import { ALL_PERMISSIONS, PERMISSIONS } from './authorization.constants';
import { AuthorizationService } from './authorization.service';
import { AuditLogService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { TenantContext } from '../shared/tenant/tenant-context';
import { UserDto } from '../auth/dto/user.dto';
import { Tenant } from '../tenants/entities/tenant.entity';

@Injectable()
export class RolesService {
  private readonly roleRepo: Repository<Role>;
  private readonly assignmentRepo: Repository<RoleAssignment>;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly auditLogService: AuditLogService,
    private readonly tenantContext: TenantContext,
    private readonly authorization: AuthorizationService,
  ) {
    this.roleRepo = connection.getRepository(Role);
    this.assignmentRepo = connection.getRepository(RoleAssignment);
  }

  // Roles belong to the whole tenant rather than to a group, so holding
  // MANAGE_ROLES at any group is enough.
  private async assertCanManageRoles(principal: UserDto): Promise<void> {
    const groupIds = await this.authorization.getGroupIdsByPermission(
      principal,
      PERMISSIONS.MANAGE_ROLES.key,
    );
    if (groupIds.length === 0) {
      throw new ForbiddenException(
        `Permission '${PERMISSIONS.MANAGE_ROLES.key}' is required to change roles`,
      );
    }
  }

  async findAll(): Promise<Role[]> {
    const tenantId = this.tenantContext.requireTenant();
    return this.roleRepo.find({ where: { tenantId } });
  }

  async findOne(id: number): Promise<Role> {
    const tenantId = this.tenantContext.requireTenant();
    const role = await this.roleRepo.findOne({ where: { id, tenantId } });
    if (!role) throw new NotFoundException(`Role ${id} not found`);
    return role;
  }

  async create(
    dto: { name: string; description?: string; permissions: string[] },
    performedBy: UserDto,
  ): Promise<Role> {
    await this.assertCanManageRoles(performedBy);
    const tenantId = this.tenantContext.requireTenant();

    const invalid = dto.permissions.filter(
      (p) => !(ALL_PERMISSIONS as string[]).includes(p),
    );
    if (invalid.length > 0) {
      throw new BadRequestException(
        `Unknown permissions: ${invalid.join(', ')}`,
      );
    }

    const role = this.roleRepo.create({
      tenantId,
      tenant: { id: tenantId } as Tenant,
      name: dto.name,
      description: dto.description ?? null,
      permissions: dto.permissions,
    });

    const saved = await this.roleRepo.save(role);

    await this.auditLogService.record({
      tenantId,
      entityType: 'Role',
      entityId: saved.id,
      action: AuditAction.CREATED,
      performedById: performedBy.id,
      performedByName: performedBy.fullName,
    });

    return saved;
  }

  async update(
    id: number,
    dto: { name?: string; description?: string; permissions?: string[] },
    performedBy: UserDto,
  ): Promise<Role> {
    await this.assertCanManageRoles(performedBy);
    const role = await this.findOne(id);
    const tenantId = this.tenantContext.requireTenant();

    if (dto.permissions !== undefined) {
      const invalid = dto.permissions.filter(
        (p) => !(ALL_PERMISSIONS as string[]).includes(p),
      );
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Unknown permissions: ${invalid.join(', ')}`,
        );
      }
      role.permissions = dto.permissions;
    }
    if (dto.name !== undefined) role.name = dto.name;
    if (dto.description !== undefined)
      role.description = dto.description ?? null;

    const saved = await this.roleRepo.save(role);

    await this.auditLogService.record({
      tenantId,
      entityType: 'Role',
      entityId: saved.id,
      action: AuditAction.UPDATED,
      performedById: performedBy.id,
      performedByName: performedBy.fullName,
    });

    return saved;
  }

  async remove(id: number, performedBy: UserDto): Promise<void> {
    await this.assertCanManageRoles(performedBy);
    const role = await this.findOne(id);
    const tenantId = this.tenantContext.requireTenant();

    if (role.permissions.includes(PERMISSIONS.MANAGE_ROLES.key)) {
      const otherAssignments = await this.assignmentRepo.find({
        where: { tenantId, revokedAt: IsNull() },
        relations: ['role'],
      });

      const otherManageRolesExists = otherAssignments
        .filter((a) => a.roleId !== id)
        .some((a) => a.role.permissions.includes(PERMISSIONS.MANAGE_ROLES.key));

      if (!otherManageRolesExists) {
        throw new BadRequestException(
          'Cannot delete the last role with MANAGE_ROLES — the tenant would be locked out',
        );
      }
    }

    await this.roleRepo.remove(role);

    await this.auditLogService.record({
      tenantId,
      entityType: 'Role',
      entityId: id,
      action: AuditAction.DELETED,
      performedById: performedBy.id,
      performedByName: performedBy.fullName,
    });
  }
}
