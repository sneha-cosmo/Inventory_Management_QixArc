/**
 * Central Injectable Clock with Configurable Business Timezone
 * Provides a single source of time for all date comparisons, expiry calculations,
 * stock aging, forecasts, timestamps, and period dropdowns in the application.
 * Eliminates hardcoded literal dates and UTC calendar-day drift.
 */

export const DEFAULT_BUSINESS_TIMEZONE = 'Asia/Kolkata';

export const SUPPORTED_BUSINESS_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Kolkata', label: 'India Standard Time (Asia/Kolkata, UTC+05:30)' },
  { value: 'UTC', label: 'Coordinated Universal Time (UTC)' },
  { value: 'Asia/Dubai', label: 'Gulf Standard Time (Asia/Dubai, UTC+04:00)' },
  { value: 'Asia/Singapore', label: 'Singapore Time (Asia/Singapore, UTC+08:00)' },
  { value: 'Europe/London', label: 'United Kingdom (Europe/London)' },
  { value: 'America/New_York', label: 'US Eastern (America/New_York)' }
];

let injectedDate: Date | null = null;
let businessTimezone: string = DEFAULT_BUSINESS_TIMEZONE;

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATETIME_REGEX = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;   // 1-31
  hour: number;  // 0-23
  minute: number;
  second: number;
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function getZonedPartsFromDate(date: Date, timeZone: string): ZonedParts | null {
  if (Number.isNaN(date.getTime())) return null;
  const effectiveTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_BUSINESS_TIMEZONE;
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: effectiveTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }

  const rawHour = Number(map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute),
    second: Number(map.second)
  };
}

