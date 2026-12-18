import { WEEKDAY_TOKENS } from '../constants';

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const FULL_DAY_GRACE_HOURS = 0.25; // 15-minute tolerance before classifying below requiredDailyHours as HALF_DAY

/**
 * Computes timezone offset in milliseconds (UTC -> local) for a given instant and IANA zone.
 */
function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(date);

    const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hourNum = Number(lookup.hour === '24' ? '00' : lookup.hour);
    const utcEquivalent = Date.UTC(
      Number(lookup.year),
      Number(lookup.month) - 1,
      Number(lookup.day),
      hourNum,
      Number(lookup.minute),
      Number(lookup.second)
    );
    return utcEquivalent - Math.floor(date.getTime() / 1000) * 1000;
  } catch {
    return 5.5 * 60 * 60 * 1000; // Asia/Kolkata fallback
  }
}

/**
 * Formats a Date into `YYYY-MM-DD` inside the configured IANA timezone (default `Asia/Kolkata`).
 */
export function formatDateKeyInTimezone(
  date: Date = new Date(),
  timeZone = DEFAULT_TIMEZONE
): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(date);
  } catch {
    const shifted = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
    return shifted.toISOString().slice(0, 10);
  }
}

export function getCurrentYearInTimezone(timeZone = DEFAULT_TIMEZONE): number {
  return Number(formatDateKeyInTimezone(new Date(), timeZone).slice(0, 4));
}

/**
 * Formats `HH:MM` inside the configured IANA timezone.
 */
export function formatTimeHhMmInTimezone(
  date: Date,
  timeZone = DEFAULT_TIMEZONE
): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    return formatter.format(date);
  } catch {
    const shifted = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
    return shifted.toISOString().slice(11, 16);
  }
}

/**
 * Formats `hh:mm AM/PM` inside the configured IANA timezone for readable report displays.
 */
export function formatTime12hInTimezone(
  date: Date,
  timeZone = DEFAULT_TIMEZONE
): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return formatter.format(date);
  } catch {
    const hhMm = formatTimeHhMmInTimezone(date, timeZone);
    const [hh, mm] = hhMm.split(':').map((n) => Number.parseInt(n, 10));
    return formatMinutesOfDay12h((hh || 0) * 60 + (mm || 0));
  }
}

/**
 * Returns minutes since local midnight (0..1439) for a Date in the configured timezone.
 */
export function getMinutesOfDayInTimezone(
  date: Date,
  timeZone = DEFAULT_TIMEZONE
): number {
  const hhMm = formatTimeHhMmInTimezone(date, timeZone);
  const [hh, mm] = hhMm.split(':').map((n) => Number.parseInt(n, 10));
  const normalizedHour = Number.isFinite(hh) ? hh % 24 : 0;
  const normalizedMinute = Number.isFinite(mm) ? mm : 0;
  return normalizedHour * 60 + normalizedMinute;
}

/**
 * Formats minutes since midnight (0..1439) as `hh:mm AM/PM`.
 */
