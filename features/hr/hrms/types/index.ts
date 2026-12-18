import type {
  AttendanceCheckInMethod,
  AttendanceCorrectionStatus,
  AttendanceStatus,
  CompanyEventType,
  HolidayType,
  HrAnnouncementPriority,
  LeaveStatus,
  LeaveType,
} from '@prisma/client';

export type {
  AttendanceCheckInMethod,
  AttendanceCorrectionStatus,
  AttendanceStatus,
  CompanyEventType,
  HolidayType,
  HrAnnouncementPriority,
  LeaveStatus,
  LeaveType,
};

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface HrmsPolicySettingsDTO {
  id: string;
  workspaceId: string;
  officeName: string;
  officeLatitude: number;
  officeLongitude: number;
  geofenceRadiusMeters: number;
  enforceGeofence: boolean;
  requireFaceVerification: boolean;
  shiftStartTime: string;
  shiftEndTime: string;
  lateGraceMinutes: number;
  requiredDailyHours: number;
  halfDayHoursThreshold: number;
  workingDaysCsv: string;
  defaultClQuota: number;
  defaultSlQuota: number;
  defaultElQuota: number;
  defaultCompOffQuota: number;
  faceMatchThreshold: number;
  timezone: string;
  updatedAt: string;
}

export interface HrmsEmployeeLiteDTO {
  id: string;
  name: string;
  email: string;
  employeeCode: string | null;
  jobTitle?: string | null;
  roleTitle?: string | null;
  departmentId: string | null;
  departmentName: string | null;
  managerId: string | null;
  loginRole: string;
  status: string;
}

export interface AttendanceCorrectionDTO {
  id: string;
  attendanceId: string;
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  dateKey: string;
  requestedCheckIn: string | null;
  requestedCheckOut: string | null;
  reason: string;
  status: AttendanceCorrectionStatus;
  reviewedById: string | null;
  reviewedByName: string | null;
  reviewComment: string;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AttendanceRecordDTO {
  id: string;
  workspaceId: string;
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  dateKey: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  status: AttendanceStatus;
  workHours: number;
  overtimeHours: number;
  isLate: boolean;
  lateByMinutes: number;
  checkInMethod: AttendanceCheckInMethod;
  checkInDistanceMeters: number | null;
  geoVerified: boolean;
  faceMatched: boolean;
  faceDistance: number | null;
  livenessSignalSummary: string;
  notes: string;
  correctionStatus: AttendanceCorrectionStatus;
  latestCorrection: AttendanceCorrectionDTO | null;
}

export interface AttendanceSummaryStatsDTO {
  totalEmployees: number;
  presentToday: number;
  lateToday: number;
  halfDayToday: number;
  onLeaveToday: number;
  absentToday: number;
  pendingCorrections: number;
  pendingLeaves: number;
  enrolledBiometricsCount: number;
}

export interface BiometricStatusDTO {
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  roleName: string;
  enrolled: boolean;
  descriptorCount: number;
  modelVersion: string;
  encryptionKeyVersion: string;
  enrolledAt: string | null;
  enrolledByName: string | null;
  hasReferenceSnapshot: boolean;
  snapshotStorageProvider: string;
  snapshotStorageConfigured: boolean;
  consentAccepted: boolean;
  consentAcceptedAt: string | null;
  consentPolicyVersion: string;
  consentWithdrawnAt: string | null;
  consentDisclosure: string;
  securityNote: string;
}

export interface BiometricRosterResponseDTO extends PaginatedResult<BiometricStatusDTO> {
  summary: {
    totalCount: number;
    completedCount: number;
    pendingCount: number;
  };
}

export interface LivenessTelemetryInput {
  framesAnalyzed: number;
  motionScore: number;
  challengeType: 'SMILE_OR_TURN' | 'NONE';
  challengeObserved: boolean;
  clientConfidence?: number;
}

export interface LeaveBalanceDTO {
  id: string;
  workspaceId: string;
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  year: number;
  clTotal: number;
  clUsed: number;
  clRemaining: number;
  slTotal: number;
  slUsed: number;
  slRemaining: number;
  elTotal: number;
  elUsed: number;
  elRemaining: number;
  compOffTotal: number;
  compOffUsed: number;
  compOffRemaining: number;
  lopUsed: number;
}

export interface LeaveRequestDTO {
  id: string;
  workspaceId: string;
  userId: string;
  employeeName: string;
  employeeEmail: string;
  employeeCode: string | null;
  departmentId: string | null;
  departmentName: string | null;
  managerId: string | null;
  leaveType: LeaveType;
  fromDate: string;
  toDate: string;
  fromDateKey: string;
  toDateKey: string;
  totalDays: number;
  isHalfDay: boolean;
  reason: string;
  status: LeaveStatus;
  reviewedById: string | null;
  reviewedByName: string | null;
  reviewComment: string;
  reviewedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
}

export interface HolidayDTO {
  id: string;
  workspaceId: string;
  name: string;
  date: string;
  dateKey: string;
  type: HolidayType;
  description: string;
  isOptional: boolean;
  createdByName: string | null;
  createdAt: string;
}

export interface CompanyEventDTO {
  id: string;
  workspaceId: string;
  title: string;
  description: string;
  eventType: CompanyEventType;
  startDate: string;
  endDate: string | null;
  startDateKey: string;
  isAllDay: boolean;
  location: string;
  createdByName: string | null;
  createdAt: string;
}

export interface HrAnnouncementDTO {
  id: string;
  workspaceId: string;
  title: string;
  content: string;
  priority: HrAnnouncementPriority;
  targetRole: string;
  targetDepartmentId: string | null;
  targetDepartmentName: string | null;
  isPinned: boolean;
  isArchived: boolean;
  expiresAt: string | null;
  createdById: string | null;
  createdByName: string | null;
  readCount: number;
  isReadByMe: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyAttendancePunchLogDTO {
  dateKey: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  status: AttendanceStatus;
  workHours: number;
  overtimeHours: number;
  isLate: boolean;
  lateByMinutes: number;
  checkInMethod: AttendanceCheckInMethod;
}

export interface EmployeeMonthlyAttendanceSummaryDTO {
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  workingDaysCount: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  onLeaveDays: number;
  totalWorkHours: number;
  totalOvertimeHours: number;
  attendancePercentage: number;
  shortAttendanceFlag: boolean;
  latestCheckInTime: string | null;
  latestCheckOutTime: string | null;
  latestPunchDateKey: string | null;
  latestPunchStatus: AttendanceStatus | null;
  latestIsLate: boolean;
  latestLateByMinutes: number;
  avgCheckInTime: string | null;
  avgCheckOutTime: string | null;
  dailyLogs: MonthlyAttendancePunchLogDTO[];
}

export interface LeaveReportSummaryRowDTO {
  userId: string;
  employeeName: string;
  employeeCode: string | null;
  departmentName: string | null;
  clUsed: number;
  slUsed: number;
  elUsed: number;
  compOffUsed: number;
  lopUsed: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
}

export interface HrmsMonthlyReportDTO {
  monthKey: string;
  timezone: string;
  startDateKey: string;
  endDateKey: string;
  workingDaysInMonth: number;
  holidaysInMonth: HolidayDTO[];
  attendanceRows: EmployeeMonthlyAttendanceSummaryDTO[];
  leaveRows: LeaveReportSummaryRowDTO[];
  totalEmployees: number;
  page: number;
  pageSize: number;
  totalPages: number;
  shortAttendanceCount: number;
  averageAttendanceRate: number;
  totalWorkHoursAll: number;
  totalOvertimeHoursAll: number;
}
