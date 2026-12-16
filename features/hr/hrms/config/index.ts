export const HRMS_DEFAULT_POLICY = {
  officeName: 'ArthoVista HQ — BHA Millenium Road, Sector 62, Noida, UP 201309',
  officeLatitude: 28.612321,
  officeLongitude: 77.36582,
  geofenceRadiusMeters: 100,
  enforceGeofence: true,
  requireFaceVerification: true,
  shiftStartTime: '10:00',
  shiftEndTime: '18:15',
  lateGraceMinutes: 10, // 10:00 + 10m = 10:10 AM threshold; after 10:10 AM => HALF_DAY
  requiredDailyHours: 8.25,
  halfDayHoursThreshold: 4,
  workingDaysCsv: 'MON,TUE,WED,THU,FRI,SAT',
  defaultClQuota: 12,
  defaultSlQuota: 10,
  defaultElQuota: 15,
  defaultCompOffQuota: 0,
  faceMatchThreshold: 0.35,
  timezone: 'Asia/Kolkata',
} as const;

export const BIOMETRIC_CONSENT_POLICY_VERSION = '2026-12-v1';

export const BIOMETRIC_CONSENT_DISCLOSURE =
  'ArthoVista HRMS collects 128-dimensional facial geometry embeddings solely for workplace attendance verification. Embeddings are encrypted at rest with AES-256-GCM, optional reference snapshots are stored outside the database in private vault storage, and all biometric templates are permanently purged upon consent withdrawal, reset, or employee offboarding.';

export const BIOMETRIC_LIMITS = {
  descriptorLength: 128,
  maxStoredDescriptors: 5,
  topKMatchCount: 2,
  topKAverageMultiplier: 1.08, // 0.38 when threshold = 0.35
  strictSingleDistanceMultiplier: 0.86, // 0.30 when threshold = 0.35
  consentPolicyVersion: BIOMETRIC_CONSENT_POLICY_VERSION,
  consentDisclosure: BIOMETRIC_CONSENT_DISCLOSURE,
  securityNotice:
    'Client-side face capture & motion signals run in the browser and provide operational attendance verification only — they do not constitute hardware-attested anti-spoofing or cryptographic liveness proof.',
} as const;

export const SHORT_ATTENDANCE_THRESHOLD_PERCENT = 75;
export const HRMS_ATTENDANCE_START_DATE_KEY = '2026-12-17';

export {
  HRMS_DEFAULT_PAGE_SIZE,
  HRMS_MAX_PAGE_SIZE,
} from '../utils/pagination';
