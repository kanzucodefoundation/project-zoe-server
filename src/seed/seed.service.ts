import { Injectable, Logger, Inject } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { seedUsers } from './data/users';
import seedGroups, { seedGroupCategories } from './data/groups';
import { GroupCategoriesService } from '../groups/services/group-categories.service';
import { GroupsService } from '../groups/services/groups.service';
import { Repository, Connection, IsNull } from 'typeorm';
import EventCategory from '../events/entities/eventCategory.entity';
import eventCategories from './data/eventCategories';
import Roles from 'src/users/entities/roles.entity';
import { roleAdmin } from 'src/auth/constants';
import { ContactsService } from 'src/crm/contacts.service';
import { JwtHelperService } from 'src/auth/jwt-helpers.service';
import { GoogleService } from 'src/vendor/google.service';
import { GroupsMembershipService } from 'src/groups/services/group-membership.service';
import { GroupRole } from 'src/groups/enums/groupRole';
import { AppLogger } from 'src/utils/app-logger.service';
import { TenantContext } from 'src/shared/tenant/tenant-context';
import { Role } from 'src/authorization/entities/role.entity';
import { RoleAssignment } from 'src/authorization/entities/role-assignment.entity';
import Group from 'src/groups/entities/group.entity';
import { User } from 'src/users/entities/user.entity';
import { Tenant } from 'src/tenants/entities/tenant.entity';

@Injectable()
export class SeedService {
  private eventCategoryRepository: Repository<EventCategory>;
  private rolesRepository: Repository<Roles>;
  private usersService: UsersService;
  private groupsService: GroupsService;
  private groupCategoriesService: GroupCategoriesService;
  private groupMembershipService: GroupsMembershipService;

  async createAll(
    connection: Connection,
    contactsService: ContactsService,
    jwtHelperservice: JwtHelperService,
    groupCategoriesService: GroupCategoriesService,
    googleService: GoogleService,
    groupMembershipService: GroupsMembershipService,
    tenantId: number,
  ) {
    this.eventCategoryRepository = connection.getRepository(EventCategory);
    this.rolesRepository = connection.getRepository(Roles);

    // Create a mock TenantContext for seeding (no HTTP request context)
    const mockTenantContext = {
      tenantId: null,
      tenantName: null,
      hasTenant: () => false,
      requireTenant: () => {
        throw new Error('Tenant context not available in seed context');
      },
      setTenantId: () => {},
    } as any as TenantContext;

    this.usersService = new UsersService(
      connection,
      contactsService,
      jwtHelperservice,
      groupMembershipService,
      mockTenantContext,
      null as any, // authorization - seeding skips permission checks
    );

    this.groupsService = new GroupsService(
      connection,
      null as any, // authorization - seeding skips permission checks
      googleService,
      new AppLogger(),
      mockTenantContext,
      null as any, // africasTalkingService - not needed for seeding
    );
    this.groupCategoriesService = groupCategoriesService;
    this.groupMembershipService = groupMembershipService;

    await this.createRoleAdmin();
    await this.createUsers();
    await this.createGroupCategories();
    await this.createEventCategories();
    await this.createGroups();
    await this.seedAuthorization(connection, tenantId);
  }

  async createUsers() {
    Logger.log(`Seeding ${seedUsers.length} users`);
    for (const user of seedUsers) {
      const exists = await this.usersService.exists(user.email);
      if (exists) {
        Logger.log(`User: ${user.email} already exists`);
      } else {
        await this.usersService.register(user);
      }
    }
  }

  async createGroupCategories() {
    Logger.log(`Seeding ${seedGroupCategories.length} Group Categories`);
    for (const rec of seedGroupCategories) {
      const exists = await this.groupCategoriesService.exists(rec.name);
      if (exists) {
        Logger.debug(`Group Cat: ${rec.name} already exists`);
      } else {
        await this.groupCategoriesService.create(rec);
      }
    }
  }

