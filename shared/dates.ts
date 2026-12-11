export type CalendarDate = {
    year: number;
    month: number;
    day: number;
};

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_PREFIX = /^\d{4}-\d{2}-\d{2}[T\s]/;
const MS_PER_DAY = 86_400_000;

const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
] as const;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return false;
    }
    const probe = new Date(Date.UTC(year, month - 1, day));
    return (
        probe.getUTCFullYear() === year &&
        probe.getUTCMonth() + 1 === month &&
        probe.getUTCDate() === day
    );
}

export function formatCalendarDate(year: number, month: number, day: number): string {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseCalendarDate(value: string | null | undefined): CalendarDate | null {
    if (typeof value !== 'string') {
        return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
        return null;
    }

    const match = DATE_ONLY_PATTERN.exec(trimmed);
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        return isValidCalendarDate(year, month, day) ? { year, month, day } : null;
    }

    if (!ISO_DATETIME_PREFIX.test(trimmed)) {
        return null;
    }

    const timestamp = Date.parse(trimmed);
    if (!Number.isFinite(timestamp)) {
        return null;
    }
    const date = new Date(timestamp);
    return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
    };
}

export function normalizeCalendarDate(value: string | null | undefined): string | null {
    const parsed = parseCalendarDate(value);
    return parsed ? formatCalendarDate(parsed.year, parsed.month, parsed.day) : null;
}

export function formatCalendarDateDisplay(value: string | null | undefined): string {
    const parsed = parseCalendarDate(value);
    if (!parsed) {
        return '';
    }
    const monthName = MONTH_NAMES[parsed.month - 1];
    return monthName ? `${monthName} ${parsed.day}, ${parsed.year}` : '';
}

export function calendarDayNumber(value: string | null | undefined): number | null {
    const parsed = parseCalendarDate(value);
    if (!parsed) {
        return null;
    }
    return Math.floor(Date.UTC(parsed.year, parsed.month - 1, parsed.day) / MS_PER_DAY);
}

export function todayLocalCalendarDate(now: Date = new Date()): string {
    return formatCalendarDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
