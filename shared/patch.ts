import { parseColors, serializeColors } from './colors.js';
import { normalizeCalendarDate } from './dates.js';
import type { PhotoOrderUpdate } from './order.js';
import { type PhotoPatchInput, photoOrderPatchSchema, photoPatchSchema } from './schemas.js';

export type PhotoPatch = {
    location?: string;
    description?: string;
    country?: string;
    state?: string;
    camera?: string;
    film?: string;
    takenAt?: string;
    sortOrder?: number;
    latitude?: number | null;
    longitude?: number | null;
    colors?: string;
};

export type PatchRead = { ok: true; patch: PhotoPatch } | { ok: false; error: string };

export type OrderPatchRead = { ok: true; items: PhotoOrderUpdate[] } | { ok: false; error: string };

const TEXT_FIELDS = ['location', 'description', 'country', 'state', 'camera', 'film'] as const;

type TextField = (typeof TEXT_FIELDS)[number];

export function normalizeTakenAt(value: string): string | null {
    return normalizeCalendarDate(value);
}

export function normalizeCoordinate(
    value: unknown,
    minimum: number,
    maximum: number,
): { valid: true; value: number | null } | { valid: false; value: null } {
    if (value === null || value === '') {
        return { valid: true, value: null };
    }

    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
        return { valid: false, value: null };
    }

    return { valid: true, value: parsed };
}

function textValue(input: PhotoPatchInput, field: TextField): string | undefined {
    const value = input[field];
    return typeof value === 'string' ? value.trim() : undefined;
}

export function preparePhotoPatch(payload: unknown): PatchRead {
    const parsed = photoPatchSchema.safeParse(payload);
    if (!parsed.success) {
        return { ok: false, error: 'A valid metadata object is required.' };
    }

    const input = parsed.data;
    const patch: PhotoPatch = {};

    for (const field of TEXT_FIELDS) {
        if (input[field] === undefined) {
            continue;
        }
        const value = textValue(input, field) ?? '';
        if (field === 'location' && !value) {
            return { ok: false, error: 'Location is required.' };
        }
        patch[field] = value;
    }

    if (input.takenAt !== undefined) {
        const takenAt = normalizeCalendarDate(input.takenAt);
        if (!takenAt) {
            return { ok: false, error: 'A valid date is required.' };
        }
        patch.takenAt = takenAt;
    }

    if (input.sortOrder !== undefined) {
        patch.sortOrder = input.sortOrder;
    }

    if (input.latitude !== undefined) {
        const latitude = normalizeCoordinate(input.latitude, -90, 90);
        if (!latitude.valid) {
            return { ok: false, error: 'Latitude must be between -90 and 90.' };
        }
        patch.latitude = latitude.value;
    }

    if (input.longitude !== undefined) {
        const longitude = normalizeCoordinate(input.longitude, -180, 180);
        if (!longitude.valid) {
            return { ok: false, error: 'Longitude must be between -180 and 180.' };
        }
        patch.longitude = longitude.value;
    }

    if (input.colors !== undefined) {
        patch.colors = serializeColors(parseColors(input.colors));
    }

    if (Object.keys(patch).length === 0) {
        return { ok: false, error: 'No editable metadata fields were supplied.' };
    }

    return { ok: true, patch };
}

export function preparePhotoOrderPatch(payload: unknown): OrderPatchRead {
    const parsed = photoOrderPatchSchema.safeParse(payload);
    if (!parsed.success) {
        return { ok: false, error: 'A valid list of photo order updates is required.' };
    }

    const seen = new Set<string>();
    const items: PhotoOrderUpdate[] = [];
    for (const entry of parsed.data.items) {
        if (seen.has(entry.id)) {
            return { ok: false, error: 'Duplicate photo ids are not allowed.' };
        }
        seen.add(entry.id);

        if (entry.takenAt !== undefined) {
            const takenAt = normalizeCalendarDate(entry.takenAt);
            if (!takenAt) {
                return { ok: false, error: 'A valid date is required.' };
            }
            items.push({ id: entry.id, sortOrder: entry.sortOrder, takenAt });
        } else {
            items.push({ id: entry.id, sortOrder: entry.sortOrder });
        }
    }

    return { ok: true, items };
}
