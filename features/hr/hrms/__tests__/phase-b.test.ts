import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildPaginatedResponse,
  normalizePagination,
} from '../utils/pagination';
import {
  decryptBiometricDescriptors,
  encryptBiometricDescriptors,
} from '../utils/biometricCrypto';
import {
  isBiometricSnapshotStorageConfigured,
  parseAndValidateSnapshotDataUrl,
  readBiometricSnapshotPrivate,
  removeBiometricSnapshotPrivate,
  storeBiometricSnapshotPrivate,
} from '../utils/biometricStorage';
import { assertBiometricConsentAccepted } from '../services/biometric/biometric.service';
import {
  buildMonthlyAttendanceExport,
  calculateEmployeeEffectiveWorkingDays,
} from '../services/reports/reports.service';
import {
  normalizeDescriptor,
} from '../utils/faceMatcher';
import {
  adminMarkAttendanceSchema,
  selfEnrollFirstTimeSchema,
  upsertCompanyEventSchema,
} from '../schemas';
import {
  HRMS_ATTENDANCE_START_DATE_KEY,
  HRMS_DEFAULT_POLICY,
} from '../config';
import {
  computeCheckoutMetrics,
  countWorkingDaysInMonth,
  evaluateCheckInLateness,
  formatMinutesOfDay12h,
  formatTime12hInTimezone,
  getMinutesOfDayInTimezone,
  parseIstDateTime,
} from '../utils/dateTime';

const HRMS_ROOT = path.resolve(process.cwd(), 'features/hr/hrms');

test('Server-side pagination normalization clamps invalid pages and oversized pageSize (MED-07)', () => {
  const defaulted = normalizePagination();
  assert.deepEqual(defaulted, { page: 1, pageSize: 20, skip: 0, take: 20 });

  const clampedMax = normalizePagination({ page: 3, pageSize: 500 });
  assert.deepEqual(clampedMax, { page: 3, pageSize: 50, skip: 100, take: 50 });

  const badInputs = normalizePagination({ page: -5, pageSize: 0 });
  assert.deepEqual(badInputs, { page: 1, pageSize: 20, skip: 0, take: 20 });

  const resp = buildPaginatedResponse({
    items: ['a', 'b'],
    total: 42,
    page: 2,
    pageSize: 20,
  });
  assert.equal(resp.totalPages, 3);
  assert.equal(resp.page, 2);

  const overflowPage = buildPaginatedResponse({
    items: [],
    total: 10,
    page: 9,
    pageSize: 20,
  });
  assert.equal(overflowPage.totalPages, 1);
  assert.equal(overflowPage.page, 1);
});

test('Mid-month joiners exclude pre-joining working days in monthly attendance reports (MED-07)', () => {
  const holidays = new Set<string>(['2026-12-25']);
  // Full month worker joined in Oct 2026: Mon-Sat in Dec 2026 excluding Dec 25 -> 26 days
  const fullMonthDays = calculateEmployeeEffectiveWorkingDays({
    monthKey: '2026-12',
    workingDaysCsv: 'MON,TUE,WED,THU,FRI,SAT',
    holidayDateKeys: holidays,
    joinedAt: new Date('2026-10-01T06:00:00Z'),
    timeZone: 'Asia/Kolkata',
    capAtToday: false,
  });
  assert.equal(fullMonthDays, 26);

  // Mid-month joiner on Dec 21, 2026 (Mon): eligible working days are Dec 21..24, 26, 28..31 (excludes Dec 25 holiday & Dec 27 Sun) = 9 days
  const midMonthDays = calculateEmployeeEffectiveWorkingDays({
    monthKey: '2026-12',
    workingDaysCsv: 'MON,TUE,WED,THU,FRI,SAT',
    holidayDateKeys: holidays,
    joinedAt: new Date('2026-12-21T04:00:00Z'),
    timeZone: 'Asia/Kolkata',
    capAtToday: false,
  });
  assert.equal(midMonthDays, 9);
});