export function formatMinutesOfDay12h(totalMinutes: number): string {
  const clamped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hours24 = Math.floor(clamped / 60);
  const mins = clamped % 60;
  const period = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${String(hours12).padStart(2, '0')}:${String(mins).padStart(2, '0')} ${period}`;
}

/**
 * Converts a `YYYY-MM-DD` dateKey + `HH:MM` wall-clock time in any configured IANA timezone into a UTC `Date`.
 */
export function parseZonedDateTime(
  dateKey: string,
  timeHhMm = '00:00',
  timeZone = DEFAULT_TIMEZONE
): Date {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  const [hh, mm] = timeHhMm.split(':').map((n) => Number.parseInt(n, 10));
  const naiveUtcMs = Date.UTC(
    y,
    (m || 1) - 1,
    d || 1,
    Number.isFinite(hh) ? hh : 0,
    Number.isFinite(mm) ? mm : 0,
    0,
    0
  );
  const offset1 = getTimezoneOffsetMs(new Date(naiveUtcMs), timeZone);
  const candidate = new Date(naiveUtcMs - offset1);
  // Second pass handles DST transition boundaries accurately.
  const offset2 = getTimezoneOffsetMs(candidate, timeZone);
  return new Date(naiveUtcMs - offset2);
}

/**
 * Backward-compatible helper built on `parseZonedDateTime`.
 */
export function parseIstDateTime(
  dateKey: string,
  timeHhMm = '00:00',
  timeZone = DEFAULT_TIMEZONE
): Date {
  return parseZonedDateTime(dateKey, timeHhMm, timeZone);
}

/**
 * Computes lateness against shiftStartTime + lateGraceMinutes in configured timezone.
 */
export function evaluateCheckInLateness(params: {
  checkInTime: Date;
  dateKey: string;
  shiftStartTime: string;
  lateGraceMinutes: number;
  timezone?: string;
}): { isLate: boolean; lateByMinutes: number } {
  const shiftStart = parseZonedDateTime(
    params.dateKey,
    params.shiftStartTime,
    params.timezone ?? DEFAULT_TIMEZONE
  );
  const cutoffMs = shiftStart.getTime() + params.lateGraceMinutes * 60_000;
  const diffMs = params.checkInTime.getTime() - cutoffMs;
  if (diffMs <= 0) {
    return { isLate: false, lateByMinutes: 0 };
  }
  return {
    isLate: true,
    lateByMinutes: Math.max(1, Math.ceil(diffMs / 60_000)),
  };
}

/**
 * Computes total worked hours, overtime beyond `requiredDailyHours`, and derived attendance status on checkout.
 * - Rejects check-out times earlier than or equal to check-in time.
 * - Uses both `halfDayHoursThreshold` and `requiredDailyHours`:
 *   * `< halfDayHoursThreshold` -> `ABSENT`
 *   * When `lateAsHalfDay && wasLate`: `< requiredDailyHours` -> `HALF_DAY`, `>= requiredDailyHours` -> `LATE` (full day credit once daily target is met)
 *   * When on time (or `!lateAsHalfDay`): `>= halfDayHoursThreshold` and `< fullDayMinHours` -> `HALF_DAY`, `>= fullDayMinHours` -> `LATE` / `PRESENT`
 *   where `fullDayMinHours = Math.max(halfDayHoursThreshold, requiredDailyHours - 0.25)` so minor early-out (< 15m, e.g. 7.9h) is not penalized as HALF_DAY.
 */
export function computeCheckoutMetrics(params: {
  checkInTime: Date;
  checkOutTime: Date;
  wasLate: boolean;
  requiredDailyHours: number;
  halfDayHoursThreshold: number;
  lateAsHalfDay?: boolean;
}): {
  workHours: number;
  overtimeHours: number;
  status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT';
} {
  const diffMs = params.checkOutTime.getTime() - params.checkInTime.getTime();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    throw new Error('Check-out time must be later than check-in time.');
  }

  const diffHours = diffMs / 3_600_000;
  const workHours = Number(diffHours.toFixed(2));
  const overtimeHours =
    workHours > params.requiredDailyHours
      ? Number((workHours - params.requiredDailyHours).toFixed(2))
      : 0;

  const halfDayMin = Math.max(0.5, params.halfDayHoursThreshold);
  const fullDayMin = Math.max(
    halfDayMin,
    Number((params.requiredDailyHours - FULL_DAY_GRACE_HOURS).toFixed(2))
  );

  let status: 'PRESENT' | 'LATE' | 'HALF_DAY' | 'ABSENT';
  if (workHours < halfDayMin) {
    status = 'ABSENT';
  } else if (params.lateAsHalfDay && params.wasLate) {
    status = workHours >= params.requiredDailyHours ? 'LATE' : 'HALF_DAY';
  } else if (workHours < fullDayMin) {
    status = 'HALF_DAY';
  } else {
    status = params.wasLate ? 'LATE' : 'PRESENT';
  }

  return { workHours, overtimeHours, status };
}

export function enumerateDateKeys(
  fromDateKey: string,
  toDateKey: string,
  timeZone = DEFAULT_TIMEZONE
): string[] {
  const keys: string[] = [];
  const start = parseZonedDateTime(fromDateKey, '12:00', timeZone);
  const end = parseZonedDateTime(toDateKey, '12:00', timeZone);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) {
    return keys;
  }

  const cursor = new Date(start);
  let guard = 0;
  while (cursor <= end && guard < 370) {
    keys.push(formatDateKeyInTimezone(cursor, timeZone));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return keys;
}

export function parseWorkingWeekdays(workingDaysCsv: string): Set<number> {
  const tokens = workingDaysCsv
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const indices = new Set<number>();
  for (const token of tokens) {
    const idx = WEEKDAY_TOKENS.indexOf(token as (typeof WEEKDAY_TOKENS)[number]);
    if (idx >= 0) indices.add(idx);
  }
  if (indices.size === 0) {
    return new Set([1, 2, 3, 4, 5, 6]); // Mon-Sat fallback
  }
  return indices;
}

export function getWeekdayIndexFromDateKey(
  dateKey: string,
  timeZone = DEFAULT_TIMEZONE
): number {
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10));
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return parseZonedDateTime(dateKey, '12:00', timeZone).getUTCDay();
  }
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export interface LeaveYearBreakdown {
  totalDays: number;
  dateKeys: string[];
  daysByYear: Map<number, { days: number; dateKeys: string[] }>;
}

/**
 * Computes eligible working leave days excluding configured weekly off days AND workspace holidays,
 * split accurately across calendar years when a request spans Dec 31 -> Jan 1.
 * Returns `totalDays = 0` when the selected range contains only non-working days / holidays.
 */
export function calculateLeaveBreakdown(params: {
  fromDateKey: string;
  toDateKey: string;
  isHalfDay?: boolean;
  workingDaysCsv?: string;
  excludedHolidayDateKeys?: Set<string>;
  timeZone?: string;
}): LeaveYearBreakdown {
  const tz = params.timeZone ?? DEFAULT_TIMEZONE;
  const allDays = enumerateDateKeys(params.fromDateKey, params.toDateKey, tz);
  const workingSet = parseWorkingWeekdays(
    params.workingDaysCsv ?? 'MON,TUE,WED,THU,FRI,SAT'
  );

  const eligibleKeys = allDays.filter((dk) => {
    const isWorkingDay = workingSet.has(getWeekdayIndexFromDateKey(dk, tz));
    const isHoliday = params.excludedHolidayDateKeys?.has(dk) ?? false;
    return isWorkingDay && !isHoliday;
  });

  if (eligibleKeys.length === 0) {
    return {
      totalDays: 0,
      dateKeys: [],
      daysByYear: new Map(),
    };
  }

  if (params.isHalfDay && params.fromDateKey === params.toDateKey) {
    const yr = Number(eligibleKeys[0].slice(0, 4));
    return {
      totalDays: 0.5,
      dateKeys: eligibleKeys,
      daysByYear: new Map([[yr, { days: 0.5, dateKeys: eligibleKeys }]]),
    };
  }

  const daysByYear = new Map<number, { days: number; dateKeys: string[] }>();
  for (const dk of eligibleKeys) {
    const yr = Number(dk.slice(0, 4));
    const entry = daysByYear.get(yr);
    if (entry) {
      entry.days += 1;
      entry.dateKeys.push(dk);
    } else {
      daysByYear.set(yr, { days: 1, dateKeys: [dk] });
    }
  }

  return {
    totalDays: eligibleKeys.length,
    dateKeys: eligibleKeys,
    daysByYear,
  };
}

export function calculateInclusiveLeaveDays(params: {
  fromDateKey: string;
  toDateKey: string;
  isHalfDay?: boolean;
  workingDaysCsv?: string;
  excludedHolidayDateKeys?: Set<string>;
  timeZone?: string;
}): number {
  return calculateLeaveBreakdown(params).totalDays;
}

export function getMonthDateBounds(
  monthKey: string,
  timeZone = DEFAULT_TIMEZONE
): {
  monthKey: string;
  startDateKey: string;
  endDateKey: string;
  daysInMonth: number;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  const nowKey = formatDateKeyInTimezone(new Date(), timeZone);
  const year = match ? Number(match[1]) : Number(nowKey.slice(0, 4));
  const month = match ? Number(match[2]) : Number(nowKey.slice(5, 7));

  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const paddedMonth = String(month).padStart(2, '0');
  return {
    monthKey: `${year}-${paddedMonth}`,
    startDateKey: `${year}-${paddedMonth}-01`,
    endDateKey: `${year}-${paddedMonth}-${String(daysInMonth).padStart(2, '0')}`,
    daysInMonth,
  };
}

export function countWorkingDaysInMonth(params: {
  monthKey: string;
  workingDaysCsv: string;
  holidayDateKeys?: Set<string>;
  capAtToday?: boolean;
  timeZone?: string;
  minStartDateKey?: string;
  referenceDate?: Date;
}): number {
  const tz = params.timeZone ?? DEFAULT_TIMEZONE;
  const { startDateKey, endDateKey } = getMonthDateBounds(params.monthKey, tz);
  const todayKey = formatDateKeyInTimezone(params.referenceDate ?? new Date(), tz);
  const effectiveStart =
    params.minStartDateKey && params.minStartDateKey > startDateKey
      ? params.minStartDateKey
      : startDateKey;
  const effectiveEnd =
    params.capAtToday && todayKey >= startDateKey && todayKey < endDateKey
      ? todayKey
      : endDateKey;

  if (effectiveStart > effectiveEnd || (params.capAtToday && todayKey < startDateKey)) {
    return 0;
  }

  const workingSet = parseWorkingWeekdays(params.workingDaysCsv);
  const dates = enumerateDateKeys(effectiveStart, effectiveEnd, tz);
  return dates.filter(
    (dk) =>
      workingSet.has(getWeekdayIndexFromDateKey(dk, tz)) &&
      !params.holidayDateKeys?.has(dk)
  ).length;
}