function resolveCalendarParts(input: Date | string, timeZone: string): ZonedParts | null {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const dateOnlyMatch = DATE_ONLY_REGEX.exec(trimmed);
    if (dateOnlyMatch) {
      return {
        year: Number(dateOnlyMatch[1]),
        month: Number(dateOnlyMatch[2]),
        day: Number(dateOnlyMatch[3]),
        hour: 0,
        minute: 0,
        second: 0
      };
    }

    const localDtMatch = LOCAL_DATETIME_REGEX.exec(trimmed);
    if (localDtMatch) {
      return {
        year: Number(localDtMatch[1]),
        month: Number(localDtMatch[2]),
        day: Number(localDtMatch[3]),
        hour: Number(localDtMatch[4]),
        minute: Number(localDtMatch[5]),
        second: Number(localDtMatch[6] || '0')
      };
    }

    return getZonedPartsFromDate(new Date(trimmed), timeZone);
  }

  return getZonedPartsFromDate(input, timeZone);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export const Clock = {
  /**
   * Returns the configured business timezone (defaults to 'Asia/Kolkata').
   */
  getBusinessTimezone(): string {
    return businessTimezone;
  },

  /**
   * Sets the business timezone used for all date strings, comparisons, and formatted timestamps.
   * Ignores invalid IANA timezone names and keeps the current value.
   */
  setBusinessTimezone(tz: string): void {
    if (tz && isValidTimeZone(tz)) {
      businessTimezone = tz;
    }
  },

  /**
   * Resets the business timezone back to the default ('Asia/Kolkata').
   */
  resetTimezone(): void {
    businessTimezone = DEFAULT_BUSINESS_TIMEZONE;
  },

  /**
   * Sets the current clock to a specific date (used for deterministic testing or historical auditing).
   */
  setCurrentDate(date: Date | string): void {
    injectedDate = typeof date === 'string' ? new Date(date) : new Date(date.getTime());
  },

  /**
   * Resets the clock to use the actual system current date.
   */
  resetClock(): void {
    injectedDate = null;
  },

  /**
   * Returns the current instant (either injected or real system date).
   */
  getCurrentDate(): Date {
    return injectedDate ? new Date(injectedDate.getTime()) : new Date();
  },

  /**
   * Returns the current calendar date formatted as YYYY-MM-DD in the business timezone.
   */
  getCurrentDateString(tz: string = businessTimezone): string {
    return this.formatDate(this.getCurrentDate(), tz);
  },

  /**
   * Returns the current year and month as YYYY-MM in the business timezone.
   */
  getCurrentYearMonth(tz: string = businessTimezone): string {
    const parts = resolveCalendarParts(this.getCurrentDate(), tz);
    if (!parts) return '';
    return `${parts.year}-${pad2(parts.month)}`;
  },

  /**
   * Formats a Date or date string into YYYY-MM-DD in the business timezone.
   * Date-only YYYY-MM-DD strings preserve their exact calendar date.
   */
  formatDate(d: Date | string, tz: string = businessTimezone): string {
    const parts = resolveCalendarParts(d, tz);
    if (!parts) return '';
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`;
  },

  /**
   * Formats a Date or timestamp string into YYYY-MM-DD HH:mm:ss in the business timezone
   * (also matches NIC IRP AckDt format).
   */
  formatDateTime(d: Date | string = this.getCurrentDate(), tz: string = businessTimezone): string {
    const parts = resolveCalendarParts(d, tz);
    if (!parts) return '';
    return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)} ${pad2(parts.hour)}:${pad2(parts.minute)}:${pad2(parts.second)}`;
  },

  /**
   * Formats a timestamp for human-readable UI display in the business timezone.
   */
  formatDisplayDate(
    d: Date | string = this.getCurrentDate(),
    options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' },
    tz: string = businessTimezone
  ): string {
    const date = typeof d === 'string' ? new Date(d) : d;
    if (Number.isNaN(date.getTime())) return '';
    const effectiveTz = isValidTimeZone(tz) ? tz : DEFAULT_BUSINESS_TIMEZONE;
    return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: effectiveTz }).format(date);
  },

  /**
   * Formats a time-of-day string in the business timezone.
   */
  formatDisplayTime(
    d: Date | string = this.getCurrentDate(),
    options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false },
    tz: string = businessTimezone
  ): string {
    const date = typeof d === 'string' ? new Date(d) : d;
    if (Number.isNaN(date.getTime())) return '';
    const effectiveTz = isValidTimeZone(tz) ? tz : DEFAULT_BUSINESS_TIMEZONE;
    return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: effectiveTz }).format(date);
  },

  /**
   * Formats a full human-readable date + time string in the business timezone.
   */
  formatDisplayDateTime(
    d: Date | string = this.getCurrentDate(),
    tz: string = businessTimezone
  ): string {
    const formatted = this.formatDateTime(d, tz);
    if (!formatted) return '';
    return `${formatted} (${tz})`;
  },

  /**
   * Offsets days from baseDate (or current clock) and returns a new Date.
   */
  offsetDays(days: number, baseDate?: Date | string): Date {
    const base = !baseDate
      ? this.getCurrentDate()
      : (typeof baseDate === 'string' ? new Date(baseDate) : new Date(baseDate.getTime()));
    return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
  },

  /**
   * Offsets calendar days in the business timezone and returns YYYY-MM-DD.
   */
  offsetDaysString(days: number, baseDate?: Date | string, tz: string = businessTimezone): string {
    const parts = resolveCalendarParts(baseDate ?? this.getCurrentDate(), tz);
    if (!parts) return '';
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
  },

  /**
   * Offsets months from baseDate (or current clock) in the business timezone and returns YYYY-MM.
   */
  offsetMonthsString(months: number, baseDate?: Date | string, tz: string = businessTimezone): string {
    const parts = resolveCalendarParts(baseDate ?? this.getCurrentDate(), tz);
    if (!parts) return '';
    const shifted = new Date(Date.UTC(parts.year, parts.month - 1 + months, 1));
    return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`;
  },

  /**
   * Returns list of recent months (e.g. for last 6 months trend / period filters)
   * in format { key: 'YYYY-MM', label: 'Month YYYY', monthCode: '01', monthName: 'Jan', year }
   */
  getRecentMonths(
    count: number = 6,
    baseDate?: Date | string,
    tz: string = businessTimezone
  ): Array<{ key: string; label: string; monthCode: string; monthName: string; year: number }> {
    const results: Array<{ key: string; label: string; monthCode: string; monthName: string; year: number }> = [];
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const parts = resolveCalendarParts(baseDate ?? this.getCurrentDate(), tz);
    if (!parts) return results;

    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(Date.UTC(parts.year, parts.month - 1 - i, 1));
      const year = d.getUTCFullYear();
      const monthIndex = d.getUTCMonth();
      const monthCode = pad2(monthIndex + 1);
      const key = `${year}-${monthCode}`;
      const monthName = monthNames[monthIndex];
      results.push({
        key,
        label: `${monthName} ${year}`,
        monthCode,
        monthName,
        year
      });
    }
    return results;
  },

  /**
   * Calculates the difference in integer calendar days between targetDate and baseDate
   * (defaults to current clock) using calendar dates in the business timezone.
   * Positive value = targetDate is in the future.
   * Zero = same calendar day in business timezone.
   * Negative = targetDate is in the past.
   */
  diffInDays(targetDate: string | Date, baseDate?: Date | string, tz: string = businessTimezone): number {
    const targetParts = resolveCalendarParts(targetDate, tz);
    const baseParts = resolveCalendarParts(baseDate ?? this.getCurrentDate(), tz);
    if (!targetParts || !baseParts) return 0;

    const utcTarget = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day);
    const utcBase = Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day);

    return Math.floor((utcTarget - utcBase) / (1000 * 60 * 60 * 24));
  },

  parse(dateStr: string): number {
    return Date.parse(dateStr);
  },

  fromDate(ms: number): Date {
    return new Date(ms);
  },

  getDaysInMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
  },

  parseDate(dateStr: string): Date {
    return new Date(dateStr);
  }
};
