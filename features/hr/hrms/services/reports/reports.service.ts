import { prisma } from '@/lib/prisma';
import {
  HRMS_ATTENDANCE_START_DATE_KEY,
  SHORT_ATTENDANCE_THRESHOLD_PERCENT,
} from '../../config';
import {
  countWorkingDaysInMonth,
  formatDateKeyInTimezone,
  formatMinutesOfDay12h,
  formatTime12hInTimezone,
  getMinutesOfDayInTimezone,
  getMonthDateBounds,
} from '../../utils/dateTime';
import { buildExcelSpreadsheetXml, buildUtf8Csv } from '../../utils/csvExport';
import { normalizePagination } from '../../utils/pagination';
import { getOrInitHrmsPolicy } from '../attendance/policy.service';
import type {
  AttendanceCheckInMethod,
  AttendanceStatus,
  EmployeeMonthlyAttendanceSummaryDTO,
  HrmsMonthlyReportDTO,
  LeaveReportSummaryRowDTO,
  MonthlyAttendancePunchLogDTO,
} from '../../types';

/**
 * Computes effective working days for an employee in a month, honoring their join date (`createdAt`)
 * so mid-month joiners are never penalized for days before joining.
 */
export function calculateEmployeeEffectiveWorkingDays(params: {
  monthKey: string;
  workingDaysCsv: string;
  holidayDateKeys: Set<string>;
  joinedAt: Date;
  timeZone: string;
  capAtToday?: boolean;
  minEffectiveDateKey?: string;
  referenceDate?: Date;
}): number {
  const joinDateKey = formatDateKeyInTimezone(params.joinedAt, params.timeZone);
  const effectiveStartKey =
    params.minEffectiveDateKey && params.minEffectiveDateKey > joinDateKey
      ? params.minEffectiveDateKey
      : joinDateKey;
  return countWorkingDaysInMonth({
    monthKey: params.monthKey,
    workingDaysCsv: params.workingDaysCsv,
    holidayDateKeys: params.holidayDateKeys,
    capAtToday: params.capAtToday ?? true,
    timeZone: params.timeZone,
    minStartDateKey: effectiveStartKey,
    referenceDate: params.referenceDate,
  });
}