  async createGroups() {
    Logger.log(`Seeding ${seedGroups.length} Groups`);
    const count = await this.groupsService.count();
    if (count > 0) {
      Logger.debug(`${count} Groups already exist`);
    } else {
      for (const rec of seedGroups) {
        await this.groupsService.create(rec, {}, true);
      }
      await this.groupMembershipService.create({
        groupId: 1,
        members: [1],
        role: GroupRole.Leader,
      });
    }
  }

  async createEventCategories() {
    Logger.log(`Seeding ${seedGroups.length} EventCategories`);
    const count = await this.eventCategoryRepository.count();
    if (count > 0) {
      Logger.debug(`${count} EventCategories already exist`);
    } else {
      for (const rec of eventCategories) {
        await this.eventCategoryRepository.save(rec);
      }
      Logger.debug(`${eventCategories.length} EventCategories created`);
    }
  }

  /**
   * Creates the starter roles and makes the tenant's administrators Tenant
   * Admins. Run after the tenant's users and groups exist.
   */
  async seedAuthorization(
    connection: Connection,
    tenantId: number,
  ): Promise<void> {
    await this.createStarterRoles(connection, tenantId);
    await this.assignTenantAdmins(connection, tenantId);
  }

  /**
   * Assigns Tenant Admin at every root group to the tenant's active legacy
   * RoleAdmin users. Revoked assignments are left revoked.
   */
  private async assignTenantAdmins(
    connection: Connection,
    tenantId: number,
  ): Promise<void> {
    const assignmentRepo = connection.getRepository(RoleAssignment);

    const role = await connection.getRepository(Role).findOneOrFail({
      where: { tenantId, name: 'Tenant Admin' },
      order: { id: 'ASC' },
    });
    const admins = await connection.getRepository(User).find({
      where: {
        tenant: { id: tenantId },
        isActive: true,
        userRoles: { roles: { role: roleAdmin.role, isActive: true } },
      },
    });
    const rootGroups = await connection.getRepository(Group).find({
      where: { tenant: { id: tenantId }, parentId: IsNull() },
    });

    if (admins.length === 0 || rootGroups.length === 0) {
      Logger.warn(
        `No Tenant Admin assigned for tenant ${tenantId}: found ${admins.length} administrators and ${rootGroups.length} root groups`,
      );
      return;
    }

    for (const admin of admins) {
      for (const group of rootGroups) {
        const key = {
          tenantId,
          userId: admin.id,
          roleId: role.id,
          groupId: group.id,
        };
        if (await assignmentRepo.findOne({ where: key })) continue;
        await assignmentRepo.save(
          assignmentRepo.create({ ...key, tenant: { id: tenantId } }),
        );
      }
    }
  }