test('Biometric AES-256-GCM encryption protects descriptors at rest and fails closed in production (MED-09)', () => {
  const sample = [
    Array.from({ length: 128 }, (_, i) => Number((Math.sin(i + 1) * 0.5).toFixed(6))),
  ];
  const testEnv = {
    NODE_ENV: 'production',
    HRMS_BIOMETRIC_ENCRYPTION_KEY: 'super-secret-biometric-master-key-for-tests-32b',
  };

  const envelopeStr = encryptBiometricDescriptors(sample, testEnv);
  const parsedEnvelope = JSON.parse(envelopeStr) as {
    v: number;
    alg: string;
    iv: string;
    authTag: string;
    ciphertext: string;
  };
  assert.equal(parsedEnvelope.v, 1);
  assert.equal(parsedEnvelope.alg, 'aes-256-gcm');

  // Round-trip decryption preserves numeric vectors
  const decrypted = decryptBiometricDescriptors({
    descriptorsEncrypted: envelopeStr,
    env: testEnv,
  });
  const normalizedSample = normalizeDescriptor(sample[0])!;
  assert.equal(decrypted.length, 1);
  assert.equal(decrypted[0].length, 128);
  assert.ok(Math.abs(decrypted[0][0] - normalizedSample[0]) < 1e-6);

  // Missing key in production with no server master secret MUST still throw
  assert.throws(
    () => encryptBiometricDescriptors(sample, { NODE_ENV: 'production' }),
    /HRMS_BIOMETRIC_ENCRYPTION_KEY/
  );

  // When HRMS_BIOMETRIC_ENCRYPTION_KEY is omitted in production, derives cleanly from AUTH_SECRET / TOTP_ENCRYPTION_KEY
  const authFallbackEnv = {
    NODE_ENV: 'production',
    AUTH_SECRET: 'prod-auth-secret-with-at-least-16-chars',
  };
  const fallbackEnvelope = encryptBiometricDescriptors(sample, authFallbackEnv);
  const decryptedWithAuth = decryptBiometricDescriptors({
    descriptorsEncrypted: fallbackEnvelope,
    env: authFallbackEnv,
  });
  assert.equal(decryptedWithAuth.length, 1);

  // Too-short key MUST throw
  assert.throws(
    () =>
      encryptBiometricDescriptors(sample, {
        NODE_ENV: 'production',
        HRMS_BIOMETRIC_ENCRYPTION_KEY: 'short-key',
      }),
    /at least 16 characters/
  );

  // Tampered authTag MUST fail authentication
  const tampered = JSON.stringify({
    ...parsedEnvelope,
    authTag: Buffer.from('0'.repeat(16)).toString('base64'),
  });
  assert.throws(
    () =>
      decryptBiometricDescriptors({
        descriptorsEncrypted: tampered,
        env: testEnv,
      }),
    /Unable to decrypt biometric profile/
  );

  // Legacy plaintext migration path continues to work until re-enrolled
  const legacy = decryptBiometricDescriptors({
    descriptorsEncrypted: '',
    legacyPlaintextJson: JSON.stringify(sample),
    env: testEnv,
  });
  assert.equal(legacy.length, 1);
});

test('Biometric consent enforcement rejects missing or withdrawn consent (MED-09)', () => {
  assert.throws(() => assertBiometricConsentAccepted(null), /Biometric consent is required/i);
  assert.throws(
    () => assertBiometricConsentAccepted({ consentAccepted: false, consentWithdrawnAt: null }),
    /Biometric consent is required/i
  );
  assert.throws(
    () =>
      assertBiometricConsentAccepted({
        consentAccepted: true,
        consentWithdrawnAt: new Date('2026-12-10T00:00:00Z'),
      }),
    /Biometric consent is required/i
  );
  assert.doesNotThrow(() =>
    assertBiometricConsentAccepted({ consentAccepted: true, consentWithdrawnAt: null })
  );
});

