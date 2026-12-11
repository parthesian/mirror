import { describe, expect, it } from 'vitest';
import {
    comparePhotosChronoDesc,
    computeOrderUpdates,
    dateGroupPositions,
    type OrderablePhoto,
    sortPhotosByDate,
} from '../../shared/order.js';

describe('photo ordering', () => {
    it('sorts newest date first and preserves relative order for same-day photos', () => {
        const input: OrderablePhoto[] = [
            { id: 'old', takenAt: '2024-05-01', sortOrder: 0 },
            { id: 'day-a', takenAt: '2025-08-29', sortOrder: 0 },
            { id: 'day-b', takenAt: '2025-08-29', sortOrder: 2 },
            { id: 'newest', takenAt: '2025-09-02', sortOrder: 0 },
        ];
        expect(sortPhotosByDate(input).map((photo) => photo.id)).toEqual([
            'newest',
            'day-a',
            'day-b',
            'old',
        ]);
    });

    it('breaks ties by sortOrder, then uploadedAt, then id descending', () => {
        const photos: OrderablePhoto[] = [
            {
                id: 'a',
                takenAt: '2025-08-29',
                sortOrder: 0,
                uploadedAt: '2025-08-30T01:00:00.000Z',
            },
            {
                id: 'b',
                takenAt: '2025-08-29',
                sortOrder: 2,
                uploadedAt: '2025-08-30T00:00:00.000Z',
            },
            {
                id: 'c',
                takenAt: '2025-08-29',
                sortOrder: 0,
                uploadedAt: '2025-08-30T02:00:00.000Z',
            },
        ];
        expect([...photos].sort(comparePhotosChronoDesc).map((photo) => photo.id)).toEqual([
            'b',
            'c',
            'a',
        ]);
    });

    it('labels same-day group positions', () => {
        expect(
            dateGroupPositions([
                { takenAt: '2025-09-01' },
                { takenAt: '2025-08-29' },
                { takenAt: '2025-08-29' },
                { takenAt: '2025-08-29' },
            ]),
        ).toEqual([
            { date: '2025-09-01', index: 0, size: 1 },
            { date: '2025-08-29', index: 0, size: 3 },
            { date: '2025-08-29', index: 1, size: 3 },
            { date: '2025-08-29', index: 2, size: 3 },
        ]);
    });

    it('emits minimal diff updates only for changed rows', () => {
        const p1: OrderablePhoto = {
            id: 'p1',
            takenAt: '2025-08-29',
            sortOrder: 2,
            uploadedAt: '2025-08-30T03:00:00.000Z',
        };
        const p2: OrderablePhoto = {
            id: 'p2',
            takenAt: '2025-08-29',
            sortOrder: 1,
            uploadedAt: '2025-08-30T02:00:00.000Z',
        };
        const p3: OrderablePhoto = {
            id: 'p3',
            takenAt: '2025-08-29',
            sortOrder: 0,
            uploadedAt: '2025-08-30T01:00:00.000Z',
        };
        const p4: OrderablePhoto = {
            id: 'p4',
            takenAt: '2025-08-20',
            sortOrder: 0,
            uploadedAt: '2025-08-21T01:00:00.000Z',
        };
        const saved = [p1, p2, p3, p4];
        const savedById = new Map(saved.map((photo) => [photo.id, photo]));

        expect(computeOrderUpdates(saved, savedById)).toEqual([]);

        expect(computeOrderUpdates([p2, p1, p3, p4], savedById)).toEqual([
            { id: 'p2', sortOrder: 2 },
            { id: 'p1', sortOrder: 1 },
        ]);
    });

    it('keeps reordered tail-date photos above unloaded pages when hasMore is true', () => {
        const p1: OrderablePhoto = {
            id: 'p1',
            takenAt: '2025-08-29',
            sortOrder: 0,
            uploadedAt: '2025-08-30T02:00:00.000Z',
        };
        const p2: OrderablePhoto = {
            id: 'p2',
            takenAt: '2025-08-29',
            sortOrder: 0,
            uploadedAt: '2025-08-30T01:00:00.000Z',
        };
        const savedById = new Map([p1, p2].map((photo) => [photo.id, photo]));

        expect(computeOrderUpdates([p2, p1], savedById, { hasMore: true })).toEqual([
            { id: 'p2', sortOrder: 2 },
            { id: 'p1', sortOrder: 1 },
        ]);
    });

    it('includes takenAt when a photo moves into another date group', () => {
        const saved: OrderablePhoto[] = [
            { id: 'a', takenAt: '2025-08-29', sortOrder: 1 },
            { id: 'b', takenAt: '2025-08-29', sortOrder: 0 },
            { id: 'c', takenAt: '2025-08-20', sortOrder: 0 },
        ];
        const savedById = new Map(saved.map((photo) => [photo.id, photo]));
        const edited: OrderablePhoto[] = [
            { id: 'c', takenAt: '2025-08-29', sortOrder: 0 },
            { id: 'a', takenAt: '2025-08-29', sortOrder: 1 },
            { id: 'b', takenAt: '2025-08-29', sortOrder: 0 },
        ];

        expect(computeOrderUpdates(edited, savedById)).toEqual([
            { id: 'c', sortOrder: 2, takenAt: '2025-08-29' },
        ]);
    });
});