  private async createStarterRoles(
    connection: Connection,
    tenantId: number,
  ): Promise<void> {
    const roleRepo = connection.getRepository(Role);

    const starterRoles: Array<{
      name: string;
      description: string;
      permissions: string[];
    }> = [
      {
        name: 'Fellowship Leader',
        description: 'Leads an MC or fellowship group',
        permissions: [
          'VIEW_GROUP',
          'MANAGE_MEMBERS',
          'RECORD_FELLOWSHIP_ATTENDANCE',
          'VIEW_FELLOWSHIP_ATTENDANCE',
          'SUBMIT_FELLOWSHIP_REPORT',
        ],
      },
      {
        name: 'Location Pastor',
        description: 'Oversees a physical location / campus',
        permissions: [
          'VIEW_GROUP',
          'VIEW_CHILD_GROUPS',
          'MANAGE_GROUP',
          'MANAGE_MEMBERS',
          'RECORD_SERVICE_ATTENDANCE',
          'VIEW_SERVICE_ATTENDANCE',
          'RECORD_FELLOWSHIP_ATTENDANCE',
          'VIEW_FELLOWSHIP_ATTENDANCE',
          'SUBMIT_FELLOWSHIP_REPORT',
          'VIEW_FELLOWSHIP_REPORTS',
          'SUBMIT_LOCATION_REPORT',
          'VIEW_LOCATION_REPORTS',
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'CREATE_BUDGET',
          'EDIT_BUDGET',
          'SUBMIT_BUDGET',
          'CREATE_REQUISITION',
          'SUBMIT_ACCOUNTABILITY',
        ],
      },
      {
        name: 'FOB Leader',
        description: 'Leads a cluster of locations (FOB / Zone structure)',
        permissions: [
          'VIEW_GROUP',
          'VIEW_CHILD_GROUPS',
          'MANAGE_MEMBERS',
          'VIEW_FELLOWSHIP_REPORTS',
          'VIEW_LOCATION_REPORTS',
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'VIEW_FINANCE_REPORTS',
          'REVIEW_BUDGET',
          'REVIEW_REQUISITION',
          'REVIEW_ACCOUNTABILITY',
        ],
      },
      {
        name: 'Regional Leader',
        description: 'Leads a region; can approve budgets and requisitions',
        permissions: [
          'VIEW_GROUP',
          'VIEW_CHILD_GROUPS',
          'MANAGE_MEMBERS',
          'VIEW_FELLOWSHIP_REPORTS',
          'VIEW_LOCATION_REPORTS',
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'VIEW_FINANCE_REPORTS',
          'REVIEW_BUDGET',
          'REVIEW_REQUISITION',
          'REVIEW_ACCOUNTABILITY',
          'APPROVE_BUDGET',
          'APPROVE_REQUISITION',
          'APPROVE_ACCOUNTABILITY',
        ],
      },
      {
        name: 'Location Finance Admin',
        description: 'Handles finance administration for a location',
        permissions: [
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'CREATE_BUDGET',
          'EDIT_BUDGET',
          'SUBMIT_BUDGET',
          'CREATE_REQUISITION',
          'SUBMIT_ACCOUNTABILITY',
        ],
      },
      {
        name: 'FOB Finance Admin',
        description: 'Handles finance review for a FOB cluster',
        permissions: [
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'VIEW_FINANCE_REPORTS',
          'REVIEW_BUDGET',
          'REVIEW_REQUISITION',
          'REVIEW_ACCOUNTABILITY',
        ],
      },
      {
        name: 'Tenant Admin',
        description: 'Full administrative access across the tenant',
        permissions: [
          'MANAGE_ROLES',
          'MANAGE_ROLE_ASSIGNMENTS',
          'MANAGE_CHART_OF_ACCOUNTS',
          'VIEW_GROUP',
          'VIEW_CHILD_GROUPS',
          'MANAGE_GROUP',
          'MANAGE_MEMBERS',
          'VIEW_FELLOWSHIP_REPORTS',
          'VIEW_LOCATION_REPORTS',
          'VIEW_FINANCE_REPORTS',
          'VIEW_FINANCE',
          'VIEW_BUDGET',
          'VIEW_SERVICE_ATTENDANCE',
          'VIEW_FELLOWSHIP_ATTENDANCE',
        ],
      },
    ];

    Logger.log(
      `Seeding ${starterRoles.length} starter roles for tenant ${tenantId}`,
    );

    for (const def of starterRoles) {
      const existing = await roleRepo.findOne({
        where: { tenantId, name: def.name },
      });
      if (existing) {
        Logger.debug(
          `Role '${def.name}' already exists for tenant ${tenantId}`,
        );
        continue;
      }
      const role = new Role();
      role.tenant = { id: tenantId } as Tenant;
      role.tenantId = tenantId;
      role.name = def.name;
      role.description = def.description;
      role.permissions = def.permissions;
      role.isActive = true;
      await roleRepo.save(role);
      Logger.debug(`Created role '${def.name}' for tenant ${tenantId}`);
    }
  }

  async createRoleAdmin() {
    const checkadminRole = await this.rolesRepository.find({
      where: { role: roleAdmin.role },
    });

    if (checkadminRole.length < 1) {
      Logger.debug(`Creating the ${roleAdmin.role} Role`);
      const toSave = new Roles();
      toSave.role = roleAdmin.role;
      toSave.description = roleAdmin.description;
      toSave.permissions = roleAdmin.permissions;
      toSave.isActive = roleAdmin.isActive;

      await this.rolesRepository.save(toSave);
    } else {
      Logger.debug(`${roleAdmin.role} Role already exist`);
    }
  }
}
