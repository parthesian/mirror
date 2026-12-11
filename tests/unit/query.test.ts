import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../../shared/cursor.js';
import { preparePhotoOrderPatch, preparePhotoPatch } from '../../shared/patch.js';
import { readPhotoQuery } from '../../shared/query.js';
import { buildImageUrl } from '../../shared/urls.js';

describe('gallery query contract', () => {
    it('builds a Cloudflare thumbnail URL with format=auto', () => {
        expect(buildImageUrl('abc', 'thumb')).toContain('format=auto');
        expect(buildImageUrl('abc', 'full')).toBe('/api/photos/abc/image');
    });

    it('caps the page size and rejects a bad cursor or color', () => {
        const wide = readPhotoQuery(new URLSearchParams({ limit: '1000' }));
        expect(wide.ok && wide.query.limit).toBe(60);
        const fallback = readPhotoQuery(new URLSearchParams({ limit: '0' }));
        expect(fallback.ok && fallback.query.limit).toBe(24);
        const badCursor = readPhotoQuery(new URLSearchParams({ cursor: '%%%' }));
        expect(badCursor.ok).toBe(false);
        const badColor = readPhotoQuery(new URLSearchParams({ color: 'navy' }));
        expect(badColor.ok).toBe(false);
        const camera = readPhotoQuery(new URLSearchParams({ camera: '  Rolleicord  ' }));
        expect(camera.ok && camera.query.filters.camera).toBe('Rolleicord');
        const unfiltered = readPhotoQuery(new URLSearchParams());
        expect(unfiltered.ok && unfiltered.query.filters.camera).toBe('');
        const dateRange = readPhotoQuery(
            new URLSearchParams({
                takenFrom: '2024-01-01T00:00:00.000Z',
                takenTo: '2024-12-31',
            }),
        );
        expect(dateRange.ok && dateRange.query.filters.takenFrom).toBe('2024-01-01');
        expect(dateRange.ok && dateRange.query.filters.takenTo).toBe('2024-12-31');
    });

    it('keeps cursor fields stable and defaults legacy cursors without sortOrder', () => {
        const encoded = encodeCursor({
            takenAt: '2024-01-02',
            sortOrder: 3,
            uploadedAt: '2024-01-03T00:00:00.000Z',
            id: 'photo-1',
        });
        expect(decodeCursor(encoded)).toEqual({
            takenAt: '2024-01-02',
            sortOrder: 3,
            uploadedAt: '2024-01-03T00:00:00.000Z',
            id: 'photo-1',
        });

        const legacy = btoa(
            JSON.stringify({
                takenAt: '2024-01-02',
                uploadedAt: '2024-01-03T00:00:00.000Z',
                id: 'photo-1',
            }),
        );
        expect(decodeCursor(legacy)).toEqual({
            takenAt: '2024-01-02',
            sortOrder: 0,
            uploadedAt: '2024-01-03T00:00:00.000Z',
            id: 'photo-1',
        });
    });

    it('normalizes a date patch to a plain calendar date and rejects an empty place', () => {
        const dated = preparePhotoPatch({ takenAt: '2024-05-06', location: 'Kyoto' });
        expect(dated.ok && dated.patch.takenAt).toBe('2024-05-06');
        expect(dated.ok && dated.patch.location).toBe('Kyoto');
        const isoDated = preparePhotoPatch({ takenAt: '2024-05-06T00:00:00.000Z' });
        expect(isoDated.ok && isoDated.patch.takenAt).toBe('2024-05-06');
        const invalidDate = preparePhotoPatch({ takenAt: '2024-02-30' });
        expect(invalidDate).toEqual({ ok: false, error: 'A valid date is required.' });
        const empty = preparePhotoPatch({ location: '   ' });
        expect(empty).toEqual({ ok: false, error: 'Location is required.' });
    });

    it('validates batched order updates at the boundary', () => {
        const valid = preparePhotoOrderPatch({
            items: [
                { id: 'p1', sortOrder: 2 },
                { id: 'p2', sortOrder: 1, takenAt: '2025-08-29T12:00:00.000Z' },
            ],
        });
        expect(valid).toEqual({
            ok: true,
            items: [
                { id: 'p1', sortOrder: 2 },
                { id: 'p2', sortOrder: 1, takenAt: '2025-08-29' },
            ],
        });

        expect(
            preparePhotoOrderPatch({
                items: [
                    { id: 'p1', sortOrder: 2 },
                    { id: 'p1', sortOrder: 1 },
                ],
            }),
        ).toEqual({ ok: false, error: 'Duplicate photo ids are not allowed.' });

        expect(preparePhotoOrderPatch({ items: [] }).ok).toBe(false);
        expect(
            preparePhotoOrderPatch({ items: [{ id: 'p1', sortOrder: 1, takenAt: '2025-02-30' }] }),
        ).toEqual({ ok: false, error: 'A valid date is required.' });
    });
});
