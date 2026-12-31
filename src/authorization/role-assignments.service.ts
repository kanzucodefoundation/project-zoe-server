import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Connection, IsNull, Repository } from 'typeorm';
import { RoleAssignment } from './entities/role-assignment.entity';
import { Role } from './entities/role.entity';
import { PERMISSIONS } from './authorization.constants';
import { AuditLogService } from '../audit/audit.service';
import { AuditAction } from '../audit/entities/audit-log.entity';
import { TenantContext } from '../shared/tenant/tenant-context';
import { AuthorizationService } from './authorization.service';
import { UserDto } from '../auth/dto/user.dto';
import { User } from '../users/entities/user.entity';
import Group from '../groups/entities/group.entity';

// `user` is limited to what identifies a person: loading the whole relation
// would return the password hash, as nothing strips it from responses.
const ASSIGNMENT_WITH_USER_FIELDS = {
  id: true,
  tenantId: true,
  userId: true,
  roleId: true,
  groupId: true,
  assignedById: true,
  assignedAt: true,
  revokedById: true,
  revokedAt: true,
  role: {
    id: true,
    name: true,
    description: true,
    permissions: true,
    isActive: true,
  },
  user: { id: true, username: true, contactId: true, isActive: true },
} as const;

@Injectable()
export class RoleAssignmentsService {
  private readonly assignmentRepo: Repository<RoleAssignment>;
  private readonly roleRepo: Repository<Role>;
  private readonly userRepo: Repository<User>;
  private readonly groupRepo: Repository<Group>;

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly auditLogService: AuditLogService,
    private readonly tenantContext: TenantContext,
    private readonly authorizationService: AuthorizationService,
  ) {
    this.assignmentRepo = connection.getRepository(RoleAssignment);
    this.roleRepo = connection.getRepository(Role);
    this.userRepo = connection.getRepository(User);
    this.groupRepo = connection.getRepository(Group);
  }

  async assign(
    dto: { userId: number; roleId: number; groupId: number },
    assignedById: UserDto,
  ): Promise<RoleAssignment> {
    const tenantId = this.tenantContext.requireTenant();

    const user = await this.userRepo.findOne({
      where: { id: dto.userId, tenant: { id: tenantId } },
    });
    if (!user) {
      throw new BadRequestException(
        `User ${dto.userId} not found in current tenant`,
      );
    }

    const role = await this.roleRepo.findOne({
      where: { id: dto.roleId, tenantId },
    });
    if (!role) {
      throw new BadRequestException(
        `Role ${dto.roleId} not found in current tenant`,
      );
    }
    if (!role.isActive) {
      throw new BadRequestException(
        `Role ${dto.roleId} is inactive and cannot be assigned`,
      );
    }

    const group = await this.groupRepo.findOne({
      where: { id: dto.groupId, tenant: { id: tenantId } },
    });
    if (!group) {
      throw new BadRequestException(
        `Group ${dto.groupId} not found in current tenant`,
      );
    }

    const existing = await this.assignmentRepo.findOne({
      where: {
        tenantId,
        userId: dto.userId,
        roleId: dto.roleId,
        groupId: dto.groupId,
        revokedAt: IsNull(),
      },
    });
    if (existing) {
      throw new ConflictException(
        'An active assignment with this user, role, and group already exists',
      );
    }

    const canAssign = await this.authorizationService.hasPermission(
      assignedById,
      PERMISSIONS.MANAGE_ROLE_ASSIGNMENTS.key,
      dto.groupId,
    );
    if (!canAssign) {
      throw new ForbiddenException(
        `Permission '${PERMISSIONS.MANAGE_ROLE_ASSIGNMENTS.key}' denied for group ${dto.groupId}`,
      );
    }

    const assignment = this.assignmentRepo.create({
      tenantId,
      tenant: { id: tenantId } as any,
      userId: dto.userId,
      roleId: dto.roleId,
      groupId: dto.groupId,
      assignedById: assignedById.id,
      revokedAt: null,
      revokedById: null,
    });

    const saved = await this.assignmentRepo.save(assignment);

    await this.auditLogService.record({
      tenantId,
      entityType: 'RoleAssignment',
      entityId: saved.id,
      action: AuditAction.CREATED,
      performedById: assignedById.id,
      performedByName: assignedById.fullName,
      metadata: {
        userId: dto.userId,
        roleId: dto.roleId,
        groupId: dto.groupId,
      },
    });

    return saved;
  }

  async revoke(assignmentId: number, revokedById: UserDto): Promise<void> {
    const tenantId = this.tenantContext.requireTenant();

    const assignment = await this.assignmentRepo.findOne({
      where: { id: assignmentId, tenantId, revokedAt: IsNull() },
      relations: ['role'],
    });
    if (!assignment) {
      throw new NotFoundException(
        `Active assignment ${assignmentId} not found`,
      );
    }

    if (
      assignment.role.isActive &&
      assignment.role.permissions.includes(PERMISSIONS.MANAGE_ROLES.key)
    ) {
      const otherManageRoles = await this.assignmentRepo.find({
        where: { tenantId, revokedAt: IsNull(), role: { isActive: true } },
        relations: ['role'],
      });

      const remainingManageRoles = otherManageRoles
        .filter((a) => a.id !== assignmentId)
        .some((a) => a.role.permissions.includes(PERMISSIONS.MANAGE_ROLES.key));

      if (!remainingManageRoles) {
        throw new BadRequestException(
          'Cannot revoke — no remaining tenant administrator',
        );
      }
    }

    const canRevoke = await this.authorizationService.hasPermission(
      revokedById,
      PERMISSIONS.MANAGE_ROLE_ASSIGNMENTS.key,
      assignment.groupId,
    );
    if (!canRevoke) {
      throw new ForbiddenException(
        `Permission '${PERMISSIONS.MANAGE_ROLE_ASSIGNMENTS.key}' denied for group ${assignment.groupId}`,
      );
    }

    assignment.revokedAt = new Date();
    assignment.revokedById = revokedById.id;

    await this.assignmentRepo.save(assignment);

    await this.auditLogService.record({
      tenantId,
      entityType: 'RoleAssignment',
      entityId: assignmentId,
      action: AuditAction.UPDATED,
      performedById: revokedById.id,
      performedByName: revokedById.fullName,
      metadata: { revokedAt: assignment.revokedAt },
    });
  }

  async getRolesForUser(userId: number): Promise<RoleAssignment[]> {
    const tenantId = this.tenantContext.requireTenant();
    return this.assignmentRepo.find({
      where: { userId, tenantId, revokedAt: IsNull() },
      relations: ['role'],
    });
  }

  async getUsersForGroup(groupId: number): Promise<RoleAssignment[]> {
    const tenantId = this.tenantContext.requireTenant();
    return this.assignmentRepo.find({
      where: { groupId, tenantId, revokedAt: IsNull() },
      relations: ['role', 'user'],
      select: ASSIGNMENT_WITH_USER_FIELDS,
    });
  }

  async findOne(id: number): Promise<RoleAssignment> {
    const tenantId = this.tenantContext.requireTenant();
    const assignment = await this.assignmentRepo.findOne({
      where: { id, tenantId },
      relations: ['role', 'user'],
      select: ASSIGNMENT_WITH_USER_FIELDS,
    });
    if (!assignment) {
      throw new NotFoundException(`RoleAssignment ${id} not found`);
    }
    return assignment;
  }
}
