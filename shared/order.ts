import { normalizeCalendarDate } from './dates.js';

export type OrderablePhoto = {
    id: string;
    takenAt: string;
    sortOrder: number;
    uploadedAt?: string;
};

export type PhotoOrderUpdate = {
    id: string;
    sortOrder: number;
    takenAt?: string;
};

export type DateGroupPosition = {
    date: string;
    index: number;
    size: number;
};

function dateKey(value: string): string {
    return normalizeCalendarDate(value) ?? value.trim();
}

function compareDesc(left: string, right: string): number {
    if (left === right) {
        return 0;
    }
    return left < right ? 1 : -1;
}

export function comparePhotosChronoDesc(left: OrderablePhoto, right: OrderablePhoto): number {
    const dateDiff = compareDesc(dateKey(left.takenAt), dateKey(right.takenAt));
    if (dateDiff !== 0) {
        return dateDiff;
    }
    if (left.sortOrder !== right.sortOrder) {
        return right.sortOrder - left.sortOrder;
    }
    const uploadDiff = compareDesc(left.uploadedAt ?? '', right.uploadedAt ?? '');
    if (uploadDiff !== 0) {
        return uploadDiff;
    }
    return compareDesc(left.id, right.id);
}

export function sortPhotosByDate<T extends OrderablePhoto>(photos: readonly T[]): T[] {
    return photos
        .map((photo, index) => ({ photo, index, date: dateKey(photo.takenAt) }))
        .sort((left, right) => {
            const diff = compareDesc(left.date, right.date);
            return diff !== 0 ? diff : left.index - right.index;
        })
        .map((entry) => entry.photo);
}

export function dateGroupPositions(
    photos: ReadonlyArray<{ takenAt: string }>,
): DateGroupPosition[] {
    const sizes = new Map<string, number>();
    const dates = photos.map((photo) => {
        const key = dateKey(photo.takenAt);
        sizes.set(key, (sizes.get(key) ?? 0) + 1);
        return key;
    });

    const seen = new Map<string, number>();
    return dates.map((date) => {
        const index = seen.get(date) ?? 0;
        seen.set(date, index + 1);
        return { date, index, size: sizes.get(date) ?? 1 };
    });
}

function isSameSequence(
    group: readonly OrderablePhoto[],
    savedById: ReadonlyMap<string, OrderablePhoto>,
    date: string,
): boolean {
    const savedOnDate: OrderablePhoto[] = [];
    for (const item of group) {
        const saved = savedById.get(item.id);
        if (!saved || dateKey(saved.takenAt) !== date) {
            return false;
        }
        savedOnDate.push(saved);
    }

    const expected = [...savedOnDate].sort(comparePhotosChronoDesc);
    return group.every((item, index) => expected[index]?.id === item.id);
}

export function computeOrderUpdates(
    currentPhotos: readonly OrderablePhoto[],
    savedById: ReadonlyMap<string, OrderablePhoto>,
    options: { hasMore?: boolean } = {},
): PhotoOrderUpdate[] {
    const groups = new Map<string, OrderablePhoto[]>();
    let lastDate = '';
    for (const photo of currentPhotos) {
        const date = dateKey(photo.takenAt);
        lastDate = date;
        const bucket = groups.get(date);
        if (bucket) {
            bucket.push(photo);
        } else {
            groups.set(date, [photo]);
        }
    }

    const updates: PhotoOrderUpdate[] = [];
    for (const [date, group] of groups.entries()) {
        if (isSameSequence(group, savedById, date)) {
            continue;
        }

        const existingSameDate = group
            .map((photo) => savedById.get(photo.id))
            .filter((saved): saved is OrderablePhoto =>
                Boolean(saved && dateKey(saved.takenAt) === date),
            );
        const minSaved = existingSameDate.length
            ? Math.min(...existingSameDate.map((saved) => saved.sortOrder))
            : 0;
        const preserveTailFloor = Boolean(options.hasMore && date === lastDate);
        const base = Math.max(minSaved, preserveTailFloor ? 1 : 0);

        group.forEach((photo, index) => {
            const targetSortOrder = base + (group.length - 1 - index);
            const saved = savedById.get(photo.id);
            const dateChanged = !saved || dateKey(saved.takenAt) !== date;
            if (!saved || saved.sortOrder !== targetSortOrder || dateChanged) {
                updates.push(
                    dateChanged
                        ? { id: photo.id, sortOrder: targetSortOrder, takenAt: date }
                        : { id: photo.id, sortOrder: targetSortOrder },
                );
            }
        });
    }

    return updates;
}
