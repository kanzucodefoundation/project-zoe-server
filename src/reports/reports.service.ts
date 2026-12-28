import {
  Injectable,
  Inject,
  NotFoundException,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { EntityManager, Connection, Repository, In, Not } from 'typeorm';
import { UserDto } from 'src/auth/dto/user.dto';
import { Report } from './entities/report.entity';
import { ReportSubmission } from './entities/report.submission.entity';
import { ReportSubmissionDto } from './dto/report-submission.dto';
import { ReportDto } from './dto/report.dto';
import { User } from 'src/users/entities/user.entity';
import { IEmail, sendEmail } from 'src/utils/mailer';
import {
  getUserDisplayName,
  getHumanReadableDate,
  parsePostgresTextArray,
} from 'src/utils/stringHelpers';

import {
  ReportSubmissionsApiResponse,
  ApiResponse,
  ReportSubmissionDataDto,
} from './types/report-api.types';
import { TreeRepository } from 'typeorm';
import Group from 'src/groups/entities/group.entity';
import { UsersService } from 'src/users/users.service';
import { GroupsService } from 'src/groups/services/groups.service';
import { GroupPermissionsService } from 'src/groups/services/group-permissions.service';
import { GroupTreeService } from 'src/groups/services/group-tree.service';
import { FieldType, ReportField } from './entities/report.field.entity';
import { ReportSubmissionData } from './entities/report.submission.data.entity';
import { GroupCategoryNames } from 'src/groups/enums/groups';
import { GroupCategoryPurpose } from 'src/groups/enums/groups';
import GroupMembership from 'src/groups/entities/groupMembership.entity';
import { MembershipType } from 'src/groups/enums/membership-type.enum';
import { ReportStatus } from './enums/report.enum';
import { AppLogger, ContextLogger } from 'src/utils/app-logger.service';
import { TenantContext } from '../shared/tenant/tenant-context';
import { Tenant } from '../tenants/entities/tenant.entity';
import { FellowshipAttendanceService } from '../attendance/services/fellowship-attendance.service';
import Contact from 'src/crm/entities/contact.entity';
import { getPersonFullName } from 'src/crm/crm.helpers';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../notifications/entities/notification.entity';

export interface McComplianceGroupStatus {
  groupId: number;
  groupName: string;
  leaderName: string;
  weeksInRange: number;
  weeksMissed: number;
  missedWeeks: string[];
  missingCurrentWeek: boolean;
}

export interface McComplianceResponse {
  weekStarts: string[];
  groups: McComplianceGroupStatus[];
}

@Injectable()
export class ReportsService {
  private readonly reportRepository: Repository<Report>;
  private readonly reportSubmissionRepository: Repository<ReportSubmission>;
  private readonly reportSubmissionDataRepository: Repository<ReportSubmissionData>;
  private readonly userRepository: Repository<User>;
  private readonly reportFieldRepository: Repository<ReportField>;
  private readonly groupMembershipRepo: Repository<GroupMembership>;
  private readonly treeRepository: TreeRepository<Group>;
  private readonly contactRepository: Repository<Contact>;
  private readonly connection: Connection;
  private readonly logger: ContextLogger;
  private static readonly MCA_REPORT_NAME = 'MC Attendance Report';
  private static readonly MCA_FIELD_LABEL = 'How many attended MC?';
  private static readonly COMPLIANCE_MAX_WEEKS_LOOKBACK = 12;
  // Weekly reports whose expected submission day is known (0=Sun..6=Sat).
  // Only reports listed here get "catch up on the day that already passed"
  // treatment in submitReport's period selection -- other weekly reports
  // (Sunday Service, Weekly Oikos, etc.) have no configured due day, so
  // they fall back to plain "current week only" duplicate checking rather
  // than guessing which day they're supposed to land on.
  //
  // Keyed by report name, not id, which is fragile: renaming "MC
  // Attendance Report" silently drops it back to no-due-day behavior with
  // no error. Acceptable short-term, but the due day should move to a
  // real column on Report (alongside submissionFrequency) so it survives
  // renames and can be configured per-report instead of hardcoded here.
  private static readonly REPORT_DUE_DAY_OF_WEEK: Record<string, number> = {
    [ReportsService.MCA_REPORT_NAME.toLowerCase()]: 3, // Wednesday
  };

  // Report field name -> category of the location's ancestor that fills it
  private static readonly ANCESTOR_FIELD_CATEGORIES: Record<string, string> = {
    fob: 'Forward Operating Base',
    region: 'Region',
  };

  private static readonly EDITABLE_REPORT_KEYS = [
    'name',
    'description',
    'functionName',
    'viewType',
    'sqlQuery',
    'displayColumns',
    'footer',
    'labels',
    'dataPoints',
    'submissionFrequency',
    'targetGroupCategory',
    'active',
    'groupFieldName',
    'status',
  ];

  private static readonly EDITABLE_FIELD_KEYS = [
    'name',
    'type',
    'label',
    'required',
    'hidden',
    'options',
    'sumOf',
  ];

  constructor(
    @Inject('CONNECTION') connection: Connection,
    private readonly usersService: UsersService,
    private readonly groupsService: GroupsService,
    private readonly groupPermissionsService: GroupPermissionsService,
    private readonly groupTreeService: GroupTreeService,
    private readonly appLogger: AppLogger,
    private readonly tenantContext: TenantContext,
    private readonly fellowshipAttendanceService: FellowshipAttendanceService,
    private readonly notificationsService: NotificationsService,
  ) {
    this.reportRepository = connection.getRepository(Report);
    this.reportFieldRepository = connection.getRepository(ReportField);
    this.groupMembershipRepo = connection.getRepository(GroupMembership);
    this.reportSubmissionDataRepository =
      connection.getRepository(ReportSubmissionData);
    this.reportSubmissionRepository =
      connection.getRepository(ReportSubmission);
    this.treeRepository = connection.getTreeRepository(Group);
    this.userRepository = connection.getRepository(User);
    this.contactRepository = connection.getRepository(Contact);
    this.connection = connection;
    this.logger = this.appLogger.createContextLogger('ReportsService');
  }
  private async resolveReportSubmissionRecipients(
    targetGroup: Group,
  ): Promise<number[]> {
    const tenantId = this.tenantContext.requireTenant();

    // Manual parentId walk, mirroring GroupTreeService.findAncestorIds.
    // treeRepository.findAncestors() relies on the closure table, which can
    // drift from parentId — same reason GroupTreeService avoids it.
    const groupIds: number[] = [targetGroup.id];
    const visited = new Set<number>([targetGroup.id]);

    let currentParentId = targetGroup.parentId
      ? Number(targetGroup.parentId)
      : null;

    while (currentParentId !== null && !isNaN(currentParentId)) {
      if (visited.has(currentParentId)) break;
      visited.add(currentParentId);
      groupIds.push(currentParentId);

      const parentGroup = await this.treeRepository.findOne({
        where: { id: currentParentId, tenant: { id: tenantId } as any },
        select: ['id', 'parentId'],
      });
      currentParentId = parentGroup?.parentId
        ? Number(parentGroup.parentId)
        : null;
    }

    // groupIds above were only ever discovered via tenant-scoped
    // treeRepository lookups, but the membership query itself is
    // unscoped — filter through the tenant-scoped group relation so a
    // stray/duplicate groupId in another tenant can never leak a leader
    // into this tenant's recipient list.
    const leaderMemberships = await this.groupMembershipRepo.find({
      where: {
        groupId: In(groupIds),
        membershipType: MembershipType.Leader,
        isActive: true,
        group: { tenant: { id: tenantId } as any },
      },
      relations: ['group'],
    });

    const leaderContactIds = [
      ...new Set(leaderMemberships.map((m) => m.contactId)),
    ];
    if (leaderContactIds.length === 0) {
      return [];
    }

    const leaderUsers = await this.userRepository.find({
      where: { contactId: In(leaderContactIds), tenant: { id: tenantId } },
      select: ['id'],
    });

    return leaderUsers.map((u) => u.id);
  }
  // Formats a Date as YYYY-MM-DD using LOCAL calendar fields. Never use
  // toISOString().slice(0,10) for reportingPeriod/week-boundary keys — it
  // converts to UTC and will silently shift the date for any timezone ahead
  // of UTC (e.g. local midnight can fall on the previous UTC day).
  private formatDateKey(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  async createReport(reportDto: ReportDto, user: UserDto): Promise<ReportDto> {
    const report = new Report();
    report.name = reportDto.name;
    report.description = reportDto.description;
    report.submissionFrequency = reportDto.submissionFrequency;
    report.viewType = reportDto.viewType;
    report.displayColumns = reportDto.displayColumns;
    report.user = await this.userRepository.findOne({ where: { id: user.id } });

    // Set tenant from context
    const tenantId = this.tenantContext.requireTenant();
    report.tenant = { id: tenantId } as Tenant;

    this.validateTotals(reportDto.fields as ReportField[]);

    // Create ReportField entities for each field in reportDto.fields
    const fields = reportDto.fields.map((fieldDto) => {
      const field = new ReportField();
      field.name = fieldDto.name;
      field.type = fieldDto.type;
      field.label = fieldDto.label;
      field.required = fieldDto.required;
      field.options = fieldDto.options;
      field.sumOf = fieldDto.sumOf;
      return field;
    });
    report.fields = fields;
    Object.assign(report, reportDto);
    if (report.status) {
      report.status = this.normalizeStatus(report.status);
    }
    await this.reportRepository.save(report);
    return reportDto;
  }

  async submitReport(
    reportId: number,
    submissionDto: ReportSubmissionDto,
    user: UserDto,
  ): Promise<ApiResponse<ReportSubmissionDataDto>> {
    const { data } = submissionDto;

    // Retrieve the report by its ID, scoped to the active tenant
    const tenantId = this.tenantContext.requireTenant();
    const report = await this.reportRepository.findOne({
      where: {
        id: reportId,
        status: ReportStatus.ACTIVE,
        tenant: { id: tenantId },
      },
      relations: ['targetGroupCategory', 'fields'],
    });
    if (!report) {
      throw new NotFoundException(`Report with ID ${reportId} not found`);
    }
    if (report.functionName === 'whmSundayService') {
      this.assertValidServiceDate(submissionDto.data?.date);
    }

    // Retrieve the user
    const submittingUser = await this.userRepository.findOne({
      where: { id: user.id },
    });
    if (!submittingUser) {
      throw new NotFoundException(`User with ID ${user.id} not found`);
    }

    let targetGroup: Group | null = null;
    let selectedGroupId: number | null = submissionDto.selectedGroupId ?? null;

    // The designated group field is resolved in priority order:
    //   1. Explicitly via report.groupFieldName.
    //   2. A field marked as a 'dynamic_group_selector' (e.g.
    //      serviceLocationId on the Sunday Service Report). Prefer the
    //      hidden field, since the selector marker is applied to both the
    //      display field (e.g. serviceLocationName) and the id field.
    //   3. A well-known hidden id field name that this file already
    //      hardcodes as the group key when querying submissions for a given
    //      report (e.g. smallGroupId on the MC Attendance Report — see
    //      buildSubmissionQuery / getSmallGroupSummaryAttendance). These
    //      report definitions never got a 'dynamic_group_selector' marker
    //      on their id field, so fall back to the same convention here.
    const KNOWN_GROUP_ID_FIELD_NAMES = ['smallGroupId', 'serviceLocationId'];

    const groupSelectorFields = (report.fields ?? []).filter(
      (f) =>
        Array.isArray(f.options) &&
        f.options.some((o: any) => o.type === 'dynamic_group_selector'),
    );
    const groupSelectorField =
      groupSelectorFields.find((f) => f.hidden) ??
      groupSelectorFields[0] ??
      (report.fields ?? []).find(
        (f) => f.hidden && KNOWN_GROUP_ID_FIELD_NAMES.includes(f.name),
      );
    const groupFieldName = report.groupFieldName || groupSelectorField?.name;

    this.logger.business('log', 'Resolved report group field', {
      operation: 'submitReport',
      resource: 'reports',
      resourceId: report.id,
      metadata: {
        staticGroupFieldName: report.groupFieldName ?? null,
        groupSelectorFieldNames: groupSelectorFields.map((f) => f.name),
        selectedGroupSelectorField: groupSelectorField?.name ?? null,
        resolvedGroupFieldName: groupFieldName ?? null,
      },
    });

    // Resolve selectedGroupId from the designated group field, unless the
    // caller already supplied one explicitly via submissionDto.selectedGroupId.
    if (
      !selectedGroupId &&
      groupFieldName &&
      submissionDto.data[groupFieldName]
    ) {
      selectedGroupId = parseInt(submissionDto.data[groupFieldName], 10);
      if (Number.isNaN(selectedGroupId)) {
        throw new BadRequestException(
          `Invalid group value for field "${groupFieldName}"`,
        );
      }

      this.logger.business('log', 'Resolved selected group for submission', {
        operation: 'submitReport',
        resource: 'reports',
        resourceId: report.id,
        contactId: submittingUser.contactId,
        metadata: {
          groupFieldName,
          rawGroupFieldValue: submissionDto.data[groupFieldName],
          selectedGroupId,
        },
      });
    }

    // Whether selectedGroupId came from the caller directly or was resolved
    // from field data above, it must be validated and turned into a group.
    if (selectedGroupId) {
      // Validate user can submit for this group
      const canSubmitForGroup = await this.validateUserGroupPermission(
        user,
        selectedGroupId,
        report.targetGroupCategory?.id,
      );

      this.logger.business('log', 'Group submission permission check', {
        operation: 'submitReport',
        resource: 'reports',
        resourceId: report.id,
        contactId: submittingUser.contactId,
        metadata: { selectedGroupId, canSubmitForGroup },
      });

      if (!canSubmitForGroup) {
        throw new BadRequestException(
          `You don't have permission to submit reports for group ID ${selectedGroupId}`,
        );
      }

      targetGroup = await this.treeRepository.findOne({
        where: { id: selectedGroupId },
      });

      if (!targetGroup) {
        throw new BadRequestException(
          `Group with ID ${selectedGroupId} not found`,
        );
      }
    }
    // Fallback to automatic detection when no group has been resolved yet
    else if (report.targetGroupCategory) {
      const userGroups = await this.getUserGroupsInCategory(
        submittingUser.contactId,
        report.targetGroupCategory.id,
      );

      if (userGroups.length === 0) {
        throw new BadRequestException(
          "You don't belong to any groups in the required category",
        );
      }
      if (userGroups.length > 1) {
        throw new BadRequestException(
          'You belong to multiple groups in this category. Please contact an admin to configure a group selection field for this report.',
        );
      }

      targetGroup = userGroups[0];
    }

    // A report may only be submitted once per reporting period per group,
    // where the period length is driven by report.submissionFrequency.
    // Reports with no associated group fall back to limiting the
    // submitting user to one submission per period. 'custom' has no fixed
    // cadence defined anywhere in the schema, so it's exempt from this
    // check entirely and its reportingPeriod is left undefined (NULLs
    // never collide with the unique index on
    // report+group/user+reportingPeriod).
    //
    // For weekly reports with a known due day (see
    // REPORT_DUE_DAY_OF_WEEK -- currently only MC Attendance Report,
    // due Wednesdays), a reporting "cycle" runs due-day..due-day+6 (e.g.
    // Wed..Tue) and is keyed by the Sunday that falls *inside* that cycle
    // -- always due-day-of-week + 4 days later, never the Sunday that
    // precedes the due day. Concretely, for Wednesday: a submission on
    // Wed/Thu/Fri/Sat targets the Sunday ahead (the one that closes out
    // this cycle); a submission on Sun/Mon/Tue is the catch-up tail of the
    // *previous* cycle, so it targets the current Sunday-anchored week
    // unchanged. This is deliberately day-aware, not "whichever period
    // happens to be empty" -- an on-time Wednesday submission always
    // targets its own upcoming cycle even if the previous one was never
    // submitted, and a late catch-up never eats the slot for the next
    // on-time submission.
    // Reports with no configured due day (Sunday Service, Weekly Oikos,
    // daily/monthly reports, etc.) don't get this treatment since their
    // expected day isn't known -- they simply target the current period.
    // Whichever single period is selected, a submission that already
    // exists for it is rejected outright; it is never silently
    // reassigned to a different period.
    const now = new Date();
    let targetPeriod: string | undefined = undefined;
    if (report.submissionFrequency !== 'custom') {
      const periodStart = this.getDueDayAwarePeriodStart(
        now,
        report.name,
        report.submissionFrequency,
      );
      targetPeriod = this.formatDateKey(periodStart);

      const periodScopeWhere: any = {
        report: { id: reportId, tenant: { id: tenantId } },
        reportingPeriod: targetPeriod,
      };
      if (targetGroup) {
        periodScopeWhere.group = { id: targetGroup.id };
      } else {
        periodScopeWhere.user = { id: submittingUser.id };
      }
      const existingSubmission = await this.reportSubmissionRepository.findOne({
        where: periodScopeWhere,
      });
      if (existingSubmission) {
        throw new BadRequestException(
          targetGroup
            ? `"${report.name}" has already been submitted for ${targetGroup.name} for the period starting ${targetPeriod}`
            : `You have already submitted "${report.name}" for the period starting ${targetPeriod}`,
        );
      }
    }

    // Retrieve all fields for the report to map field names to their respective
    // entities, and validate every submitted field name up front -- before any
    // row is persisted -- so an unknown field can never leave a parent
    // ReportSubmission stranded in the database with no data underneath it.
    const fields = await this.reportFieldRepository.find({
      where: { report: { id: report.id } },
    });
    const fieldNameToFieldMap = new Map(
      fields.map((field) => [field.name, field]),
    );
    for (const fieldName of Object.keys(data)) {
      if (!fieldNameToFieldMap.has(fieldName)) {
        throw new BadRequestException(
          `Field with name '${fieldName}' not found in report`,
        );
      }
    }

    // Looked up from the group tree, so they always match the chosen location
    const locationAncestors =
      report.functionName === 'whmSundayService' && targetGroup
        ? await this.getLocationAncestorValues(targetGroup, fieldNameToFieldMap)
        : {};

    // Create the report submission, its field data, and any computed fields
    // (e.g. PGA) in a single transaction, so a failure partway through never
    // leaves a parent submission occupying the period with no data behind it.
    let savedSubmission: ReportSubmission;
    try {
      savedSubmission = await this.connection.transaction(async (manager) => {
        const reportSubmission = new ReportSubmission();
        reportSubmission.report = report;
        reportSubmission.submittedAt = now;
        reportSubmission.user = submittingUser;
        reportSubmission.reportingPeriod = targetPeriod;
        if (targetGroup) {
          reportSubmission.group = targetGroup;
        }
        const saved = await manager.save(ReportSubmission, reportSubmission);

        // Computed totals override anything the client sent for those fields
        const submissionValues = {
          ...data,
          ...this.computeTotals(data, fields),
          ...locationAncestors,
        };

        const submissionDataEntities = Object.entries(submissionValues).map(
          ([fieldName, fieldValue]) => {
            const submissionData = new ReportSubmissionData();
            submissionData.reportSubmission = saved;
            submissionData.reportField = fieldNameToFieldMap.get(fieldName);
            submissionData.fieldValue = fieldValue;
            return submissionData;
          },
        );
        await manager.save(ReportSubmissionData, submissionDataEntities);

        return saved;
      });
    } catch (err) {
      if ((err as any).code === '23505') {
        throw new BadRequestException(
          targetGroup
            ? `"${report.name}" has already been submitted for ${targetGroup.name} for the period starting ${targetPeriod}`
            : `You have already submitted "${report.name}" for the period starting ${targetPeriod}`,
        );
      }
      throw err;
    }

    // Record fellowship attendance if the report contains the relevant dynamic fields
    try {
      const scheduleField = fields.find(
        (f) =>
          Array.isArray(f.options) &&
          f.options.some((o: any) => o.type === 'dynamic_fellowship_schedule'),
      );
      const memberField = fields.find(
        (f) =>
          Array.isArray(f.options) &&
          f.options.some((o: any) => o.type === 'dynamic_member_selector'),
      );

      if (scheduleField && memberField) {
        const meetingDay = parseInt(data[scheduleField.name]);
        const attendedContactIds = data[memberField.name];

        if (
          !isNaN(meetingDay) &&
          Array.isArray(attendedContactIds) &&
          attendedContactIds.length > 0
        ) {
          await this.fellowshipAttendanceService.recordReportAttendance(
            submittingUser.contactId,
            submittingUser.id,
            meetingDay,
            attendedContactIds,
          );
        }
      }
    } catch (err) {
      this.logger.business(
        'error',
        'Failed to record fellowship attendance from report',
        {
          operation: 'recordFellowshipAttendance',
          metadata: {
            reportId,
            submissionId: savedSubmission.id,
            error: err?.message,
          },
        },
      );
    }

    const formattedDate = getHumanReadableDate(savedSubmission.submittedAt);
    const fullName = getUserDisplayName(savedSubmission.user);

    if (targetGroup) {
      try {
        const recipientUserIds =
          await this.resolveReportSubmissionRecipients(targetGroup);
        const notificationResults = await Promise.allSettled(
          recipientUserIds.map((userId) =>
            this.notificationsService.create({
              userId,
              type: NotificationType.REPORT_SUBMITTED,
              title: `${report.name} submitted`,
              body: `${fullName} submitted for ${targetGroup.name}`,
              link: '/reports',
            }),
          ),
        );
        notificationResults.forEach((result, index) => {
          if (result.status === 'rejected') {
            this.logger.business(
              'warn',
              'Skipped report submission notification',
              {
                operation: 'submitReport',
                metadata: {
                  reportId,
                  submissionId: savedSubmission.id,
                  userId: recipientUserIds[index],
                  reason: result.reason?.message,
                },
              },
            );
          }
        });
      } catch (err) {
        // Covers failures in resolveReportSubmissionRecipients itself
        // (e.g. a DB error walking the group tree) — the report was already
        // submitted successfully, so a recipient-resolution failure must not
        // fail the whole request.
        this.logger.business(
          'warn',
          'Skipped report submission notifications',
          {
            operation: 'submitReport',
            metadata: {
              reportId,
              submissionId: savedSubmission.id,
              reason: err?.message,
            },
          },
        );
      }
    }
    // Prepare the response
    const response: ApiResponse<ReportSubmissionDataDto> = {
      data: {
        reportId: savedSubmission.report.id,
        submissionId: savedSubmission.id,
        submittedAt: savedSubmission.submittedAt,
        submittedBy: savedSubmission.user.username,
      },
      status: HttpStatus.OK,
      message: 'Report submitted successfully.',
    };
    try {
      await this.sendMail(
        savedSubmission.user.username,
        'Project Zoe - Report Submitted',
        { submissionDate: formattedDate, fullName },
      );
    } catch (err) {
      this.logger.business(
        'warn',
        'Report submitted but confirmation email failed',
        {
          operation: 'submitReport',
          metadata: {
            reportId,
            submissionId: savedSubmission.id,
            reason: err?.message,
          },
        },
      );
    }

    return response;
  }

  /**
   * Reject a Sunday Service date that is neither a Sunday nor Christmas Day,
   * when a service is held whatever the weekday. A missing date is left alone
   * because older versions of the form have no date field.
   */
  private assertValidServiceDate(date: unknown): void {
    if (date === undefined || date === null || date === '') return;
    // Date-only strings parse as UTC, so they must be read in UTC too
    const serviceDate = new Date(String(date).slice(0, 10));
    if (Number.isNaN(serviceDate.getTime())) {
      throw new BadRequestException(`Invalid service date "${date}"`);
    }
    const isSunday = serviceDate.getUTCDay() === 0;
    const isChristmas =
      serviceDate.getUTCMonth() === 11 && serviceDate.getUTCDate() === 25;
    if (!isSunday && !isChristmas) {
      throw new BadRequestException(
        'The service date must be a Sunday or 25 December',
      );
    }
  }

  /**
   * Names of the FOB and Region above a location, keyed by report field name.
   * Only fields the report has are returned, and a level missing from the
   * location's hierarchy is left out.
   */
  private async getLocationAncestorValues(
    location: Group,
    fieldsByName: Map<string, ReportField>,
  ): Promise<Record<string, string>> {
    const values: Record<string, string> = {};
    const wanted = new Map(
      Object.entries(ReportsService.ANCESTOR_FIELD_CATEGORIES)
        .filter(([fieldName]) => fieldsByName.has(fieldName))
        .map(([fieldName, category]) => [category, fieldName]),
    );

    const visited = new Set<number>();
    let parentId = location.parentId;
    while (wanted.size > 0 && parentId && !visited.has(parentId)) {
      visited.add(parentId);
      const ancestor = await this.treeRepository.findOne({
        where: { id: parentId },
        relations: ['category'],
      });
      const fieldName = wanted.get(ancestor?.category?.name);
      if (fieldName) {
        values[fieldName] = ancestor.name;
        wanted.delete(ancestor.category.name);
      }
      parentId = ancestor?.parentId;
    }
    return values;
  }

  /**
   * Values of the fields that are configured (sumOf) as the total of other
   * fields. Blank source values count as 0.
   */
  private computeTotals(
    data: Record<string, any>,
    fields: ReportField[],
  ): Record<string, string> {
    const totals: Record<string, string> = {};
    for (const field of fields) {
      if (!field.sumOf?.length) continue;
      totals[field.name] = String(
        field.sumOf.reduce(
          (total, name) => total + (parseFloat(String(data[name] ?? 0)) || 0),
          0,
        ),
      );
    }
    return totals;
  }

  /**
   * Check every sumOf against the report's complete set of fields, so a total
   * can't silently miss a field that was renamed, removed or mistyped.
   */
  private validateTotals(
    fields: Pick<ReportField, 'name' | 'type' | 'sumOf'>[],
  ): void {
    const fieldsByName = new Map(fields.map((field) => [field.name, field]));

    for (const { name, type, sumOf } of fields) {
      if (sumOf === undefined || sumOf === null) continue;
      const fail = (reason: string) => {
        throw new BadRequestException(`Invalid sumOf on "${name}": ${reason}`);
      };

      if (
        !Array.isArray(sumOf) ||
        sumOf.some((source) => typeof source !== 'string')
      ) {
        fail('it must be a list of field names');
      }
      if (sumOf.length === 0) continue;
      if (type !== FieldType.NUMBER) {
        fail('only number fields can be totals');
      }
      if (new Set(sumOf).size !== sumOf.length) {
        fail('it lists the same field more than once');
      }
      for (const sourceName of sumOf) {
        const source = fieldsByName.get(sourceName);
        if (!source) {
          fail(`the report has no field named "${sourceName}"`);
        }
        if (source.type !== FieldType.NUMBER) {
          fail(`"${sourceName}" is not a number field`);
        }
        if (source.sumOf?.length) {
          fail(`"${sourceName}" is itself a total`);
        }
      }
    }
  }

  async getAllReports(
    user?: UserDto,
    includeInactive = false,
  ): Promise<{ reports: any[] }> {
    const tracking = this.logger.startTracking('getAllReports', {
      userId: user?.id,
      contactId: user?.contactId,
    });

    try {
      this.logger.business('log', 'Starting report retrieval', {
        operation: 'getAllReports',
        userId: user?.id,
        contactId: user?.contactId,
        resource: 'reports',
      });

      this.logger.dataAccess('debug', 'Querying active reports from database', {
        operation: 'getAllReports',
        userId: user?.id,
      });

      const reports = await this.reportRepository.find({
        where: includeInactive ? {} : { status: ReportStatus.ACTIVE },
        relations: ['fields', 'targetGroupCategory'],
      });

      this.logger.business('log', 'Reports retrieved from database', {
        operation: 'getAllReports',
        userId: user?.id,
        metadata: {
          totalReportsFound: reports.length,
          hasUserFilter: !!user,
        },
      });

      // If user is provided, filter reports based on their group permissions
      let filteredReports = reports;
      if (user) {
        this.logger.security('log', 'Applying user permission filtering', {
          operation: 'getAllReports',
          userId: user?.id,
          contactId: user?.contactId,
          metadata: { reportCountBeforeFilter: reports.length },
        });

        filteredReports = await this.filterReportsByUserPermissions(
          reports,
          user,
        );

        this.logger.security('log', 'Permission filtering completed', {
          operation: 'getAllReports',
          userId: user?.id,
          contactId: user?.contactId,
          metadata: {
            reportCountAfterFilter: filteredReports.length,
            filteredOutCount: reports.length - filteredReports.length,
          },
        });
      }

      this.logger.business('debug', 'Formatting reports for response', {
        operation: 'getAllReports',
        userId: user?.id,
        metadata: { reportCountToFormat: filteredReports.length },
      });

      const formattedReports = filteredReports.map((report) => {
        return {
          id: report.id,
          name: report.name,
          description: report.description,
          submissionFrequency: report.submissionFrequency,
          viewType: report.viewType,
          active: report.active,
          status: report.status,
          targetGroupCategory: report.targetGroupCategory
            ? {
                id: report.targetGroupCategory.id,
                name: report.targetGroupCategory.name,
              }
            : null,
          fieldCount: report.fields ? report.fields.length : 0,
        };
      });

      const result = { reports: formattedReports };

      this.logger.business('log', 'Report retrieval completed successfully', {
        operation: 'getAllReports',
        userId: user?.id,
        contactId: user?.contactId,
        metadata: {
          finalReportCount: formattedReports.length,
          categoriesIncluded: [
            ...new Set(
              formattedReports
                .map((r) => r.targetGroupCategory?.name)
                .filter(Boolean),
            ),
          ],
        },
      });

      this.logger.endTracking(tracking, true);
      return result;
    } catch (error) {
      this.logger.error(error, {
        operation: 'getAllReports',
        userId: user?.id,
        contactId: user?.contactId,
        resource: 'reports',
      });
      this.logger.endTracking(tracking, false);
      throw error;
    }
  }

  private getStartOfWeek(date: Date): Date {
    const startOfWeek = new Date(date);
    startOfWeek.setHours(0, 0, 0, 0);
    startOfWeek.setDate(startOfWeek.getDate() - startOfWeek.getDay()); // Sunday = 0
    return startOfWeek;
  }

  // Start of the period containing `date`, keyed by submissionFrequency.
  // Never called for 'custom' -- callers skip period logic for that case.
  private getPeriodStart(date: Date, frequency: string): Date {
    switch (frequency) {
      case 'daily': {
        const startOfDay = new Date(date);
        startOfDay.setHours(0, 0, 0, 0);
        return startOfDay;
      }
      case 'monthly':
        return new Date(date.getFullYear(), date.getMonth(), 1);
      case 'weekly':
      default:
        return this.getStartOfWeek(date);
    }
  }

  private getNextPeriodStart(periodStart: Date, frequency: string): Date {
    const next = new Date(periodStart);
    switch (frequency) {
      case 'daily':
        next.setDate(next.getDate() + 1);
        return next;
      case 'monthly':
        next.setMonth(next.getMonth() + 1);
        return next;
      case 'weekly':
      default:
        next.setDate(next.getDate() + 7);
        return next;
    }
  }

  // The reportingPeriod a submission made "now" would be assigned to, for
  // reports with a configured due day (see REPORT_DUE_DAY_OF_WEEK). Shared
  // by submitReport (to pick the target period for a new submission) and
  // getWeeklyMcaSummary (to query the period that's currently "live" for
  // display) so the two can never disagree about which period "now" falls
  // in. Always Sunday-anchored, even for reports whose due day isn't
  // Sunday -- see getStartOfWeek.
  //
  // The period key is the Sunday *inside* the due-day..due-day+6 cycle
  // (due-day-of-week + 4 days), not the Sunday that precedes the due day.
  // So on/after the due day (e.g. Wed/Thu/Fri/Sat) rolls forward to next
  // week's Sunday -- that cycle's own key -- while before the due day
  // (Sun/Mon/Tue, the catch-up tail of the *previous* cycle) stays on the
  // current Sunday-anchored week, which is that previous cycle's key.
  private getDueDayAwarePeriodStart(
    now: Date,
    reportName: string,
    frequency: string,
  ): Date {
    const currentPeriodStart = this.getPeriodStart(now, frequency);
    const dueDayOfWeek =
      frequency === 'weekly'
        ? ReportsService.REPORT_DUE_DAY_OF_WEEK[reportName?.toLowerCase()]
        : undefined;

    return dueDayOfWeek !== undefined && now.getDay() >= dueDayOfWeek
      ? this.getNextPeriodStart(currentPeriodStart, 'weekly')
      : currentPeriodStart;
  }

  async getReport(reportId: number, includeInactive = false): Promise<Report> {
    const report = await this.reportRepository.findOne({
      where: includeInactive
        ? { id: reportId }
        : { id: reportId, status: ReportStatus.ACTIVE },
      relations: ['fields', 'targetGroupCategory'],
    });
    if (!report) {
      throw new NotFoundException(`Report with ID ${reportId} not found`);
    }
    // Rows come back in arbitrary order once fields have been edited
    report.fields?.sort((a, b) => a.id - b.id);
    return report;
  }

  getWeekNumber(date: Date): number {
    const firstDayOfMonth = new Date(date.getFullYear(), date.getMonth(), 1);
    const firstDayOfWeek = firstDayOfMonth.getDay(); // Sun = 0, Mon = 1, ...
    const offset = (firstDayOfWeek < 1 ? 7 : 0) - firstDayOfWeek + 1;
    return Math.ceil((date.getDate() + offset) / 7);
  }

  async getAllSmallGroups(): Promise<Group[]> {
    return this.groupsService.getGroupsByCategory(GroupCategoryNames.MC);
  }

  async generateReport(
    reportId: number,
    startDate?: Date,
    endDate?: Date,
    smallGroupIdList?: string,
    parentGroupIdList?: string,
  ): Promise<any> {
    const report = await this.reportRepository.findOne({
      where: { id: reportId },
      relations: ['fields', 'submissions'],
    });

    if (!report) {
      throw new NotFoundException(`Report with ID ${reportId} not found`);
    }

    // Reports without a custom functionName just return their submissions directly
    if (!report.functionName) {
      return this.getGenericReportSubmissions(report, startDate, endDate);
    }

    // For now, all the reports are aggregate reports.
    switch (report.functionName) {
      case 'getSmallGroupSummaryAttendance':
        return this.getSmallGroupSummaryAttendance(
          report,
          startDate,
          endDate,
          smallGroupIdList,
          parentGroupIdList,
        );
      case 'getSmallGroupReportSubmissionStatus':
        return this.getSmallGroupReportSubmissionStatus(
          report,
          startDate,
          endDate,
        );
      default:
        throw new Error(
          `Function ${report.functionName} is not implemented for custom processing of report ID ${reportId}`,
        );
    }
  }

  private async getGenericReportSubmissions(
    report: Report,
    startDate?: Date,
    endDate?: Date,
  ): Promise<ReportSubmissionsApiResponse> {
    const now = new Date();
    if (!startDate) {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1); // Start of current month
    }
    if (!endDate) {
      endDate = new Date(); // Now
    }

    const submissions = await this.reportSubmissionRepository.find({
      where: {
        report: { id: report.id },
      },
      relations: ['user', 'submissionData', 'submissionData.reportField'],
      order: { submittedAt: 'DESC' },
    });

    // Filter by date range
    const filteredSubmissions = submissions.filter(
      (s) => s.submittedAt >= startDate && s.submittedAt <= endDate,
    );

    const nameById = await this.fetchMemberSelectorContactNames(
      filteredSubmissions.map((s) => s.submissionData),
    );

    const submissionResponses = filteredSubmissions.map((submission) => {
      const transformedData: Record<string, any> = {
        id: submission.id,
        submittedAt: submission.submittedAt.toISOString(),
        submittedBy: getUserDisplayName(submission.user),
        ...this.buildSubmissionDataRecord(submission.submissionData, nameById),
      };

      return transformedData;
    });

    const reportColumns = report.displayColumns
      ? Object.values(report.displayColumns)
      : [];

    return {
      reportId: report.id,
      data: submissionResponses,
      columns: [
        ...reportColumns,
        { label: 'Submitted At', name: 'submittedAt' },
        { label: 'Submitted By', name: 'submittedBy' },
      ],
      footer: report.footer || [],
    };
  }

  private async buildSubmissionQuery(
    reportId: number,
    startDate: Date,
    endDate: Date,
    smallGroupIds?: number[],
  ) {
    let query = this.reportSubmissionRepository
      .createQueryBuilder('submission')
      .leftJoinAndSelect('submission.report', 'report')
      .leftJoinAndSelect('submission.user', 'user')
      .leftJoinAndSelect('submission.submissionData', 'submissionData')
      .leftJoinAndSelect('submissionData.reportField', 'reportField')
      .where('report.id = :reportId', { reportId })
      .andWhere('submission.submittedAt BETWEEN :startDate AND :endDate', {
        startDate,
        endDate,
      });

    if (smallGroupIds && smallGroupIds.length > 0) {
      query = query.andWhere(
        "reportField.name = 'smallGroupId' AND submissionData.fieldValue IN (:...smallGroupIds)",
        { smallGroupIds },
      );
    }

    return query;
  }

  async getSmallGroupSummaryAttendance(
    report: Report,
    startDate?: Date,
    endDate?: Date,
    smallGroupIdList?: string,
    parentGroupIdList?: string,
  ): Promise<ReportSubmissionsApiResponse> {
    const now = new Date();
    if (!startDate) {
      startDate = new Date(now.setDate(now.getDate() - now.getDay())); // Set to start of the week, e.g., Sunday
    }
    if (!endDate) {
      endDate = new Date(now.setDate(now.getDate() + 6)); // Set to end of the week, e.g., Saturday
    }
    let smallGroupIds: number[] = [];
    if (smallGroupIdList) {
      smallGroupIds = smallGroupIdList.split(',').map(Number); // Convert CSV to an array of numbers
    }

    if (parentGroupIdList && parentGroupIdList.length) {
      const parentGroupIds = Array.isArray(parentGroupIdList)
        ? parentGroupIdList
        : [parentGroupIdList];
      const smallGroupEntities = await this.treeRepository.find({
        select: ['id'],
        where: { parentId: In(parentGroupIds) },
      });
      smallGroupIds = smallGroupEntities.map((smallGroup) => smallGroup.id);
    }

    const query = await this.buildSubmissionQuery(
      report.id,
      startDate,
      endDate,
      smallGroupIds,
    );

    // Let's get the relevant submissions
    const submissions: ReportSubmission[] = await query.getMany();
    const nameById = await this.fetchMemberSelectorContactNames(
      submissions.map((s) => s.submissionData),
    );
    // For each of the retrieved submissions, let's get the user display name & small group parent (The "Zone" in the case of Worship Harvest)
    const submissionResponses = await Promise.all(
      submissions.map(async (submission) => {
        const transformedData = {
          id: submission.id,
          submittedAt: submission.submittedAt.toISOString(), // Ensure date format consistency
          submittedBy: getUserDisplayName(submission.user),
        };

        const smallGroupFieldData = submission.submissionData.find(
          (sd) => sd.reportField.name === 'smallGroupId',
        );

        // Ensure we handle the case where smallGroupFieldData might be undefined
        if (smallGroupFieldData) {
          const smallGroup = await this.treeRepository.findOne({
            where: { id: parseInt(smallGroupFieldData.fieldValue) },
            relations: ['parent'],
          });

          // Add the small group parent
          transformedData['parentGroupName'] = smallGroup?.parent?.name || '';
        }

        // Aggregate submission data into a single object, resolving
        // contact-ID fields (e.g. 'fellowshipMembers') to readable names
        Object.assign(
          transformedData,
          this.buildSubmissionDataRecord(submission.submissionData, nameById),
        );

        return transformedData;
      }),
    );

    const reportColumns = report.displayColumns
      ? Object.values(report.displayColumns)
      : []; // Convert columns object to array

    return {
      reportId: report.id,
      data: submissionResponses,
      columns: [
        ...reportColumns,
        { label: 'Submitted At', name: 'submittedAt' },
        { label: 'Submitted By', name: 'submittedBy' },
      ],
      footer: report.footer,
    };
  }

  async getSmallGroupReportSubmissionStatus(
    report: Report,
    startDate?: Date,
    endDate?: Date,
  ): Promise<any> {
    const now = new Date();
    if (!startDate) {
      startDate = new Date(now.setDate(now.getDate() - now.getDay())); // Set to start of the week, e.g., Sunday
    }
    if (!endDate) {
      endDate = new Date(now.setDate(now.getDate() + 6)); // Set to end of the week, e.g., Saturday
    }

    const weekNumber = this.getWeekNumber(startDate);
    const allSmallGroups = await this.getAllSmallGroups();
    const smallGroupIds = allSmallGroups.map((group) => group.id);
    const smallGroupReportId = 1; // TODO: Retrieve this from the DB
    const query = await this.buildSubmissionQuery(
      smallGroupReportId,
      startDate,
      endDate,
      smallGroupIds,
    );

    const submissions: ReportSubmission[] = await query.getMany();
    const submissionResponses = allSmallGroups.map((group) => {
      const submission = submissions.find((sub) =>
        sub.submissionData.some(
          (sd) =>
            sd.reportField.name === 'smallGroupId' &&
            sd.fieldValue === group.id.toString(),
        ),
      );

      const isSubmitted = !!submission;
      const smallGroupFieldData = submission?.submissionData.find(
        (sd) => sd.reportField.name === 'smallGroupId',
      );

      return {
        smallGroupName: group.name,
        weekNumber,
        reportSubmissionStatus: isSubmitted ? 'Submitted' : 'Not Submitted',
        submittedAt: isSubmitted ? submission.submittedAt.toISOString() : '-',
        submittedBy: isSubmitted ? getUserDisplayName(submission.user) : '-',
        missingReports: isSubmitted ? 0 : 1,
      };
    });

    const reportColumns = Object.values(report.displayColumns);

    return {
      reportId: report.id,
      data: submissionResponses,
      columns: [
        ...reportColumns,
        { label: 'Submitted At', name: 'submittedAt' },
        { label: 'Submitted By', name: 'submittedBy' },
      ],
      footer: report.footer,
    };
  }

  async getReportSubmission(reportId: number, submissionId: number) {
    // Fetch the submission with its related user and submissionData (including the reportField for each submissionData)
    const submission = await this.reportSubmissionRepository.findOne({
      where: { id: submissionId, report: { id: reportId } },
      relations: ['user', 'submissionData', 'submissionData.reportField'],
    });

    if (!submission) {
      throw new NotFoundException(
        `Report submission with ID ${submissionId} not found`,
      );
    }

    // Transform submissionData into a structured object, resolving
    // contact-ID fields (e.g. 'fellowshipMembers') to readable names
    const nameById = await this.fetchMemberSelectorContactNames([
      submission.submissionData,
    ]);
    const data = this.buildSubmissionDataRecord(
      submission.submissionData,
      nameById,
    );

    // Extract labels from submissionData
    const labels = submission.submissionData.map((sd) => {
      return {
        name: sd.reportField.name,
        label: sd.reportField.label,
      };
    });

    // Construct and return the response
    return {
      id: submission.id,
      data: data,
      labels: labels,
      submittedAt: submission.submittedAt.toISOString(), // Ensure consistent date formatting
      submittedBy: getUserDisplayName(submission.user),
    };
  }

  /**
   * Fields backed by the 'dynamic_member_selector' widget store a Postgres
   * array of contact IDs as their fieldValue (e.g. '{"51","58","26"}').
   * These helpers resolve those IDs to readable contact names wherever
   * submissionData is turned into a plain data object.
   */
  private isDynamicMemberSelectorField(field: ReportField): boolean {
    return (
      Array.isArray(field.options) &&
      field.options.some((o: any) => o?.type === 'dynamic_member_selector')
    );
  }

  /**
   * Looks up contact names for every dynamic_member_selector field across
   * one or more submissions' submissionData, in a single batched query.
   */
  private async fetchContactNames(
    contactIds: number[],
  ): Promise<Map<number, string>> {
    if (contactIds.length === 0) {
      return new Map();
    }

    const tenantId = this.tenantContext.requireTenant();
    const contacts = await this.contactRepository
      .createQueryBuilder('c')
      .innerJoin('c.person', 'p')
      .where('c.id IN (:...contactIds)', { contactIds })
      .andWhere('c.tenantId = :tenantId', { tenantId })
      .select([
        'c.id AS id',
        'p.firstName AS "firstName"',
        'p.lastName AS "lastName"',
        'p.middleName AS "middleName"',
      ])
      .getRawMany();

    return new Map(contacts.map((c) => [c.id, getPersonFullName(c)]));
  }

  private async fetchMemberSelectorContactNames(
    submissionDataLists: ReportSubmissionData[][],
  ): Promise<Map<number, string>> {
    const contactIds = new Set<number>();
    for (const list of submissionDataLists) {
      for (const sd of list) {
        if (this.isDynamicMemberSelectorField(sd.reportField)) {
          parsePostgresTextArray(sd.fieldValue).forEach((id) => {
            const numericId = Number(id);
            if (!isNaN(numericId)) {
              contactIds.add(numericId);
            }
          });
        }
      }
    }
    return this.fetchContactNames(Array.from(contactIds));
  }

  /**
   * Builds a { fieldName: value } object from submissionData, replacing
   * dynamic_member_selector values with resolved contact names using a
   * name map produced by fetchMemberSelectorContactNames.
   */
  private buildSubmissionDataRecord(
    submissionData: ReportSubmissionData[],
    nameById: Map<number, string>,
  ): Record<string, any> {
    return submissionData.reduce(
      (acc, sd) => {
        if (this.isDynamicMemberSelectorField(sd.reportField)) {
          const ids = parsePostgresTextArray(sd.fieldValue);
          acc[sd.reportField.name] = ids
            .map((id) => nameById.get(Number(id)) || `Unknown (${id})`)
            .join(', ');
        } else {
          acc[sd.reportField.name] = sd.fieldValue;
        }
        return acc;
      },
      {} as Record<string, any>,
    );
  }

  /**
   * Accepts any casing of a report status ('ACTIVE', 'active') and returns the
   * stored enum value, rejecting anything else with a readable error.
   */
  private normalizeStatus(status: unknown): ReportStatus {
    const normalized = String(status).toLowerCase() as ReportStatus;
    if (!Object.values(ReportStatus).includes(normalized)) {
      throw new BadRequestException(`Invalid report status "${status}"`);
    }
    return normalized;
  }

  async updateReport(id: number, updateDto: ReportDto): Promise<Report> {
    const tenantId = this.tenantContext.requireTenant();
    const dto = updateDto as Record<string, any>;

    // Only copy editable columns: clients send back the whole report they
    // fetched, which includes its id and relations.
    const changes: Record<string, any> = {};
    for (const key of ReportsService.EDITABLE_REPORT_KEYS) {
      if (dto[key] !== undefined) changes[key] = dto[key];
    }
    if (changes.status !== undefined) {
      changes.status = this.normalizeStatus(changes.status);
    }

    // One transaction, so a rejected field change leaves the report untouched
    return this.connection.transaction(async (manager) => {
      const reportRepository = manager.getRepository(Report);
      const where = { id, tenant: { id: tenantId } };

      if (!(await reportRepository.findOne({ where }))) {
        throw new NotFoundException(`Report with ID ${id} not found`);
      }
      if (Object.keys(changes).length > 0) {
        await reportRepository.update(id, changes);
      }
      if (dto.fields) {
        await this.updateReportFields(manager, id, dto.fields);
      }

      const updatedReport = await reportRepository.findOne({
        where,
        relations: ['fields', 'targetGroupCategory'],
      });
      updatedReport.fields?.sort((a, b) => a.id - b.id);
      return updatedReport;
    });
  }

  /**
   * Make a report's fields match fieldsData: either a list of fields (the shape
   * GET /reports/:id returns) or an object keyed by field name. Existing fields
   * are matched by id, then name, so they keep the data submitted against them.
   */
  private async updateReportFields(
    manager: EntityManager,
    reportId: number,
    fieldsData: Record<string, any>[] | Record<string, any>,
  ): Promise<void> {
    const incoming: Record<string, any>[] = Array.isArray(fieldsData)
      ? fieldsData
      : Object.entries(fieldsData).map(([name, attributes]) => ({
          ...attributes,
          name,
        }));

    const names = new Set<string>();
    for (const field of incoming) {
      if (typeof field?.name !== 'string' || !field.name.trim()) {
        throw new BadRequestException('Every report field needs a name');
      }
      if (names.has(field.name)) {
        throw new BadRequestException(`Duplicate field name "${field.name}"`);
      }
      names.add(field.name);
    }

    const fieldRepository = manager.getRepository(ReportField);
    const remaining = await fieldRepository.find({
      where: { report: { id: reportId } },
    });
    const take = (match: (field: ReportField) => boolean) => {
      const index = remaining.findIndex(match);
      return index === -1 ? undefined : remaining.splice(index, 1)[0];
    };

    // Resolve all id matches first, so a name match can't claim a field that
    // another entry refers to by id.
    const matches = incoming.map((field) =>
      field.id ? take((f) => f.id === Number(field.id)) : undefined,
    );
    const toSave = incoming.map((field, index) => {
      const entity =
        matches[index] ??
        take((f) => f.name === field.name) ??
        Object.assign(new ReportField(), { report: { id: reportId } });
      for (const key of ReportsService.EDITABLE_FIELD_KEYS) {
        if (field[key] !== undefined) (entity as any)[key] = field[key];
      }
      entity.label = entity.label || entity.name;
      return entity;
    });
    this.validateTotals(toSave);

    // Whatever is left was removed by the user
    if (remaining.length > 0) {
      const withData = await manager.getRepository(ReportSubmissionData).find({
        where: { reportField: { id: In(remaining.map((f) => f.id)) } },
        relations: ['reportField'],
      });
      if (withData.length > 0) {
        const used = [...new Set(withData.map((d) => d.reportField.name))];
        throw new BadRequestException(
          `Cannot remove fields that already have submitted data: ${used.join(
            ', ',
          )}. Set "hidden": true on them instead.`,
        );
      }
      await fieldRepository.delete(remaining.map((f) => f.id));
    }

    if (toSave.length > 0) {
      await fieldRepository.save(toSave);
    }
  }

  /**
   * Send an email with the reports submitted from
   * Monday to Sunday of the current week
   *
   * @param reportId number
   * @param smallGroupIdList number
   * @param parentGroupIdList number
   * @returns string
   */
  async sendWeeklyEmailSummary(
    reportId: number,
    smallGroupIdList?: string,
    parentGroupIdList?: string,
  ): Promise<string> {
    const currentDate = new Date();

    // Get the current day of the week (0 = Sunday, 1 = Monday, ..., 6 = Saturday)
    const currentDayOfWeek = currentDate.getDay();

    // Calculate the date for the Monday of the current week
    const startDate = new Date(currentDate);
    startDate.setDate(currentDate.getDate() - currentDayOfWeek + 1);
    startDate.setHours(0, 0, 0, 0); // Set to midnight

    // Calculate the date for the Sunday of the current week
    const endDate = new Date(startDate);
    endDate.setDate(startDate.getDate() + 6); // Adding 6 days to get to Sunday
    endDate.setHours(23, 59, 59, 999); // Set to 23:59:59.999

    const report = await this.reportRepository.findOne({
      where: { id: reportId },
      relations: ['fields', 'submissions'],
    });

    if (!report) {
      throw new NotFoundException(`Report with ID ${reportId} not found`);
    }
    const reportData: ReportSubmissionsApiResponse =
      await this.getSmallGroupSummaryAttendance(
        report,
        startDate,
        endDate,
        smallGroupIdList,
        parentGroupIdList,
      );
    // Extract the columns from the reportData
    const columns = reportData.columns;

    // Group the reports by zone
    const reportsByZone: { [key: string]: Record<string, any>[] } = {};

    reportData.data.forEach((report) => {
      const zoneName = report.parentGroupName || 'Other'; // Use 'Other' as the default zone name if not specified
      if (!reportsByZone[zoneName]) {
        reportsByZone[zoneName] = [];
      }
      reportsByZone[zoneName].push(report);
    });

    // Initialize the table HTML
    let tableHTML = `
      <table>
        <thead>
          <tr>
            ${columns.map((column) => `<th>${column.label}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
    `;

    // Iterate through the reports by zone and populate the table rows
    Object.entries(reportsByZone).forEach(([zoneName, zoneReports]) => {
      tableHTML += `<tr><th colspan="${columns.length}">${zoneName}</th></tr>`;
      zoneReports.forEach((report) => {
        tableHTML += `
          <tr>
            ${columns
              .map((column) => `<td>${report[column.name]}</td>`)
              .join('')}
          </tr>
        `;
      });
    });

    // Close the table HTML
    tableHTML += `
        </tbody>
      </table>
    `;

    // Create the complete HTML email content
    const fullHTML = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Weekly MC Reports</title>
        <style>
            table {
                font-family: Arial, sans-serif;
                border-collapse: collapse;
                width: 100%;
            }
    
            th, td {
                border: 1px solid #dddddd;
                text-align: left;
                padding: 8px;
            }
    
            th {
                background-color: #f2f2f2;
            }
    
            tr:nth-child(even) {
                background-color: #f2f2f2;
            }
    
            h1 {
                font-size: 24px;
            }
        </style>
        </head>
        <body>
          <h1>Weekly MC Reports</h1>
          ${tableHTML}
        </body>
      </html>
    `;

    const usersWithRole = await this.usersService.findByRole('Report Champion');
    const emailAddresses = usersWithRole.map((user) => user.username);
    if (!emailAddresses.length) {
      return 'Error | Weekly email not sent';
    }
    const mailerData = {
      to: emailAddresses.join(', '),
      subject: 'Project Zoe | Weekly MC Reports Submitted',
      html: fullHTML,
    };

    sendEmail(mailerData);
    return 'Weekly email sent successfully';
  }

  sendMail(to: string, subject: string, mailArgs: any) {
    const mailerData: IEmail = {
      to: to,
      subject: subject,
      html: `
            <p>Hello ${mailArgs.fullName},</p></br>
            <p>Your report has been successfully submitted on ${mailArgs.submissionDate}!</p></br>
        `,
    };
    return sendEmail(mailerData);
  }

  async getMySubmissions(
    user: any,
    options: { limit?: number; offset?: number; reportId?: number },
  ): Promise<any> {
    const { limit = 20, offset = 0, reportId } = options;
    const where: any = { user: { id: user.id } };

    if (reportId) {
      where.report = { id: reportId };
    }

    const submissions = await this.reportSubmissionRepository.find({
      where,
      relations: [
        'report',
        'submissionData',
        'submissionData.reportField',
        'group',
        'user',
      ],
      order: { submittedAt: 'DESC' },
      skip: offset,
      take: limit,
    });

    const total = await this.reportSubmissionRepository.count({ where });

    const nameById = await this.fetchMemberSelectorContactNames(
      submissions.map((s) => s.submissionData),
    );

    return {
      submissions: submissions.map((submission) => ({
        id: submission.id,
        reportId: submission.report.id,
        reportName: submission.report.name,
        groupId: submission.group?.id || null,
        groupName: submission.group?.name || null,
        submittedAt: submission.submittedAt,
        submittedBy: {
          id: submission.user.id,
          name: getUserDisplayName(submission.user),
        },
        status: ReportStatus.SUBMITTED,
        data: this.buildSubmissionDataRecord(
          submission.submissionData,
          nameById,
        ),
        canEdit: false, // submission.user.id === user.id // User can edit their own submissions. @TODOKEY: Temporarily disabled
      })),
      pagination: {
        total,
        limit,
        offset,
        hasMore: total > offset + limit,
      },
    };
  }

  async getMyGroupsSubmissions(
    user: any,
    options: {
      reportId?: number;
      limit?: number;
      offset?: number;
      startDate?: Date;
      endDate?: Date;
    },
  ): Promise<any> {
    const { reportId, limit = 20, offset = 0, startDate, endDate } = options;

    // Get user's accessible groups using the new permission system
    const userGroupIds = await this.getUserAccessibleGroups(user);

    const where: any = {};
    if (reportId) {
      where.report = { id: reportId };
    }
    // @TODO TEMPORARY: Comment out group filtering to see all submissions
    if (userGroupIds.length > 0) {
      where.group = { id: In(userGroupIds) };
    } else {
      return {
        submissions: [],
        columns: [],
        pagination: { total: 0, limit, offset, hasMore: false },
      };
    }

    const submissions = await this.reportSubmissionRepository.find({
      where,
      relations: [
        'report',
        'user',
        'submissionData',
        'submissionData.reportField',
        'group',
      ],
      order: { submittedAt: 'DESC' },
    });

    // Apply date filtering
    let filteredSubmissions = submissions;
    if (startDate || endDate) {
      filteredSubmissions = submissions.filter((sub) => {
        if (startDate && sub.submittedAt < startDate) return false;
        if (endDate && sub.submittedAt > endDate) return false;
        return true;
      });
    }

    const total = filteredSubmissions.length;

    // Apply pagination
    const paginatedSubmissions = filteredSubmissions.slice(
      offset,
      offset + limit,
    );

    // Fetch report fields to build columns (if reportId specified)
    let columns = [];
    if (reportId) {
      const report = await this.reportRepository.findOne({
        where: { id: reportId },
        relations: ['fields'],
      });

      if (report?.fields) {
        report.fields.sort((a, b) => a.id - b.id);
        columns = report.fields.map((field) => ({
          name: field.name,
          label: field.label || field.name,
        }));
      }
    }

    const nameById = await this.fetchMemberSelectorContactNames(
      paginatedSubmissions.map((s) => s.submissionData),
    );

    return {
      submissions: paginatedSubmissions.map((submission) => ({
        id: submission.id,
        reportId: submission.report.id,
        reportName: submission.report.name,
        groupId: submission.group?.id || null,
        groupName: submission.group?.name || null,
        submittedAt: submission.submittedAt,
        submittedBy: {
          id: submission.user.id,
          name: getUserDisplayName(submission.user),
        },
        status: ReportStatus.SUBMITTED,
        data: this.buildSubmissionDataRecord(
          submission.submissionData,
          nameById,
        ),
        canEdit: false,
      })),
      columns,
      pagination: {
        total,
        limit,
        offset,
        hasMore: total > offset + limit,
      },
    };
  }

  async getSubmissionDetails(submissionId: number, user: any): Promise<any> {
    const submission = await this.reportSubmissionRepository.findOne({
      where: { id: submissionId },
      relations: [
        'report',
        'user',
        'submissionData',
        'submissionData.reportField',
      ],
    });

    if (!submission) {
      throw new NotFoundException('Submission not found');
    }

    // Check if user has permission to view this submission
    // TODO: Implement permission check

    const nameById = await this.fetchMemberSelectorContactNames([
      submission.submissionData,
    ]);
    const data = this.buildSubmissionDataRecord(
      submission.submissionData,
      nameById,
    );

    return {
      id: submission.id,
      reportId: submission.report.id,
      reportName: submission.report.name,
      submittedAt: submission.submittedAt,
      submittedBy: getUserDisplayName(submission.user),
      status: ReportStatus.SUBMITTED,
      groupId: submission.group?.id,
      data,
    };
  }

  private async validateUserGroupPermission(
    user: UserDto,
    groupId: number,
    categoryId?: number,
  ): Promise<boolean> {
    const membership = await this.groupMembershipRepo.findOne({
      where: {
        contactId: user.contactId,
        group: { id: groupId },
      },
      relations: ['group', 'group.category'],
    });

    if (
      membership &&
      (!categoryId || membership.group.category?.id === categoryId)
    ) {
      return true;
    }

    // hasPermissionForGroup only checks leadership ancestry, not category, so
    // the target group's category must be re-checked here before allowing the
    // hierarchical fallback (otherwise an ancestor leader could submit for a
    // descendant group in the wrong category).
    if (categoryId) {
      const targetGroup = await this.treeRepository.findOne({
        where: { id: groupId },
        relations: ['category'],
      });
      if (targetGroup?.category?.id !== categoryId) {
        return false;
      }
    }

    // Allow users who lead a group higher in the hierarchy (e.g. a FOB or
    // Zone leader submitting on behalf of a Location/MC nested beneath them).
    // First confirm the target group is in the required category so a structural
    // leader cannot be authorized for a group in the wrong category.
    if (categoryId) {
      const targetGroup = await this.treeRepository.findOne({
        where: { id: groupId },
        relations: ['category'],
      });
      if (!targetGroup || targetGroup.category?.id !== categoryId) {
        return false;
      }
    }

    return this.groupPermissionsService.hasPermissionForGroup(user, groupId);
  }

  private async getUserGroupsInCategory(
    contactId: number,
    categoryId: number,
  ): Promise<Group[]> {
    const memberships = await this.groupMembershipRepo.find({
      where: {
        contactId,
        group: { category: { id: categoryId } },
      },
      relations: ['group', 'group.category'],
    });

    return memberships.map((membership) => membership.group);
  }

  /**
   * Filter reports based on user's group permissions
   * Users can see reports for categories they have access to via group leadership
   */
  private async filterReportsByUserPermissions(
    reports: Report[],
    user: UserDto,
  ): Promise<Report[]> {
    try {
      // Get user's manageable groups
      const userManageableGroups = await this.getUserManageableGroups(user);

      if (userManageableGroups.length === 0) {
        return []; // No manageable groups = no reports
      }

      // Get categories for these groups (including parent categories)
      const userCategories =
        await this.groupTreeService.getCategoriesForGroups(
          userManageableGroups,
        );

      // Filter reports by target group category
      const accessibleReports = reports.filter((report) => {
        // If report has no target category, user can see it (global report)
        if (!report.targetGroupCategory) {
          return true;
        }

        // Check if user has access to this report's target category
        return userCategories.includes(report.targetGroupCategory.name);
      });

      return accessibleReports;
    } catch (error) {
      console.error('Error filtering reports by user permissions:', error);
      return []; // Return empty array on error for security
    }
  }

  /**
   * Get groups that user can manage (submit reports for)
   */
  private async getUserManageableGroups(user: UserDto): Promise<number[]> {
    try {
      // Get user's direct leadership groups
      const memberships = await this.groupMembershipRepo.find({
        where: {
          contactId: user.contactId,
          membershipType: MembershipType.Leader,
        },
        select: ['groupId'],
      });

      const leadershipGroups = memberships.map((m) => m.groupId);

      // Expand to include all descendant groups
      return await this.groupTreeService.getGroupAndAllChildren(
        leadershipGroups,
      );
    } catch (error) {
      this.logger.error(error, {
        operation: 'getUserManageableGroups',
        userId: user.id,
        contactId: user.contactId,
        resource: 'user_groups',
      });
      return [];
    }
  }

  /**
   * Get groups that user can access for viewing submissions
   */
  private async getUserAccessibleGroups(user: UserDto): Promise<number[]> {
    try {
      // For now, viewable groups = manageable groups
      // In the future, this could be expanded to include view-only permissions
      return await this.getUserManageableGroups(user);
    } catch (error) {
      this.logger.error(error, {
        operation: 'getUserAccessibleGroups',
        userId: user.id,
        contactId: user.contactId,
        resource: 'user_groups',
      });
      return [];
    }
  }

  async getWeeklyMcaSummary(user: UserDto): Promise<{
    total: number;
    breakdown: { groupId: number; groupName: string; total: number }[];
    weekStart: string;
    weekEnd: string;
    reportFound: boolean;
  }> {
    const tenantId = this.tenantContext.requireTenant();

    // The MC Attendance Report's actual reporting week runs Wednesday to
    // the following Tuesday (due Wednesdays, with a Sun-Tue catch-up
    // window for the Wednesday that just passed -- see
    // REPORT_DUE_DAY_OF_WEEK). reportingPeriod is stored as the Sunday
    // that falls *inside* that cycle -- 4 days after its Wednesday, not
    // the Sunday before it -- so periodStart is what we query by, while
    // weekStart/weekEnd (its Wednesday..Tuesday equivalent, periodStart
    // minus 4 days) is what gets displayed to the user.
    const periodStart = this.getDueDayAwarePeriodStart(
      new Date(),
      ReportsService.MCA_REPORT_NAME,
      'weekly',
    );
    const weekStart = new Date(periodStart);
    weekStart.setDate(weekStart.getDate() - 4);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekEnd.getDate() + 6);

    const emptyResult = {
      total: 0,
      breakdown: [] as { groupId: number; groupName: string; total: number }[],
      weekStart: this.formatDateKey(weekStart),
      weekEnd: this.formatDateKey(weekEnd),
    };

    const attendanceField = await this.reportFieldRepository
      .createQueryBuilder('field')
      .innerJoinAndSelect('field.report', 'report')
      .where('LOWER(field.label) = LOWER(:label)', {
        label: ReportsService.MCA_FIELD_LABEL,
      })
      .andWhere('LOWER(report.name) = LOWER(:reportName)', {
        reportName: ReportsService.MCA_REPORT_NAME,
      })
      .andWhere('report.status = :status', { status: ReportStatus.ACTIVE })
      .andWhere('report.tenant = :tenantId', { tenantId })
      .getOne();

    if (!attendanceField) {
      this.logger.business(
        'warn',
        'MCA field not found for tenant; skipping weekly summary',
        {
          operation: 'getWeeklyMcaSummary',
          metadata: {
            tenantId,
            reportName: ReportsService.MCA_REPORT_NAME,
            fieldLabel: ReportsService.MCA_FIELD_LABEL,
          },
        },
      );
      return { ...emptyResult, reportFound: false };
    }

    const groupIds = await this.getUserManageableGroups(user);
    if (groupIds.length === 0) {
      return { ...emptyResult, reportFound: true };
    }

    const fieldId = attendanceField.id;
    const reportId = attendanceField.report.id;

    // Filter by reportingPeriod, not submittedAt: reportingPeriod is the
    // period submitReport deliberately assigned this submission to
    // (including MC's Wednesday due-day catch-up window -- see
    // REPORT_DUE_DAY_OF_WEEK), while submittedAt is just when it was
    // physically typed in. A Sunday catch-up submission is stored against
    // *last* week's reportingPeriod on purpose; bucketing by submittedAt
    // here would wrongly fold it into this week's total.
    const submissions = await this.reportSubmissionRepository
      .createQueryBuilder('submission')
      .innerJoinAndSelect('submission.group', 'group')
      .innerJoin('submission.report', 'submissionReport')
      .innerJoinAndSelect(
        'submission.submissionData',
        'submissionData',
        'submissionData.reportField = :fieldId',
        { fieldId },
      )
      .where('submission.report = :reportId', { reportId })
      .andWhere('group.id IN (:...groupIds)', { groupIds })
      .andWhere('submission.reportingPeriod = :period', {
        period: this.formatDateKey(periodStart),
      })
      .andWhere('submissionReport.tenant = :tenantId', { tenantId })
      .andWhere('group.tenant = :tenantId', { tenantId })
      .getMany();

    let total = 0;
    const breakdownMap = new Map<
      number,
      { groupId: number; groupName: string; total: number }
    >();

    for (const submission of submissions) {
      for (const sd of submission.submissionData) {
        const raw = sd.fieldValue;
        const text = String(raw).trim();
        const num = typeof raw === 'number' ? raw : Number(text);
        if (text === '' || !Number.isFinite(num)) continue;

        total += num;
        const group = submission.group;
        const existing = breakdownMap.get(group.id);
        if (existing) {
          existing.total += num;
        } else {
          breakdownMap.set(group.id, {
            groupId: group.id,
            groupName: group.name,
            total: num,
          });
        }
      }
    }
    return {
      total,
      breakdown: Array.from(breakdownMap.values()).sort(
        (a, b) => b.total - a.total,
      ),
      weekStart: emptyResult.weekStart,
      weekEnd: emptyResult.weekEnd,
      reportFound: true,
    };
  }

  async getMcSubmissionCompliance(
    user: UserDto,
    from?: Date,
    to?: Date,
  ): Promise<McComplianceResponse> {
    const tenantId = this.tenantContext.requireTenant();
    const rangeEnd = to ?? new Date();
    const earliestAllowed = this.subtractWeeks(
      rangeEnd,
      ReportsService.COMPLIANCE_MAX_WEEKS_LOOKBACK,
    );
    const rangeStart = from && from > earliestAllowed ? from : earliestAllowed;
    const weekStarts = this.getReportingWeekStarts(rangeStart, rangeEnd);
    if (weekStarts.length === 0) {
      return { weekStarts: [], groups: [] };
    }
    const weekStartIsoList = weekStarts.map((d) => this.formatDateKey(d));
    const currentWeekIso = weekStartIsoList[weekStartIsoList.length - 1];

    const groupIds = await this.getUserManageableGroups(user);
    if (groupIds.length === 0) {
      return { weekStarts: weekStartIsoList, groups: [] };
    }

    const mcGroups = await this.treeRepository.find({
      where: {
        id: In(groupIds),
        category: { purpose: GroupCategoryPurpose.FELLOWSHIP } as any,
        tenant: { id: tenantId } as any,
      },
      relations: ['category'],
    });
    if (mcGroups.length === 0) {
      return { weekStarts: weekStartIsoList, groups: [] };
    }
    const mcGroupIds = mcGroups.map((g) => g.id);

    const attendanceReport = await this.reportRepository
      .createQueryBuilder('report')
      .where('LOWER(report.name) = LOWER(:reportName)', {
        reportName: ReportsService.MCA_REPORT_NAME,
      })
      .andWhere('report.status = :status', { status: ReportStatus.ACTIVE })
      .andWhere('report.tenant = :tenantId', { tenantId })
      .getOne();
    if (!attendanceReport) {
      return { weekStarts: weekStartIsoList, groups: [] };
    }

    // Bucket by the stored reportingPeriod, not submittedAt: reportingPeriod
    // is the period submitReport deliberately assigned each submission to
    // (including MC's Wednesday due-day catch-up window -- see
    // REPORT_DUE_DAY_OF_WEEK), so it's the authoritative answer to "which
    // week did this cover." Deriving the bucket from submittedAt instead
    // would mark a legitimately-covered week as missed whenever a late
    // catch-up submission's timestamp falls in the following week.
    const submissions = await this.reportSubmissionRepository.find({
      where: {
        report: { id: attendanceReport.id },
        group: { id: In(mcGroupIds) },
        reportingPeriod: In(weekStartIsoList),
      },
      relations: ['group'],
    });

    const submittedWeeksByGroup = new Map<number, Set<string>>();
    for (const submission of submissions) {
      const groupId = submission.group.id;
      const weekKey = submission.reportingPeriod;
      if (!submittedWeeksByGroup.has(groupId)) {
        submittedWeeksByGroup.set(groupId, new Set());
      }
      submittedWeeksByGroup.get(groupId).add(weekKey);
    }

    const leaderNameByGroupId =
      await this.getMcLeaderNamesByGroupId(mcGroupIds);

    const groups: McComplianceGroupStatus[] = mcGroups
      .map((group) => {
        const submittedWeeks =
          submittedWeeksByGroup.get(group.id) ?? new Set<string>();
        const missedWeeks = weekStartIsoList.filter(
          (week) => !submittedWeeks.has(week),
        );

        return {
          groupId: group.id,
          groupName: group.name,
          leaderName: leaderNameByGroupId.get(group.id) ?? 'No leader assigned',
          weeksInRange: weekStartIsoList.length,
          weeksMissed: missedWeeks.length,
          missedWeeks,
          missingCurrentWeek: missedWeeks.includes(currentWeekIso),
        };
      })
      .filter((group) => group.weeksMissed > 0)
      .sort((a, b) => b.weeksMissed - a.weeksMissed);

    return { weekStarts: weekStartIsoList, groups };
  }

  private getReportingWeekStarts(from: Date, to: Date): Date[] {
    const weeks: Date[] = [];
    let cursor = this.getStartOfWeek(from);
    const lastWeekStart = this.getStartOfWeek(to);

    while (cursor <= lastWeekStart) {
      weeks.push(new Date(cursor));
      cursor = new Date(cursor);
      cursor.setDate(cursor.getDate() + 7);
    }
    return weeks;
  }

  private subtractWeeks(date: Date, weeks: number): Date {
    const result = new Date(date);
    result.setDate(result.getDate() - weeks * 7);
    return result;
  }

  private async getMcLeaderNamesByGroupId(
    groupIds: number[],
  ): Promise<Map<number, string>> {
    const leaderMemberships = await this.groupMembershipRepo.find({
      where: {
        groupId: In(groupIds),
        membershipType: MembershipType.Leader,
        isActive: true,
        group: { tenant: { id: this.tenantContext.requireTenant() } as any },
      },
      order: { groupId: 'ASC', id: 'ASC' },
    });
    if (leaderMemberships.length === 0) {
      return new Map<number, string>();
    }

    const contactIds = [...new Set(leaderMemberships.map((m) => m.contactId))];
    const nameByContactId = await this.fetchContactNames(contactIds);

    const leaderNameByGroupId = new Map<number, string>();
    for (const membership of leaderMemberships) {
      // A group could have more than one active leader; first one wins —
      // consistent with how the rest of this file treats "the" MC leader.
      if (!leaderNameByGroupId.has(membership.groupId)) {
        leaderNameByGroupId.set(
          membership.groupId,
          nameByContactId.get(membership.contactId) ?? 'Unknown leader',
        );
      }
    }
    return leaderNameByGroupId;
  }
}