test('Biometric private snapshot storage validates JPEG/PNG magic bytes and isolates from DB (MED-09)', async () => {
  // Valid minimal JPEG bytes (FF D8 FF E0)
  const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const validJpegUrl = `data:image/jpeg;base64,${jpegBytes.toString('base64')}`;
  const parsed = parseAndValidateSnapshotDataUrl(validJpegUrl);
  assert.equal(parsed.mimeType, 'image/jpeg');
  assert.equal(parsed.buffer.byteLength, jpegBytes.byteLength);

  // Disguised text masquerading as PNG MUST throw
  const fakePngUrl = `data:image/png;base64,${Buffer.from('not-a-png').toString('base64')}`;
  assert.throws(
    () => parseAndValidateSnapshotDataUrl(fakePngUrl),
    /binary signature does not match/
  );

  // Non-image data URL MUST throw
  assert.throws(
    () => parseAndValidateSnapshotDataUrl('data:text/html;base64,PHNjcmlwdD4='),
    /Invalid biometric reference snapshot format/
  );

  // Missing DRIVE_PRIVATE_STORAGE_DIR fails cleanly
  assert.equal(isBiometricSnapshotStorageConfigured({}), false);
  await assert.rejects(
    () =>
      storeBiometricSnapshotPrivate({
        workspaceId: 'ws_1',
        userId: 'user_1',
        dataUrl: validJpegUrl,
        env: {},
      }),
    /DRIVE_PRIVATE_STORAGE_DIR/
  );

  // Private vault round-trip & deletion cleanup
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrms-bio-vault-'));
  try {
    const vaultEnv = { DRIVE_PRIVATE_STORAGE_DIR: tmpDir };
    assert.equal(isBiometricSnapshotStorageConfigured(vaultEnv), true);

    const stored = await storeBiometricSnapshotPrivate({
      workspaceId: 'ws_1',
      userId: 'user_1',
      dataUrl: validJpegUrl,
      env: vaultEnv,
    });
    assert.equal(stored.storageProvider, 'LOCAL_PRIVATE');
    assert.ok(stored.storageKey.includes('biometrics_user_1'));
    assert.equal(path.isAbsolute(stored.storageKey), false);

    const readBack = await readBiometricSnapshotPrivate(stored.storageKey, vaultEnv);
    assert.deepEqual(readBack, jpegBytes);

    await removeBiometricSnapshotPrivate(stored.storageKey, vaultEnv);
    await assert.rejects(() => readBiometricSnapshotPrivate(stored.storageKey, vaultEnv));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Manual attendance status requires check-in timestamp and event validation blocks inverted dates/times (LOW-04)', () => {
  // PRESENT without checkInTime MUST fail
  assert.equal(
    adminMarkAttendanceSchema.safeParse({
      userId: 'emp_1',
      dateKey: '2026-12-10',
      status: 'PRESENT',
      checkInTime: null,
      checkOutTime: null,
    }).success,
    false
  );

  // LATE without checkInTime MUST fail
  assert.equal(
    adminMarkAttendanceSchema.safeParse({
      userId: 'emp_1',
      dateKey: '2026-12-10',
      status: 'LATE',
      checkInTime: '',
      checkOutTime: null,
    }).success,
    false
  );

  // ABSENT without timestamps passes
  assert.equal(
    adminMarkAttendanceSchema.safeParse({
      userId: 'emp_1',
      dateKey: '2026-12-10',
      status: 'ABSENT',
      checkInTime: null,
      checkOutTime: null,
    }).success,
    true
  );

  // Inverted checkout earlier than checkin MUST fail
  assert.equal(
    adminMarkAttendanceSchema.safeParse({
      userId: 'emp_1',
      dateKey: '2026-12-10',
      status: 'PRESENT',
      checkInTime: '18:30',
      checkOutTime: '09:30',
    }).success,
    false
  );

  // Event with endDateKey < startDateKey MUST fail
  assert.equal(
    upsertCompanyEventSchema.safeParse({
      title: 'Team Offsite',
      eventType: 'CELEBRATION',
      startDateKey: '2026-12-15',
      endDateKey: '2026-12-12',
      startTime: '10:00',
    }).success,
    false
  );

  // Same-day event with endTime <= startTime MUST fail
  assert.equal(
    upsertCompanyEventSchema.safeParse({
      title: 'All Hands',
      eventType: 'TOWN_HALL',
      startDateKey: '2026-12-15',
      endDateKey: '2026-12-15',
      startTime: '15:00',
      endTime: '14:00',
      isAllDay: false,
    }).success,
    false
  );

  // Valid multi-day event passes
  assert.equal(
    upsertCompanyEventSchema.safeParse({
      title: 'Annual Summit',
      eventType: 'CELEBRATION',
      startDateKey: '2026-12-15',
      endDateKey: '2026-12-16',
      startTime: '09:30',
      endTime: '18:00',
      isAllDay: false,
    }).success,
    true
  );
});

test('Structural verification: Phase B offboarding retention, P2002 guard, notification dedup, and additive FK SQL', () => {
  // Check-in handles P2002 concurrency error cleanly
  const attService = fs.readFileSync(
    path.join(HRMS_ROOT, 'services/attendance/attendance.service.ts'),
    'utf8'
  );
  assert.ok(attService.includes("code === 'P2002'"));

  // Offboarding service invokes biometric retention purge inside transaction & post-commit file cleanup
  const offboardingPath = path.resolve(
    process.cwd(),
    'features/hr/services/offboarding.service.ts'
  );
  const offboardingSrc = fs.readFileSync(offboardingPath, 'utf8');
  assert.ok(offboardingSrc.includes('purgeEmployeeBiometricsInTransaction'));
  assert.ok(offboardingSrc.includes('removeBiometricSnapshotPrivate'));

  // Notifications configure deduplication & post-response async fan-out
  const notifSrc = fs.readFileSync(
    path.join(HRMS_ROOT, 'services/notifications/hrms-notification.service.ts'),
    'utf8'
  );
  assert.ok(notifSrc.includes('UNREAD_OR_SAME_DAY'));
  assert.ok(notifSrc.includes('runAfterResponseSafely'));

  // Additive Phase B migration SQL contains FKs and zero destructive DROPs
  const migSql = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'prisma/migrations/20261210170000_hrms_phase_b_hardening/migration.sql'
    ),
    'utf8'
  );
  assert.equal(/\bDROP\s+(TABLE|COLUMN|INDEX)/i.test(migSql), false);
  assert.ok(migSql.includes('HrmsPolicySettings_updatedById_fkey'));
  assert.ok(migSql.includes('AttendanceCorrectionRequest_userId_fkey'));
});

