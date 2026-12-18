import { prisma } from '@/lib/prisma';
import { recordAuditLog } from '@/lib/audit';
import { AuthError, type AuthUser } from '@/lib/rbac';
import type { AttendanceStatus } from '@prisma/client';
import {
  computeCheckoutMetrics,
  evaluateCheckInLateness,
  formatDateKeyInTimezone,
  parseZonedDateTime,
} from '../../utils/dateTime';
import { verifyGeofence } from '../../utils/haversine';
import { summarizeClientLivenessTelemetry } from '../../utils/antiSpoofing';
import { buildPaginatedResponse, normalizePagination } from '../../utils/pagination';
import { getOrInitHrmsPolicy } from './policy.service';
import { verifyUserFaceDescriptorServerSide } from '../biometric/biometric.service';
import {
  dispatchHrmsNotificationToReviewersAndManager,
  dispatchHrmsNotificationToUsers,
} from '../notifications/hrms-notification.service';
import type {
  AttendanceCorrectionDTO,
  AttendanceRecordDTO,
  AttendanceSummaryStatsDTO,
  LivenessTelemetryInput,
  PaginatedResult,
} from '../../types';

function serializeAttendance(row: {
  id: string;
  workspaceId: string;
  userId: string;
  dateKey: string;
  checkInTime: Date | null;
  checkOutTime: Date | null;
  status: AttendanceStatus;
  workHours: number;
  overtimeHours: number;
  isLate: boolean;
  lateByMinutes: number;
  checkInMethod: AttendanceRecordDTO['checkInMethod'];
  checkInDistanceMeters: number | null;
  geoVerified: boolean;
  faceMatched: boolean;
  faceDistance: number | null;
  livenessSignalSummary: string;
  notes: string;
  correctionStatus: AttendanceRecordDTO['correctionStatus'];
  user: {
    name: string;
    employeeCode: string | null;
    departmentId: string | null;
    department: { name: string } | null;
  };
  corrections?: Array<{
    id: string;
    attendanceId: string;
    userId: string;
    requestedCheckIn: Date | null;
    requestedCheckOut: Date | null;
    reason: string;
    status: AttendanceRecordDTO['correctionStatus'];
    reviewedById: string | null;
    reviewedBy: { name: string } | null;
    reviewComment: string;
    reviewedAt: Date | null;
    createdAt: Date;
  }>;
}): AttendanceRecordDTO {
  const latest = row.corrections?.[0] ?? null;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    employeeName: row.user.name,
    employeeCode: row.user.employeeCode,
    departmentId: row.user.departmentId,
    departmentName: row.user.department?.name ?? null,
    dateKey: row.dateKey,
    checkInTime: row.checkInTime ? row.checkInTime.toISOString() : null,
    checkOutTime: row.checkOutTime ? row.checkOutTime.toISOString() : null,
    status: row.status,
    workHours: row.workHours,
    overtimeHours: row.overtimeHours,
    isLate: row.isLate,
    lateByMinutes: row.lateByMinutes,
    checkInMethod: row.checkInMethod,
    checkInDistanceMeters: row.checkInDistanceMeters,
    geoVerified: row.geoVerified,
    faceMatched: row.faceMatched,
    faceDistance: row.faceDistance,
    livenessSignalSummary: row.livenessSignalSummary,
    notes: row.notes,
    correctionStatus: row.correctionStatus,
    latestCorrection: latest
      ? {
          id: latest.id,
          attendanceId: latest.attendanceId,
          userId: latest.userId,
          employeeName: row.user.name,
          employeeCode: row.user.employeeCode,
          departmentName: row.user.department?.name ?? null,
          dateKey: row.dateKey,
          requestedCheckIn: latest.requestedCheckIn
            ? latest.requestedCheckIn.toISOString()
            : null,
          requestedCheckOut: latest.requestedCheckOut
            ? latest.requestedCheckOut.toISOString()
            : null,
          reason: latest.reason,
          status: latest.status,
          reviewedById: latest.reviewedById,
          reviewedByName: latest.reviewedBy?.name ?? null,
          reviewComment: latest.reviewComment,
          reviewedAt: latest.reviewedAt ? latest.reviewedAt.toISOString() : null,
          createdAt: latest.createdAt.toISOString(),
        }
      : null,
  };
}

const ATTENDANCE_INCLUDE = {
  user: {
    select: {
      name: true,
      employeeCode: true,
      departmentId: true,
      department: { select: { name: true } },
    },
  },
  corrections: {
    orderBy: { createdAt: 'desc' as const },
    take: 1,
    include: {
      reviewedBy: { select: { name: true } },
    },
  },
};

