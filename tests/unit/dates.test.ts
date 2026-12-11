import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    calendarDayNumber,
    formatCalendarDate,
    formatCalendarDateDisplay,
    normalizeCalendarDate,
    parseCalendarDate,
    todayLocalCalendarDate,
} from '../../shared/dates.js';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('calendar dates', () => {
    it('parses and normalizes plain YYYY-MM-DD dates and legacy ISO strings', () => {
        expect(parseCalendarDate('2025-08-29')).toEqual({ year: 2025, month: 8, day: 29 });
        expect(normalizeCalendarDate('2025-08-29')).toBe('2025-08-29');
        expect(normalizeCalendarDate('2025-08-29T00:00:00.000Z')).toBe('2025-08-29');
        expect(normalizeCalendarDate('2025-08-29T12:00:00.000Z')).toBe('2025-08-29');
        expect(normalizeCalendarDate('2024-02-29')).toBe('2024-02-29');
        expect(formatCalendarDate(2025, 1, 5)).toBe('2025-01-05');
    });

    it('rejects impossible calendar dates and non-date strings', () => {
        expect(parseCalendarDate('')).toBeNull();
        expect(parseCalendarDate('2023-02-29')).toBeNull();
        expect(parseCalendarDate('2025-02-30')).toBeNull();
        expect(parseCalendarDate('2025-13-01')).toBeNull();
        expect(parseCalendarDate('2025-00-10')).toBeNull();
        expect(parseCalendarDate('not-a-date')).toBeNull();
    });

    it('formats calendar dates identically without timezone shifting', () => {
        expect(formatCalendarDateDisplay('2025-08-29')).toBe('August 29, 2025');
        expect(formatCalendarDateDisplay('2025-01-01T00:00:00.000Z')).toBe('January 1, 2025');
        expect(formatCalendarDateDisplay('2024-12-31T23:59:59.000Z')).toBe('December 31, 2024');
        expect(formatCalendarDateDisplay('invalid')).toBe('');
    });

    it('computes exact calendar day differences', () => {
        const start = calendarDayNumber('2024-01-01');
        const later = calendarDayNumber('2024-02-01');
        expect(start).not.toBeNull();
        expect(later).not.toBeNull();
        expect((later ?? 0) - (start ?? 0)).toBe(31);
        expect(todayLocalCalendarDate(new Date(2025, 7, 29, 23, 30, 0))).toBe('2025-08-29');
    });

    it('keeps upload, calendar selection, and public display identical across timezones', () => {
        const probe = `
            const fs = require('node:fs');
            const path = require('node:path');
            const vm = require('node:vm');

            const root = ${JSON.stringify(repoRoot)};
            const sandbox = {
                window: { CONFIG: { API_BASE_URL: '' }, GalleryOrder: { readStoredMode: () => 'chrono' } },
                document: { addEventListener() {}, body: {} },
                MutationObserver: class { observe() {} },
                globalThis: null,
                console,
                Event: class { constructor(type) { this.type = type; } },
                URL,
                URLSearchParams
            };
            sandbox.globalThis = sandbox;
            vm.createContext(sandbox);

            vm.runInContext(fs.readFileSync(path.join(root, 'js/generated/photo-colors.js'), 'utf8'), sandbox);
            sandbox.window.PhotoDates = sandbox.PhotoDates;
            sandbox.window.PhotoColors = sandbox.PhotoColors;
            vm.runInContext(fs.readFileSync(path.join(root, 'js/imageService.js'), 'utf8'), sandbox);
            vm.runInContext(fs.readFileSync(path.join(root, 'js/customCalendar.js'), 'utf8'), sandbox);

            const service = new sandbox.window.ImageService();
            const picked = '2025-08-29';
            const normalized = service.normalizeTimestamp(picked);
            const displayed = service.formatTimestamp(normalized);
            const midnightDisplay = service.formatTimestamp('2025-08-29T00:00:00.000Z');
            const noonDisplay = service.formatTimestamp('2025-08-29T12:00:00.000Z');

            const input = { value: '2025-08-29', dispatched: [], dispatchEvent(e) { this.dispatched.push(e.type); } };
            const cal = Object.create(sandbox.window.CustomCalendar.prototype);
            cal.inputElement = input;
            cal.currentDate = new Date(2025, 7, 1);
            cal.selectedDate = null;
            cal.renderCalendar = () => {};
            cal.hide = () => {};
            const parsedInitial = cal.parseLocalCalendarDate(input.value);
            cal.selectDate(29);

            console.log(JSON.stringify({
                normalized,
                displayed,
                midnightDisplay,
                noonDisplay,
                initialDay: parsedInitial.getDate(),
                selectedValue: input.value
            }));
        `;

        for (const tz of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland', 'UTC']) {
            const raw = execFileSync(process.execPath, ['-e', probe], {
                env: { ...process.env, TZ: tz },
                encoding: 'utf8',
            }).trim();
            expect(JSON.parse(raw), `timezone ${tz}`).toEqual({
                normalized: '2025-08-29',
                displayed: 'August 29, 2025',
                midnightDisplay: 'August 29, 2025',
                noonDisplay: 'August 29, 2025',
                initialDay: 29,
                selectedValue: '2025-08-29',
            });
        }
    });
});