test('First-time face self-registration schema & 100m ArthoVista HQ geofence defaults hold', () => {
  assert.equal(HRMS_DEFAULT_POLICY.geofenceRadiusMeters, 100);
  assert.equal(HRMS_DEFAULT_POLICY.officeLatitude, 28.612321);
  assert.equal(HRMS_DEFAULT_POLICY.officeLongitude, 77.36582);
  assert.equal(HRMS_DEFAULT_POLICY.enforceGeofence, true);
  assert.equal(HRMS_DEFAULT_POLICY.requireFaceVerification, true);

  const vec = Array.from({ length: 128 }, () => 0.1);
  // Missing consent MUST reject
  assert.equal(
    selfEnrollFirstTimeSchema.safeParse({
      acceptConsent: false,
      descriptors: [vec, vec, vec],
    }).success,
    false
  );
  // Fewer than 3 samples MUST reject
  assert.equal(
    selfEnrollFirstTimeSchema.safeParse({
      acceptConsent: true,
      descriptors: [vec, vec],
    }).success,
    false
  );
  // Valid 3+ frames with consent passes
  assert.equal(
    selfEnrollFirstTimeSchema.safeParse({
      acceptConsent: true,
      descriptors: [vec, vec, vec],
    }).success,
    true
  );
});

test('10:00-18:15 shift, 10m grace (10:10 AM), late check-in => HALF_DAY cleared to LATE when 8h target is completed', () => {
  assert.equal(HRMS_DEFAULT_POLICY.shiftStartTime, '10:00');
  assert.equal(HRMS_DEFAULT_POLICY.shiftEndTime, '18:15');
  assert.equal(HRMS_DEFAULT_POLICY.lateGraceMinutes, 10);
  assert.equal(HRMS_DEFAULT_POLICY.requiredDailyHours, 8);

  // 10:10 AM exact boundary -> not late (PRESENT)
  const onGrace = evaluateCheckInLateness({
    checkInTime: parseIstDateTime('2026-12-17', '10:10'),
    dateKey: '2026-12-17',
    shiftStartTime: HRMS_DEFAULT_POLICY.shiftStartTime,
    lateGraceMinutes: HRMS_DEFAULT_POLICY.lateGraceMinutes,
    timezone: HRMS_DEFAULT_POLICY.timezone,
  });
  assert.equal(onGrace.isLate, false);
  assert.equal(onGrace.lateByMinutes, 0);

  // 10:10 AM check-in + 18:15 check-out (8.08h >= 7.75h fullDayMin) -> PRESENT
  const onTimeOut = computeCheckoutMetrics({
    checkInTime: parseIstDateTime('2026-12-17', '10:10'),
    checkOutTime: parseIstDateTime('2026-12-17', '18:15'),
    wasLate: onGrace.isLate,
    requiredDailyHours: HRMS_DEFAULT_POLICY.requiredDailyHours,
    halfDayHoursThreshold: HRMS_DEFAULT_POLICY.halfDayHoursThreshold,
    lateAsHalfDay: true,
  });
  assert.equal(onTimeOut.status, 'PRESENT');
  assert.equal(onTimeOut.overtimeHours, 0.08);

  // 10:11 AM (after 10m grace) -> late; completing >= 8h target clears HALF_DAY to LATE
  const afterGrace = evaluateCheckInLateness({
    checkInTime: parseIstDateTime('2026-12-17', '10:11'),
    dateKey: '2026-12-17',
    shiftStartTime: HRMS_DEFAULT_POLICY.shiftStartTime,
    lateGraceMinutes: HRMS_DEFAULT_POLICY.lateGraceMinutes,
    timezone: HRMS_DEFAULT_POLICY.timezone,
  });
  assert.equal(afterGrace.isLate, true);
  assert.equal(afterGrace.lateByMinutes, 1);

  const lateFullTargetCheckout = computeCheckoutMetrics({
    checkInTime: parseIstDateTime('2026-12-17', '10:11'),
    checkOutTime: parseIstDateTime('2026-12-17', '18:15'), // 8.07h >= 8h
    wasLate: afterGrace.isLate,
    requiredDailyHours: HRMS_DEFAULT_POLICY.requiredDailyHours,
    halfDayHoursThreshold: HRMS_DEFAULT_POLICY.halfDayHoursThreshold,
    lateAsHalfDay: true,
  });
  assert.equal(lateFullTargetCheckout.status, 'LATE');

  // 10:30 AM check-in + 18:15 check-out (7.75h < 8h target) -> stays HALF_DAY
  const lateIncompleteCheckout = computeCheckoutMetrics({
    checkInTime: parseIstDateTime('2026-12-17', '10:30'),
    checkOutTime: parseIstDateTime('2026-12-17', '18:15'), // 7.75h < 8h
    wasLate: true,
    requiredDailyHours: HRMS_DEFAULT_POLICY.requiredDailyHours,
    halfDayHoursThreshold: HRMS_DEFAULT_POLICY.halfDayHoursThreshold,
    lateAsHalfDay: true,
  });
  assert.equal(lateIncompleteCheckout.status, 'HALF_DAY');

  // 10:11 AM check-in + < 4h worked -> ABSENT
  const lateShortCheckout = computeCheckoutMetrics({
    checkInTime: parseIstDateTime('2026-12-17', '10:11'),
    checkOutTime: parseIstDateTime('2026-12-17', '13:00'),
    wasLate: afterGrace.isLate,
    requiredDailyHours: HRMS_DEFAULT_POLICY.requiredDailyHours,
    halfDayHoursThreshold: HRMS_DEFAULT_POLICY.halfDayHoursThreshold,
    lateAsHalfDay: true,
  });
  assert.equal(lateShortCheckout.status, 'ABSENT');
});