export async function generateHrmsMonthlyReport(params: {
  workspaceId: string;
  monthKey: string;
  departmentId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  includeAllForExport?: boolean;
}): Promise<HrmsMonthlyReportDTO> {
  const policy = await getOrInitHrmsPolicy(params.workspaceId);
  const bounds = getMonthDateBounds(params.monthKey, policy.timezone);
  const year = Number(bounds.monthKey.slice(0, 4));
  const { page, pageSize, skip, take } = normalizePagination({
    page: params.page,
    pageSize: params.includeAllForExport ? 500 : params.pageSize,
    maxPageSize: params.includeAllForExport ? 500 : 50,
  });

  const userWhere = {
    workspaceId: params.workspaceId,
    deletedAt: null,
    status: 'ACTIVE' as const,
    ...(params.departmentId ? { departmentId: params.departmentId } : {}),
    ...(params.search?.trim()
      ? {
          OR: [
            { name: { contains: params.search.trim(), mode: 'insensitive' as const } },
            { employeeCode: { contains: params.search.trim(), mode: 'insensitive' as const } },
            { email: { contains: params.search.trim(), mode: 'insensitive' as const } },
          ],
        }
      : {}),
  };

  const [totalEmployees, pagedEmployees, holidays] = await Promise.all([
    prisma.user.count({ where: userWhere }),
    prisma.user.findMany({
      where: userWhere,
      select: {
        id: true,
        name: true,
        employeeCode: true,
        createdAt: true,
        department: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
      skip: params.includeAllForExport ? 0 : skip,
      take: params.includeAllForExport ? 500 : take,
    }),
    prisma.holiday.findMany({
      where: {
        workspaceId: params.workspaceId,
        dateKey: { gte: bounds.startDateKey, lte: bounds.endDateKey },
      },
      include: { createdBy: { select: { name: true } } },
      orderBy: { dateKey: 'asc' },
    }),
  ]);

  const holidayDateKeys = new Set(holidays.map((h) => h.dateKey));
  const workingDaysInMonth = countWorkingDaysInMonth({
    monthKey: bounds.monthKey,
    workingDaysCsv: policy.workingDaysCsv,
    holidayDateKeys,
    capAtToday: true,
    timeZone: policy.timezone,
    minStartDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
  });

  const employeeIds = pagedEmployees.map((e) => e.id);

  // Scoped pushdown queries: ONLY load records belonging to the selected paginated employee slice & department.
  const [records, leaveBalances, leaveRequests, aggregateHours] =
    employeeIds.length > 0
      ? await Promise.all([
          prisma.attendanceRecord.findMany({
            where: {
              workspaceId: params.workspaceId,
              userId: { in: employeeIds },
              dateKey: { gte: bounds.startDateKey, lte: bounds.endDateKey },
            },
            select: {
              userId: true,
              dateKey: true,
              checkInTime: true,
              checkOutTime: true,
              status: true,
              workHours: true,
              overtimeHours: true,
              isLate: true,
              lateByMinutes: true,
              checkInMethod: true,
            },
            orderBy: { dateKey: 'desc' },
          }),
          prisma.leaveBalance.findMany({
            where: {
              workspaceId: params.workspaceId,
              userId: { in: employeeIds },
              year,
            },
            select: {
              userId: true,
              clUsed: true,
              slUsed: true,
              elUsed: true,
              compOffUsed: true,
              lopUsed: true,
            },
          }),
          prisma.leaveRequest.findMany({
            where: {
              workspaceId: params.workspaceId,
              userId: { in: employeeIds },
              fromDateKey: { lte: bounds.endDateKey },
              toDateKey: { gte: bounds.startDateKey },
            },
            select: {
              userId: true,
              status: true,
            },
          }),
          prisma.attendanceRecord.aggregate({
            where: {
              workspaceId: params.workspaceId,
              dateKey: { gte: bounds.startDateKey, lte: bounds.endDateKey },
              user: userWhere,
            },
            _sum: { workHours: true, overtimeHours: true },
          }),
        ])
      : [[], [], [], { _sum: { workHours: 0, overtimeHours: 0 } }];

  const recordsByUser = new Map<string, typeof records>();
  for (const r of records) {
    const arr = recordsByUser.get(r.userId);
    if (arr) arr.push(r);
    else recordsByUser.set(r.userId, [r]);
  }

  const balanceByUser = new Map(leaveBalances.map((b) => [b.userId, b]));
  const leavesByUser = new Map<string, typeof leaveRequests>();
  for (const lr of leaveRequests) {
    const arr = leavesByUser.get(lr.userId);
    if (arr) arr.push(lr);
    else leavesByUser.set(lr.userId, [lr]);
  }

  const attendanceRows: EmployeeMonthlyAttendanceSummaryDTO[] = pagedEmployees.map(
    (emp) => {
      const effectiveWorkingDays = calculateEmployeeEffectiveWorkingDays({
        monthKey: bounds.monthKey,
        workingDaysCsv: policy.workingDaysCsv,
        holidayDateKeys,
        joinedAt: emp.createdAt,
        timeZone: policy.timezone,
        capAtToday: true,
        minEffectiveDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
      });

      const userRecs = recordsByUser.get(emp.id) ?? [];
      let presentDays = 0;
      let lateDays = 0;
      let halfDays = 0;
      let onLeaveDays = 0;
      let explicitAbsent = 0;
      let totalWorkHours = 0;
      let totalOvertimeHours = 0;
      let checkInMinutesSum = 0;
      let checkInCount = 0;
      let checkOutMinutesSum = 0;
      let checkOutCount = 0;

      const dailyLogs: MonthlyAttendancePunchLogDTO[] = [];

      for (const rec of userRecs) {
        totalWorkHours += rec.workHours;
        totalOvertimeHours += rec.overtimeHours;
        if (rec.status === 'PRESENT') presentDays += 1;
        else if (rec.status === 'LATE') {
          lateDays += 1;
          presentDays += 1;
        } else if (rec.status === 'HALF_DAY') {
          halfDays += 1;
        } else if (rec.status === 'ON_LEAVE') {
          onLeaveDays += 1;
        } else if (rec.status === 'ABSENT') {
          explicitAbsent += 1;
        }

        if (rec.checkInTime) {
          checkInMinutesSum += getMinutesOfDayInTimezone(rec.checkInTime, policy.timezone);
          checkInCount += 1;
        }
        if (rec.checkOutTime) {
          checkOutMinutesSum += getMinutesOfDayInTimezone(rec.checkOutTime, policy.timezone);
          checkOutCount += 1;
        }

        dailyLogs.push({
          dateKey: rec.dateKey,
          checkInTime: rec.checkInTime ? rec.checkInTime.toISOString() : null,
          checkOutTime: rec.checkOutTime ? rec.checkOutTime.toISOString() : null,
          status: rec.status as AttendanceStatus,
          workHours: Number(rec.workHours.toFixed(2)),
          overtimeHours: Number(rec.overtimeHours.toFixed(2)),
          isLate: rec.isLate,
          lateByMinutes: rec.lateByMinutes,
          checkInMethod: rec.checkInMethod as AttendanceCheckInMethod,
        });
      }

      const latestPunch = userRecs.find((r) => r.checkInTime || r.checkOutTime) ?? null;
      const avgCheckInTime =
        checkInCount > 0 ? formatMinutesOfDay12h(checkInMinutesSum / checkInCount) : null;
      const avgCheckOutTime =
        checkOutCount > 0 ? formatMinutesOfDay12h(checkOutMinutesSum / checkOutCount) : null;

      const attendedCredit = presentDays + halfDays * 0.5;
      const derivedAbsent = Math.max(
        explicitAbsent,
        Math.max(0, effectiveWorkingDays - (presentDays + halfDays + onLeaveDays))
      );
      const attendancePercentage =
        effectiveWorkingDays > 0
          ? Math.min(100, Math.round((attendedCredit / effectiveWorkingDays) * 100))
          : 100;

      return {
        userId: emp.id,
        employeeName: emp.name,
        employeeCode: emp.employeeCode,
        departmentName: emp.department?.name ?? null,
        workingDaysCount: effectiveWorkingDays,
        presentDays,
        lateDays,
        halfDays,
        absentDays: derivedAbsent,
        onLeaveDays,
        totalWorkHours: Number(totalWorkHours.toFixed(2)),
        totalOvertimeHours: Number(totalOvertimeHours.toFixed(2)),
        attendancePercentage,
        shortAttendanceFlag:
          effectiveWorkingDays > 0 &&
          attendancePercentage < SHORT_ATTENDANCE_THRESHOLD_PERCENT,
        latestCheckInTime: latestPunch?.checkInTime
          ? latestPunch.checkInTime.toISOString()
          : null,
        latestCheckOutTime: latestPunch?.checkOutTime
          ? latestPunch.checkOutTime.toISOString()
          : null,
        latestPunchDateKey: latestPunch?.dateKey ?? null,
        latestPunchStatus: (latestPunch?.status as AttendanceStatus | undefined) ?? null,
        latestIsLate: latestPunch?.isLate ?? false,
        latestLateByMinutes: latestPunch?.lateByMinutes ?? 0,
        avgCheckInTime,
        avgCheckOutTime,
        dailyLogs,
      };
    }
  );

  const leaveRows: LeaveReportSummaryRowDTO[] = pagedEmployees.map((emp) => {
    const bal = balanceByUser.get(emp.id);
    const reqs = leavesByUser.get(emp.id) ?? [];
    return {
      userId: emp.id,
      employeeName: emp.name,
      employeeCode: emp.employeeCode,
      departmentName: emp.department?.name ?? null,
      clUsed: bal?.clUsed ?? 0,
      slUsed: bal?.slUsed ?? 0,
      elUsed: bal?.elUsed ?? 0,
      compOffUsed: bal?.compOffUsed ?? 0,
      lopUsed: bal?.lopUsed ?? 0,
      pendingCount: reqs.filter((r) => r.status === 'PENDING').length,
      approvedCount: reqs.filter((r) => r.status === 'APPROVED').length,
      rejectedCount: reqs.filter((r) => r.status === 'REJECTED').length,
    };
  });

  const shortAttendanceCount = attendanceRows.filter(
    (r) => r.shortAttendanceFlag
  ).length;
  const averageAttendanceRate =
    attendanceRows.length > 0
      ? Math.round(
          attendanceRows.reduce((acc, r) => acc + r.attendancePercentage, 0) /
            attendanceRows.length
        )
      : 100;

  const totalPages = Math.max(1, Math.ceil(totalEmployees / pageSize));

  return {
    monthKey: bounds.monthKey,
    timezone: policy.timezone,
    startDateKey: bounds.startDateKey,
    endDateKey: bounds.endDateKey,
    workingDaysInMonth,
    holidaysInMonth: holidays.map((h) => ({
      id: h.id,
      workspaceId: h.workspaceId,
      name: h.name,
      date: h.date.toISOString(),
      dateKey: h.dateKey,
      type: h.type,
      description: h.description,
      isOptional: h.isOptional,
      createdByName: h.createdBy?.name ?? null,
      createdAt: h.createdAt.toISOString(),
    })),
    attendanceRows,
    leaveRows,
    totalEmployees,
    page: Math.min(page, totalPages),
    pageSize,
    totalPages,
    shortAttendanceCount,
    averageAttendanceRate,
    totalWorkHoursAll: Number((aggregateHours._sum.workHours ?? 0).toFixed(2)),
    totalOvertimeHoursAll: Number((aggregateHours._sum.overtimeHours ?? 0).toFixed(2)),
  };
}

export function buildMonthlyAttendanceExport(
  report: HrmsMonthlyReportDTO,
  format: 'csv' | 'excel'
): { content: string; fileName: string; mimeType: string } {
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'Working Days',
    'Present Days',
    'Late Days',
    'Half Days',
    'Absent Days',
    'On Leave Days',
    'Latest Punch Date',
    'Latest Check-In',
    'Latest Check-Out',
    'Avg Check-In',
    'Avg Check-Out',
    'Total Work Hours',
    'Overtime Hours',
    'Attendance %',
    'Short Attendance (<75%)',
  ];

  const rows = report.attendanceRows.map((r) => [
    r.employeeCode ?? '',
    r.employeeName,
    r.departmentName ?? '',
    r.workingDaysCount,
    r.presentDays,
    r.lateDays,
    r.halfDays,
    r.absentDays,
    r.onLeaveDays,
    r.latestPunchDateKey ?? '',
    r.latestCheckInTime
      ? formatTime12hInTimezone(new Date(r.latestCheckInTime), report.timezone)
      : '',
    r.latestCheckOutTime
      ? formatTime12hInTimezone(new Date(r.latestCheckOutTime), report.timezone)
      : '',
    r.avgCheckInTime ?? '',
    r.avgCheckOutTime ?? '',
    r.totalWorkHours,
    r.totalOvertimeHours,
    `${r.attendancePercentage}%`,
    r.shortAttendanceFlag ? 'YES' : 'NO',
  ]);

  if (format === 'excel') {
    return {
      content: buildExcelSpreadsheetXml(
        `Attendance_${report.monthKey}`,
        headers,
        rows
      ),
      fileName: `hrms-attendance-${report.monthKey}.xls`,
      mimeType: 'application/vnd.ms-excel;charset=utf-8',
    };
  }

  return {
    content: buildUtf8Csv(headers, rows),
    fileName: `hrms-attendance-${report.monthKey}.csv`,
    mimeType: 'text/csv;charset=utf-8',
  };
}

