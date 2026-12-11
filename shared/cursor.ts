export type PhotoCursor = {
    takenAt: string;
    sortOrder: number;
    uploadedAt: string;
    id: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

export function encodeCursor(record: {
    takenAt: string;
    sortOrder?: number;
    uploadedAt: string;
    id: string;
}): string {
    return btoa(
        JSON.stringify({
            takenAt: record.takenAt,
            sortOrder:
                typeof record.sortOrder === 'number' && Number.isFinite(record.sortOrder)
                    ? Math.trunc(record.sortOrder)
                    : 0,
            uploadedAt: record.uploadedAt,
            id: record.id,
        }),
    );
}

export function decodeCursor(rawCursor: string | null | undefined): PhotoCursor | null {
    if (!rawCursor) {
        return null;
    }

    try {
        const parsed: unknown = JSON.parse(atob(rawCursor));
        if (
            !isRecord(parsed) ||
            typeof parsed.takenAt !== 'string' ||
            typeof parsed.id !== 'string'
        ) {
            return null;
        }
        if (!parsed.takenAt || !parsed.id) {
            return null;
        }
        const sortOrder =
            typeof parsed.sortOrder === 'number' && Number.isFinite(parsed.sortOrder)
                ? Math.trunc(parsed.sortOrder)
                : 0;
        const uploadedAt =
            typeof parsed.uploadedAt === 'string' && parsed.uploadedAt
                ? parsed.uploadedAt
                : parsed.takenAt;
        return {
            takenAt: parsed.takenAt,
            sortOrder,
            uploadedAt,
            id: parsed.id,
        };
    } catch {
        return null;
    }
}