test('HRMS go-live working-days baseline starts 2026-12-17 (0 on Dec 16, 1 on Dec 17)', () => {
  assert.equal(HRMS_ATTENDANCE_START_DATE_KEY, '2026-12-17');
  const holidays = new Set<string>();

  const dec16Mtd = countWorkingDaysInMonth({
    monthKey: '2026-12',
    workingDaysCsv: HRMS_DEFAULT_POLICY.workingDaysCsv,
    holidayDateKeys: holidays,
    capAtToday: true,
    timeZone: HRMS_DEFAULT_POLICY.timezone,
    minStartDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
    referenceDate: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(dec16Mtd, 0);

  const dec16Emp = calculateEmployeeEffectiveWorkingDays({
    monthKey: '2026-12',
    workingDaysCsv: HRMS_DEFAULT_POLICY.workingDaysCsv,
    holidayDateKeys: holidays,
    joinedAt: new Date('2026-12-01T00:00:00Z'),
    timeZone: HRMS_DEFAULT_POLICY.timezone,
    capAtToday: true,
    minEffectiveDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
    referenceDate: new Date('2026-12-16T12:00:00Z'),
  });
  assert.equal(dec16Emp, 0);

  const dec17Mtd = countWorkingDaysInMonth({
    monthKey: '2026-12',
    workingDaysCsv: HRMS_DEFAULT_POLICY.workingDaysCsv,
    holidayDateKeys: holidays,
    capAtToday: true,
    timeZone: HRMS_DEFAULT_POLICY.timezone,
    minStartDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
    referenceDate: new Date('2026-12-17T06:00:00Z'),
  });
  assert.equal(dec17Mtd, 1);

  const dec18Mtd = countWorkingDaysInMonth({
    monthKey: '2026-12',
    workingDaysCsv: HRMS_DEFAULT_POLICY.workingDaysCsv,
    holidayDateKeys: holidays,
    capAtToday: true,
    timeZone: HRMS_DEFAULT_POLICY.timezone,
    minStartDateKey: HRMS_ATTENDANCE_START_DATE_KEY,
    referenceDate: new Date('2026-12-18T06:00:00Z'),
  });
  assert.equal(dec18Mtd, 2);
});

test('Monthly attendance reports format check-in/check-out times and include them in exports', () => {
  const checkIn = parseIstDateTime('2026-12-17', '09:42');
  const checkOut = parseIstDateTime('2026-12-17', '18:15');

  assert.equal(formatTime12hInTimezone(checkIn, 'Asia/Kolkata'), '09:42 AM');
  assert.equal(formatTime12hInTimezone(checkOut, 'Asia/Kolkata'), '06:15 PM');
  assert.equal(getMinutesOfDayInTimezone(checkIn, 'Asia/Kolkata'), 9 * 60 + 42);
  assert.equal(formatMinutesOfDay12h((9 * 60 + 42 + 9 * 60 + 50) / 2), '09:46 AM');

  const csvResult = buildMonthlyAttendanceExport(
    {
      monthKey: '2026-12',
      timezone: 'Asia/Kolkata',
      startDateKey: '2026-12-01',
      endDateKey: '2026-12-31',
      workingDaysInMonth: 1,
      holidaysInMonth: [],
      attendanceRows: [
        {
          userId: 'u1',
          employeeName: 'Lalit Chaudhary',
          employeeCode: 'AV-EMP-0010',
          departmentName: 'IT',
          workingDaysCount: 1,
          presentDays: 1,
          lateDays: 0,
          halfDays: 0,
          absentDays: 0,
          onLeaveDays: 0,
          totalWorkHours: 8.55,
          totalOvertimeHours: 0,
          attendancePercentage: 100,
          shortAttendanceFlag: false,
          latestCheckInTime: checkIn.toISOString(),
          latestCheckOutTime: checkOut.toISOString(),
          latestPunchDateKey: '2026-12-17',
          latestPunchStatus: 'PRESENT',
          latestIsLate: false,
          latestLateByMinutes: 0,
          avgCheckInTime: '09:42 AM',
          avgCheckOutTime: '06:15 PM',
          dailyLogs: [
            {
              dateKey: '2026-12-17',
              checkInTime: checkIn.toISOString(),
              checkOutTime: checkOut.toISOString(),
              status: 'PRESENT',
              workHours: 8.55,
              overtimeHours: 0,
              isLate: false,
              lateByMinutes: 0,
              checkInMethod: 'BIOMETRIC',
            },
          ],
        },
      ],
      leaveRows: [],
      totalEmployees: 1,
      page: 1,
      pageSize: 20,
      totalPages: 1,
      shortAttendanceCount: 0,
      averageAttendanceRate: 100,
      totalWorkHoursAll: 8.55,
      totalOvertimeHoursAll: 0,
    },
    'csv'
  );

  assert.match(csvResult.content, /Latest Check-In,Latest Check-Out,Avg Check-In,Avg Check-Out/);
  assert.match(csvResult.content, /2026-12-17,09:42 AM,06:15 PM,09:42 AM,06:15 PM/);
});