export function buildLeaveSummaryExport(
  report: HrmsMonthlyReportDTO,
  format: 'csv' | 'excel'
): { content: string; fileName: string; mimeType: string } {
  const headers = [
    'Employee Code',
    'Employee Name',
    'Department',
    'CL Used',
    'SL Used',
    'EL Used',
    'Comp-Off Used',
    'LOP Used',
    'Pending Requests',
    'Approved Requests',
    'Rejected Requests',
  ];

  const rows = report.leaveRows.map((r) => [
    r.employeeCode ?? '',
    r.employeeName,
    r.departmentName ?? '',
    r.clUsed,
    r.slUsed,
    r.elUsed,
    r.compOffUsed,
    r.lopUsed,
    r.pendingCount,
    r.approvedCount,
    r.rejectedCount,
  ]);

  if (format === 'excel') {
    return {
      content: buildExcelSpreadsheetXml(
        `Leaves_${report.monthKey}`,
        headers,
        rows
      ),
      fileName: `hrms-leaves-${report.monthKey}.xls`,
      mimeType: 'application/vnd.ms-excel;charset=utf-8',
    };
  }

  return {
    content: buildUtf8Csv(headers, rows),
    fileName: `hrms-leaves-${report.monthKey}.csv`,
    mimeType: 'text/csv;charset=utf-8',
  };
}