export async function getTodayAttendanceForUser(
  workspaceId: string,
  userId: string
): Promise<AttendanceRecordDTO | null> {
  const policy = await getOrInitHrmsPolicy(workspaceId);
  const dateKey = formatDateKeyInTimezone(new Date(), policy.timezone);
  const row = await prisma.attendanceRecord.findUnique({
    where: {
      workspaceId_userId_dateKey: {
        workspaceId,
        userId,
        dateKey,
      },
    },
    include: ATTENDANCE_INCLUDE,
  });
  return row ? serializeAttendance(row) : null;
}

export async function listMyAttendanceCalendarMonth(params: {
  workspaceId: string;
  userId: string;
  monthKey: string;
}): Promise<AttendanceRecordDTO[]> {
  const rows = await prisma.attendanceRecord.findMany({
    where: {
      workspaceId: params.workspaceId,
      userId: params.userId,
      dateKey: { startsWith: params.monthKey },
    },
    include: ATTENDANCE_INCLUDE,
    orderBy: { dateKey: 'asc' },
    take: 31,
  });
  return rows.map(serializeAttendance);
}

export async function listMyAttendanceRecords(params: {
  workspaceId: string;
  userId: string;
  fromDateKey?: string;
  toDateKey?: string;
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<AttendanceRecordDTO>> {
  const { page, pageSize, skip, take } = normalizePagination({
    page: params.page,
    pageSize: params.pageSize,
  });

  const where = {
    workspaceId: params.workspaceId,
    userId: params.userId,
    ...(params.fromDateKey || params.toDateKey
      ? {
          dateKey: {
            ...(params.fromDateKey ? { gte: params.fromDateKey } : {}),
            ...(params.toDateKey ? { lte: params.toDateKey } : {}),
          },
        }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.attendanceRecord.count({ where }),
    prisma.attendanceRecord.findMany({
      where,
      include: ATTENDANCE_INCLUDE,
      orderBy: { dateKey: 'desc' },
      skip,
      take,
    }),
  ]);

  return buildPaginatedResponse({
    items: rows.map(serializeAttendance),
    total,
    page,
    pageSize,
  });
}

export async function listWorkspaceAttendanceRecords(params: {
  workspaceId: string;
  dateKey?: string;
  fromDateKey?: string;
  toDateKey?: string;
  departmentId?: string;
  status?: AttendanceStatus;
  search?: string;
  managerOnlyUserId?: string;
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<AttendanceRecordDTO>> {
  const { page, pageSize, skip, take } = normalizePagination({
    page: params.page,
    pageSize: params.pageSize,
  });

  const where = {
    workspaceId: params.workspaceId,
    ...(params.dateKey ? { dateKey: params.dateKey } : {}),
    ...(params.fromDateKey || params.toDateKey
      ? {
          dateKey: {
            ...(params.fromDateKey ? { gte: params.fromDateKey } : {}),
            ...(params.toDateKey ? { lte: params.toDateKey } : {}),
          },
        }
      : {}),
    ...(params.status ? { status: params.status } : {}),
    user: {
      deletedAt: null,
      ...(params.departmentId ? { departmentId: params.departmentId } : {}),
      ...(params.managerOnlyUserId ? { managerId: params.managerOnlyUserId } : {}),
      ...(params.search?.trim()
        ? {
            OR: [
              { name: { contains: params.search.trim(), mode: 'insensitive' as const } },
              { employeeCode: { contains: params.search.trim(), mode: 'insensitive' as const } },
              { email: { contains: params.search.trim(), mode: 'insensitive' as const } },
            ],
          }
        : {}),
    },
  };

  const [total, rows] = await Promise.all([
    prisma.attendanceRecord.count({ where }),
    prisma.attendanceRecord.findMany({
      where,
      include: ATTENDANCE_INCLUDE,
      orderBy: [{ dateKey: 'desc' }, { updatedAt: 'desc' }],
      skip,
      take,
    }),
  ]);

  return buildPaginatedResponse({
    items: rows.map(serializeAttendance),
    total,
    page,
    pageSize,
  });
}

export async function getWorkspaceAttendanceSummaryStats(
  workspaceId: string
): Promise<AttendanceSummaryStatsDTO> {
  const policy = await getOrInitHrmsPolicy(workspaceId);
  const todayKey = formatDateKeyInTimezone(new Date(), policy.timezone);

  const [
    totalEmployees,
    statusGroups,
    pendingCorrections,
    pendingLeaves,
    enrolledBiometricsCount,
  ] = await Promise.all([
    prisma.user.count({
      where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
    }),
    prisma.attendanceRecord.groupBy({
      by: ['status'],
      where: { workspaceId, dateKey: todayKey },
      _count: { _all: true },
    }),
    prisma.attendanceCorrectionRequest.count({
      where: { workspaceId, status: 'PENDING' },
    }),
    prisma.leaveRequest.count({
      where: { workspaceId, status: 'PENDING' },
    }),
    prisma.employeeBiometric.count({
      where: { workspaceId, isActive: true, descriptorCount: { gt: 0 } },
    }),
  ]);

  let presentToday = 0;
  let lateToday = 0;
  let halfDayToday = 0;
  let onLeaveToday = 0;
  let accounted = 0;

  for (const row of statusGroups) {
    const count = row._count._all;
    if (row.status !== 'ABSENT') {
      accounted += count;
    }
    if (row.status === 'PRESENT') presentToday += count;
    else if (row.status === 'LATE') {
      lateToday += count;
      presentToday += count;
    } else if (row.status === 'HALF_DAY') {
      halfDayToday += count;
    } else if (row.status === 'ON_LEAVE') {
      onLeaveToday += count;
    }
  }

  const absentToday = Math.max(0, totalEmployees - accounted);

  return {
    totalEmployees,
    presentToday,
    lateToday,
    halfDayToday,
    onLeaveToday,
    absentToday,
    pendingCorrections,
    pendingLeaves,
    enrolledBiometricsCount,
  };
}

export function validateAndVerifyGeofence(params: {
  enforceGeofence: boolean;
  latitude?: number | null;
  longitude?: number | null;
  officeLatitude: number;
  officeLongitude: number;
  geofenceRadiusMeters: number;
  actionLabel: 'check-in' | 'check-out';
}): { geoVerified: boolean; distanceMeters: number | null } {
  const hasLat = typeof params.latitude === 'number' && Number.isFinite(params.latitude);
  const hasLng = typeof params.longitude === 'number' && Number.isFinite(params.longitude);

  if (!hasLat && !hasLng) {
    if (params.enforceGeofence) {
      throw new AuthError(
        `Location permission is required to verify office geofence before ${params.actionLabel}.`,
        400
      );
    }
    return { geoVerified: false, distanceMeters: null };
  }

  if (
    !hasLat ||
    !hasLng ||
    params.latitude! < -90 ||
    params.latitude! > 90 ||
    params.longitude! < -180 ||
    params.longitude! > 180
  ) {
    throw new AuthError(
      `Invalid GPS coordinates supplied for ${params.actionLabel}.`,
      400
    );
  }

  const geo = verifyGeofence({
    employeeLat: params.latitude!,
    employeeLng: params.longitude!,
    officeLat: params.officeLatitude,
    officeLng: params.officeLongitude,
    maxRadiusMeters: params.geofenceRadiusMeters,
  });

  if (params.enforceGeofence && !geo.withinGeofence) {
    throw new AuthError(
      `Outside office geofence for ${params.actionLabel} (${geo.distanceMeters}m away, max allowed ${params.geofenceRadiusMeters}m).`,
      403
    );
  }

  return { geoVerified: geo.withinGeofence, distanceMeters: geo.distanceMeters };
}

async function verifyFaceForAttendancePunch(params: {
  actor: AuthUser;
  workspaceId: string;
  dateKey: string;
  descriptor?: number[] | null;
  requireFaceVerification: boolean;
  faceMatchThreshold: number;
  actionLabel: 'check-in' | 'check-out';
}): Promise<{
  faceMatched: boolean;
  faceDistance: number | null;
  verifiedByFace: boolean;
}> {
  if (params.descriptor && params.descriptor.length === 128) {
    const verification = await verifyUserFaceDescriptorServerSide({
      workspaceId: params.workspaceId,
      userId: params.actor.id,
      candidateDescriptor: params.descriptor,
      threshold: params.faceMatchThreshold,
    });

    if (!verification.enrolled) {
      if (params.requireFaceVerification) {
        throw new AuthError(
          'Your face biometric profile is not registered yet. Register your face first.',
          400
        );
      }
      return { faceMatched: false, faceDistance: null, verifiedByFace: false };
    }

    if (verification.result) {
      const matched = verification.result.matched;
      const distance = verification.result.distance;

      if (params.requireFaceVerification && !matched) {
        await recordAuditLog({
          actor: params.actor,
          action: 'ATTENDANCE_FACE_MISMATCH',
          targetType: 'ATTENDANCE_RECORD',
          targetId: `${params.actor.id}:${params.dateKey}`,
          targetLabel: `${params.actor.name} (${params.dateKey}, ${params.actionLabel})`,
          metadata: {
            faceDistance: distance,
            threshold: params.faceMatchThreshold,
            actionLabel: params.actionLabel,
          },
        });
        throw new AuthError(
          `Face verification did not match your registered profile (distance ${distance.toFixed(
            3
          )}, threshold ${params.faceMatchThreshold}).`,
          403
        );
      }
      return { faceMatched: matched, faceDistance: distance, verifiedByFace: true };
    }
  } else if (params.requireFaceVerification) {
    throw new AuthError(
      `Face verification is required for ${params.actionLabel} under workspace policy.`,
      400
    );
  }

  return { faceMatched: false, faceDistance: null, verifiedByFace: false };
}

export async function checkInEmployee(params: {
  actor: AuthUser;
  workspaceId: string;
  latitude?: number | null;
  longitude?: number | null;
  descriptor?: number[] | null;
  livenessTelemetry?: LivenessTelemetryInput;
  notes?: string;
}): Promise<AttendanceRecordDTO> {
  const policy = await getOrInitHrmsPolicy(params.workspaceId);
  const now = new Date();
  const dateKey = formatDateKeyInTimezone(now, policy.timezone);

  const { geoVerified, distanceMeters } = validateAndVerifyGeofence({
    enforceGeofence: policy.enforceGeofence,
    latitude: params.latitude,
    longitude: params.longitude,
    officeLatitude: policy.officeLatitude,
    officeLongitude: policy.officeLongitude,
    geofenceRadiusMeters: policy.geofenceRadiusMeters,
    actionLabel: 'check-in',
  });

  const faceVerification = await verifyFaceForAttendancePunch({
    actor: params.actor,
    workspaceId: params.workspaceId,
    dateKey,
    descriptor: params.descriptor,
    requireFaceVerification: policy.requireFaceVerification,
    faceMatchThreshold: policy.faceMatchThreshold,
    actionLabel: 'check-in',
  });

  const faceMatched = faceVerification.faceMatched;
  const faceDistance = faceVerification.faceDistance;
  const checkInMethod: AttendanceRecordDTO['checkInMethod'] =
    faceVerification.verifiedByFace ? 'BIOMETRIC' : 'GEO_ONLY';

  const lateness = evaluateCheckInLateness({
    checkInTime: now,
    dateKey,
    shiftStartTime: policy.shiftStartTime,
    lateGraceMinutes: policy.lateGraceMinutes,
    timezone: policy.timezone,
  });

  const status: AttendanceStatus = lateness.isLate ? 'HALF_DAY' : 'PRESENT';
  const livenessSummary = summarizeClientLivenessTelemetry(params.livenessTelemetry);

  const saved = await prisma.$transaction(async (tx) => {
    const existing = await tx.attendanceRecord.findUnique({
      where: {
        workspaceId_userId_dateKey: {
          workspaceId: params.workspaceId,
          userId: params.actor.id,
          dateKey,
        },
      },
      select: { id: true, checkInTime: true, status: true },
    });

    if (existing?.checkInTime) {
      throw new AuthError('You have already checked in today.', 409);
    }
    if (existing?.status === 'ON_LEAVE') {
      throw new AuthError('Cannot check in on a date marked On Leave.', 409);
    }

    if (existing) {
      const claimed = await tx.attendanceRecord.updateMany({
        where: { id: existing.id, checkInTime: null },
        data: {
          checkInTime: now,
          status,
          isLate: lateness.isLate,
          lateByMinutes: lateness.lateByMinutes,
          checkInMethod,
          checkInLat: params.latitude ?? null,
          checkInLng: params.longitude ?? null,
          checkInDistanceMeters: distanceMeters,
          geoVerified,
          faceMatched,
          faceDistance,
          livenessSignalSummary: livenessSummary,
          notes: params.notes ?? '',
        },
      });
      if (claimed.count !== 1) {
        throw new AuthError('You have already checked in today.', 409);
      }
      return tx.attendanceRecord.findUniqueOrThrow({
        where: { id: existing.id },
        include: ATTENDANCE_INCLUDE,
      });
    }

    try {
      return await tx.attendanceRecord.create({
        data: {
          workspaceId: params.workspaceId,
          userId: params.actor.id,
          dateKey,
          checkInTime: now,
          status,
          isLate: lateness.isLate,
          lateByMinutes: lateness.lateByMinutes,
          checkInMethod,
          checkInLat: params.latitude ?? null,
          checkInLng: params.longitude ?? null,
          checkInDistanceMeters: distanceMeters,
          geoVerified,
          faceMatched,
          faceDistance,
          livenessSignalSummary: livenessSummary,
          notes: params.notes ?? '',
        },
        include: ATTENDANCE_INCLUDE,
      });
    } catch (err) {
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code?: string }).code === 'P2002'
      ) {
        throw new AuthError('You have already checked in today.', 409);
      }
      throw err;
    }
  });

  await recordAuditLog({
    actor: params.actor,
    action: 'ATTENDANCE_CHECKED_IN',
    targetType: 'ATTENDANCE_RECORD',
    targetId: saved.id,
    targetLabel: `${params.actor.name} (${dateKey})`,
    metadata: {
      status,
      isLate: lateness.isLate,
      lateByMinutes: lateness.lateByMinutes,
      geoVerified,
      distanceMeters,
      faceMatched,
      checkInMethod,
    },
  });

  if (lateness.isLate) {
    const userRow = await prisma.user.findUnique({
      where: { id: params.actor.id },
      select: { managerId: true },
    });
    await dispatchHrmsNotificationToReviewersAndManager({
      workspaceId: params.workspaceId,
      actorId: params.actor.id,
      managerId: userRow?.managerId,
      eventType: 'HR_ATTENDANCE_EXCEPTION',
      severity: 'WARNING',
      title: `Late check-in (Half Day): ${params.actor.name}`,
      message: `${params.actor.name} checked in ${lateness.lateByMinutes} min after the grace window on ${dateKey} (marked Half Day).`,
      link: '/hr/attendance',
      targetId: saved.id,
      targetType: 'attendance_record',
    });
  }

  return serializeAttendance(saved);
}

export async function checkOutEmployee(params: {
  actor: AuthUser;
  workspaceId: string;
  latitude?: number | null;
  longitude?: number | null;
  descriptor?: number[] | null;
  notes?: string;
}): Promise<AttendanceRecordDTO> {
  const policy = await getOrInitHrmsPolicy(params.workspaceId);
  const now = new Date();
  const dateKey = formatDateKeyInTimezone(now, policy.timezone);

  validateAndVerifyGeofence({
    enforceGeofence: policy.enforceGeofence,
    latitude: params.latitude,
    longitude: params.longitude,
    officeLatitude: policy.officeLatitude,
    officeLongitude: policy.officeLongitude,
    geofenceRadiusMeters: policy.geofenceRadiusMeters,
    actionLabel: 'check-out',
  });

  await verifyFaceForAttendancePunch({
    actor: params.actor,
    workspaceId: params.workspaceId,
    dateKey,
    descriptor: params.descriptor,
    requireFaceVerification: policy.requireFaceVerification,
    faceMatchThreshold: policy.faceMatchThreshold,
    actionLabel: 'check-out',
  });

  const existing = await prisma.attendanceRecord.findUnique({
    where: {
      workspaceId_userId_dateKey: {
        workspaceId: params.workspaceId,
        userId: params.actor.id,
        dateKey,
      },
    },
    select: {
      id: true,
      checkInTime: true,
      checkOutTime: true,
      isLate: true,
      notes: true,
    },
  });

  if (!existing || !existing.checkInTime) {
    throw new AuthError('No check-in found for today. Check in before checking out.', 400);
  }

  if (existing.checkOutTime) {
    throw new AuthError('You have already checked out today.', 409);
  }

  let metrics;
  try {
    metrics = computeCheckoutMetrics({
      checkInTime: existing.checkInTime,
      checkOutTime: now,
      wasLate: existing.isLate,
      requiredDailyHours: policy.requiredDailyHours,
      halfDayHoursThreshold: policy.halfDayHoursThreshold,
      lateAsHalfDay: true,
    });
  } catch (err) {
    throw new AuthError(
      err instanceof Error ? err.message : 'Invalid check-out time.',
      400
    );
  }

  const saved = await prisma.$transaction(async (tx) => {
    const claimed = await tx.attendanceRecord.updateMany({
      where: { id: existing.id, checkOutTime: null },
      data: {
        checkOutTime: now,
        workHours: metrics.workHours,
        overtimeHours: metrics.overtimeHours,
        status: metrics.status,
        checkOutLat: params.latitude ?? null,
        checkOutLng: params.longitude ?? null,
        notes: params.notes?.trim()
          ? existing.notes
            ? `${existing.notes} | ${params.notes.trim()}`
            : params.notes.trim()
          : existing.notes,
      },
    });
    if (claimed.count !== 1) {
      throw new AuthError('You have already checked out today.', 409);
    }
    return tx.attendanceRecord.findUniqueOrThrow({
      where: { id: existing.id },
      include: ATTENDANCE_INCLUDE,
    });
  });

  await recordAuditLog({
    actor: params.actor,
    action: 'ATTENDANCE_CHECKED_OUT',
    targetType: 'ATTENDANCE_RECORD',
    targetId: saved.id,
    targetLabel: `${params.actor.name} (${dateKey})`,
    metadata: {
      workHours: metrics.workHours,
      overtimeHours: metrics.overtimeHours,
      status: metrics.status,
    },
  });

  return serializeAttendance(saved);
}

export async function submitAttendanceCorrection(params: {
  actor: AuthUser;
  workspaceId: string;
  attendanceId: string;
  requestedCheckInTime?: string | null;
  requestedCheckOutTime?: string | null;
  reason: string;
}): Promise<AttendanceCorrectionDTO> {
  const attendance = await prisma.attendanceRecord.findFirst({
    where: {
      id: params.attendanceId,
      workspaceId: params.workspaceId,
      userId: params.actor.id,
    },
    include: {
      user: {
        select: {
          name: true,
          employeeCode: true,
          managerId: true,
          department: { select: { name: true } },
        },
      },
    },
  });

  if (!attendance) {
    throw new AuthError('Attendance record not found for your account.', 404);
  }

  if (attendance.correctionStatus === 'PENDING') {
    throw new AuthError('A correction request is already pending for this date.', 409);
  }

  if (!params.requestedCheckInTime && !params.requestedCheckOutTime) {
    throw new AuthError('Specify requested check-in or check-out time.', 400);
  }

  const policy = await getOrInitHrmsPolicy(params.workspaceId);
  const reqCheckIn = params.requestedCheckInTime
    ? parseZonedDateTime(attendance.dateKey, params.requestedCheckInTime, policy.timezone)
    : null;
  const reqCheckOut = params.requestedCheckOutTime
    ? parseZonedDateTime(attendance.dateKey, params.requestedCheckOutTime, policy.timezone)
    : null;

  const effectiveIn = reqCheckIn ?? attendance.checkInTime;
  const effectiveOut = reqCheckOut ?? attendance.checkOutTime;
  if (effectiveIn && effectiveOut && effectiveOut.getTime() <= effectiveIn.getTime()) {
    throw new AuthError('Check-out time must be later than check-in time.', 400);
  }

  const created = await prisma.$transaction(async (tx) => {
    const claimedRec = await tx.attendanceRecord.updateMany({
      where: {
        id: attendance.id,
        correctionStatus: { not: 'PENDING' },
      },
      data: { correctionStatus: 'PENDING' },
    });
    if (claimedRec.count !== 1) {
      throw new AuthError('A correction request is already pending for this date.', 409);
    }

    return tx.attendanceCorrectionRequest.create({
      data: {
        workspaceId: params.workspaceId,
        attendanceId: attendance.id,
        userId: params.actor.id,
        requestedCheckIn: reqCheckIn,
        requestedCheckOut: reqCheckOut,
        reason: params.reason.trim(),
        status: 'PENDING',
      },
    });
  });

  await recordAuditLog({
    actor: params.actor,
    action: 'ATTENDANCE_CORRECTION_SUBMITTED',
    targetType: 'ATTENDANCE_CORRECTION',
    targetId: created.id,
    targetLabel: `${params.actor.name} (${attendance.dateKey})`,
    metadata: { reason: params.reason.trim() },
  });

  await dispatchHrmsNotificationToReviewersAndManager({
    workspaceId: params.workspaceId,
    actorId: params.actor.id,
    managerId: attendance.user.managerId,
    eventType: 'HR_ATTENDANCE_CORRECTION_SUBMITTED',
    severity: 'INFO',
    title: `Attendance correction requested: ${params.actor.name}`,
    message: `${params.actor.name} requested a correction for ${attendance.dateKey}: ${params.reason.trim()}`,
    link: '/hr/attendance',
    targetId: created.id,
    targetType: 'attendance_correction',
  });

  return {
    id: created.id,
    attendanceId: created.attendanceId,
    userId: created.userId,
    employeeName: attendance.user.name,
    employeeCode: attendance.user.employeeCode,
    departmentName: attendance.user.department?.name ?? null,
    dateKey: attendance.dateKey,
    requestedCheckIn: created.requestedCheckIn
      ? created.requestedCheckIn.toISOString()
      : null,
    requestedCheckOut: created.requestedCheckOut
      ? created.requestedCheckOut.toISOString()
      : null,
    reason: created.reason,
    status: created.status,
    reviewedById: null,
    reviewedByName: null,
    reviewComment: '',
    reviewedAt: null,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function listPendingCorrections(params: {
  workspaceId: string;
  status?: AttendanceRecordDTO['correctionStatus'] | 'ALL';
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<AttendanceCorrectionDTO>> {
  const { page, pageSize, skip, take } = normalizePagination({
    page: params.page,
    pageSize: params.pageSize ?? 10,
  });

  const where = {
    workspaceId: params.workspaceId,
    ...(params.status && params.status !== 'ALL' ? { status: params.status } : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.attendanceCorrectionRequest.count({ where }),
    prisma.attendanceCorrectionRequest.findMany({
      where,
      include: {
        attendance: {
          select: {
            dateKey: true,
            user: {
              select: {
                name: true,
                employeeCode: true,
                department: { select: { name: true } },
              },
            },
          },
        },
        reviewedBy: { select: { name: true } },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      skip,
      take,
    }),
  ]);

  return buildPaginatedResponse({
    items: rows.map((row) => ({
      id: row.id,
      attendanceId: row.attendanceId,
      userId: row.userId,
      employeeName: row.attendance.user.name,
      employeeCode: row.attendance.user.employeeCode,
      departmentName: row.attendance.user.department?.name ?? null,
      dateKey: row.attendance.dateKey,
      requestedCheckIn: row.requestedCheckIn ? row.requestedCheckIn.toISOString() : null,
      requestedCheckOut: row.requestedCheckOut ? row.requestedCheckOut.toISOString() : null,
      reason: row.reason,
      status: row.status,
      reviewedById: row.reviewedById,
      reviewedByName: row.reviewedBy?.name ?? null,
      reviewComment: row.reviewComment,
      reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    })),
    total,
    page,
    pageSize,
  });
}

export async function reviewAttendanceCorrection(params: {
  actor: AuthUser;
  workspaceId: string;
  correctionId: string;
  decision: 'APPROVED' | 'REJECTED';
  reviewComment?: string;
}): Promise<void> {
  const correction = await prisma.attendanceCorrectionRequest.findFirst({
    where: { id: params.correctionId, workspaceId: params.workspaceId },
    include: { attendance: true },
  });

  if (!correction) {
    throw new AuthError('Attendance correction request not found.', 404);
  }
  if (correction.status !== 'PENDING') {
    throw new AuthError('This correction request has already been decided.', 409);
  }
  if (correction.userId === params.actor.id) {
    throw new AuthError('You cannot approve or reject your own attendance correction.', 403);
  }

  const policy = await getOrInitHrmsPolicy(params.workspaceId);

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.attendanceCorrectionRequest.updateMany({
      where: { id: correction.id, status: 'PENDING' },
      data: {
        status: params.decision,
        reviewedById: params.actor.id,
        reviewComment: params.reviewComment?.trim() ?? '',
        reviewedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new AuthError('This correction request has already been decided.', 409);
    }

    if (params.decision === 'APPROVED') {
      const nextCheckIn = correction.requestedCheckIn ?? correction.attendance.checkInTime;
      const nextCheckOut = correction.requestedCheckOut ?? correction.attendance.checkOutTime;

      let nextStatus = correction.attendance.status;
      let isLate = correction.attendance.isLate;
      let lateByMinutes = correction.attendance.lateByMinutes;
      let workHours = correction.attendance.workHours;
      let overtimeHours = correction.attendance.overtimeHours;

      if (nextCheckIn) {
        const lateness = evaluateCheckInLateness({
          checkInTime: nextCheckIn,
          dateKey: correction.attendance.dateKey,
          shiftStartTime: policy.shiftStartTime,
          lateGraceMinutes: policy.lateGraceMinutes,
          timezone: policy.timezone,
        });
        isLate = lateness.isLate;
        lateByMinutes = lateness.lateByMinutes;
        nextStatus = isLate ? 'HALF_DAY' : 'PRESENT';
      }

      if (nextCheckIn && nextCheckOut) {
        let metrics;
        try {
          metrics = computeCheckoutMetrics({
            checkInTime: nextCheckIn,
            checkOutTime: nextCheckOut,
            wasLate: isLate,
            requiredDailyHours: policy.requiredDailyHours,
            halfDayHoursThreshold: policy.halfDayHoursThreshold,
            lateAsHalfDay: true,
          });
        } catch (err) {
          throw new AuthError(
            err instanceof Error ? err.message : 'Invalid correction timestamps.',
            400
          );
        }
        workHours = metrics.workHours;
        overtimeHours = metrics.overtimeHours;
        nextStatus = metrics.status;
      }

      await tx.attendanceRecord.update({
        where: { id: correction.attendanceId },
        data: {
          checkInTime: nextCheckIn,
          checkOutTime: nextCheckOut,
          isLate,
          lateByMinutes,
          workHours,
          overtimeHours,
          status: nextStatus,
          correctionStatus: 'APPROVED',
        },
      });
    } else {
      await tx.attendanceRecord.update({
        where: { id: correction.attendanceId },
        data: { correctionStatus: 'REJECTED' },
      });
    }
  });

  await recordAuditLog({
    actor: params.actor,
    action: `ATTENDANCE_CORRECTION_${params.decision}`,
    targetType: 'ATTENDANCE_CORRECTION',
    targetId: correction.id,
    targetLabel: `Correction ${correction.attendance.dateKey}`,
    metadata: { reviewComment: params.reviewComment ?? '' },
  });

  await dispatchHrmsNotificationToUsers({
    workspaceId: params.workspaceId,
    actorId: params.actor.id,
    recipientIds: [correction.userId],
    eventType: 'HR_ATTENDANCE_CORRECTION_DECIDED',
    severity: params.decision === 'APPROVED' ? 'SUCCESS' : 'WARNING',
    title: `Attendance correction ${params.decision.toLowerCase()}`,
    message: `Your attendance correction for ${correction.attendance.dateKey} was ${params.decision.toLowerCase()}.`,
    link: '/dashboard/my-attendance',
    targetId: correction.attendanceId,
    targetType: 'attendance_record',
  });
}

export async function adminMarkAttendance(params: {
  actor: AuthUser;
  workspaceId: string;
  userId: string;
  dateKey: string;
  status: AttendanceStatus;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  notes?: string;
}): Promise<AttendanceRecordDTO> {
  const targetUser = await prisma.user.findFirst({
    where: { id: params.userId, workspaceId: params.workspaceId, deletedAt: null },
    select: { id: true, name: true },
  });
  if (!targetUser) {
    throw new AuthError('Employee not found in this workspace.', 404);
  }

  const policy = await getOrInitHrmsPolicy(params.workspaceId);
  const todayKey = formatDateKeyInTimezone(new Date(), policy.timezone);
  if (params.dateKey > todayKey) {
    throw new AuthError('Attendance cannot be marked for future dates.', 400);
  }
  const checkInDate = params.checkInTime
    ? parseZonedDateTime(params.dateKey, params.checkInTime, policy.timezone)
    : null;
  const checkOutDate = params.checkOutTime
    ? parseZonedDateTime(params.dateKey, params.checkOutTime, policy.timezone)
    : null;

  if ((params.status === 'PRESENT' || params.status === 'LATE') && !checkInDate) {
    throw new AuthError(
      `Check-in time is required when marking status as ${params.status}.`,
      400
    );
  }
  if (checkOutDate && !checkInDate) {
    throw new AuthError(
      'Check-in time must be provided when check-out time is specified.',
      400
    );
  }
  if (checkInDate && checkOutDate && checkOutDate.getTime() <= checkInDate.getTime()) {
    throw new AuthError('Check-out time must be later than check-in time.', 400);
  }

  let effectiveStatus = params.status;
  let workHours = 0;
  let overtimeHours = 0;
  let isLate = params.status === 'LATE';
  let lateByMinutes = 0;

  if (checkInDate) {
    const lateness = evaluateCheckInLateness({
      checkInTime: checkInDate,
      dateKey: params.dateKey,
      shiftStartTime: policy.shiftStartTime,
      lateGraceMinutes: policy.lateGraceMinutes,
      timezone: policy.timezone,
    });
    isLate = lateness.isLate || params.status === 'LATE';
    lateByMinutes = lateness.lateByMinutes;
  }

  if (checkInDate && checkOutDate) {
    try {
      const metrics = computeCheckoutMetrics({
        checkInTime: checkInDate,
        checkOutTime: checkOutDate,
        wasLate: isLate,
        requiredDailyHours: policy.requiredDailyHours,
        halfDayHoursThreshold: policy.halfDayHoursThreshold,
        lateAsHalfDay: params.status !== 'LATE',
      });
      workHours = metrics.workHours;
      overtimeHours = metrics.overtimeHours;
      if (
        params.status === 'PRESENT' ||
        params.status === 'LATE' ||
        params.status === 'HALF_DAY'
      ) {
        effectiveStatus = metrics.status;
      }
    } catch (err) {
      throw new AuthError(
        err instanceof Error ? err.message : 'Invalid manual attendance timestamps.',
        400
      );
    }
  }

  const saved = await prisma.attendanceRecord.upsert({
    where: {
      workspaceId_userId_dateKey: {
        workspaceId: params.workspaceId,
        userId: targetUser.id,
        dateKey: params.dateKey,
      },
    },
    update: {
      status: effectiveStatus,
      checkInTime: checkInDate,
      checkOutTime: checkOutDate,
      workHours,
      overtimeHours,
      isLate,
      lateByMinutes,
      checkInMethod: 'ADMIN_MARKED',
      notes: params.notes?.trim() ?? '',
    },
    create: {
      workspaceId: params.workspaceId,
      userId: targetUser.id,
      dateKey: params.dateKey,
      status: effectiveStatus,
      checkInTime: checkInDate,
      checkOutTime: checkOutDate,
      workHours,
      overtimeHours,
      isLate,
      lateByMinutes,
      checkInMethod: 'ADMIN_MARKED',
      notes: params.notes?.trim() ?? '',
    },
    include: ATTENDANCE_INCLUDE,
  });

  await recordAuditLog({
    actor: params.actor,
    action: 'ATTENDANCE_ADMIN_MARKED',
    targetType: 'ATTENDANCE_RECORD',
    targetId: saved.id,
    targetLabel: `${targetUser.name} (${params.dateKey})`,
    metadata: { status: effectiveStatus },
  });

  return serializeAttendance(saved);
}
