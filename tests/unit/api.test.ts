import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { app } from '../../server/app.js';
import type { Bindings } from '../../server/env.js';
import { photoDetailSchema, photoListItemSchema } from '../../shared/schemas.js';
import { openTestDb } from '../helpers/sqliteD1.js';

const listSchema = z.object({
    photos: z.array(photoListItemSchema),
    hasMore: z.boolean(),
    nextCursor: z.string().nullable(),
});

const colorFacetSchema = z.object({
    colors: z.array(
        z.object({
            value: z.string(),
            count: z.number(),
        }),
    ),
});

const cameraFacetSchema = z.object({
    cameras: z.array(
        z.object({
            value: z.string(),
            label: z.string(),
            count: z.number(),
        }),
    ),
});

const OWNER = 'owner@example.com';

function memoryBucket() {
    const objects = new Map<string, { body: ArrayBuffer; contentType: string }>();
    return {
        objects,
        async put(
            key: string,
            value: ArrayBuffer | ArrayBufferView,
            options?: { httpMetadata?: { contentType?: string } },
        ) {
            const view =
                value instanceof ArrayBuffer
                    ? new Uint8Array(value)
                    : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
            const copy = new Uint8Array(view.byteLength);
            copy.set(view);
            objects.set(key, {
                body: copy.buffer,
                contentType: options?.httpMetadata?.contentType ?? 'application/octet-stream',
            });
        },
        async get(key: string) {
            const found = objects.get(key);
            if (!found) {
                return null;
            }
            return {
                body: found.body,
                writeHttpMetadata(headers: Headers) {
                    headers.set('content-type', found.contentType);
                },
            };
        },
        async delete(key: string) {
            objects.delete(key);
        },
    };
}

function bindEnv(): {
    env: Bindings;
    bucket: ReturnType<typeof memoryBucket>;
    sqlite: ReturnType<typeof openTestDb>['sqlite'];
    stats: ReturnType<typeof openTestDb>['stats'];
} {
    const { d1, sqlite, stats } = openTestDb();
    const bucket = memoryBucket();
    const env: Bindings = {
        PHOTO_DB: d1,
        PHOTO_BUCKET: bucket as unknown as Bindings['PHOTO_BUCKET'],
        ADMIN_EMAIL_ALLOWLIST: OWNER,
    };
    return { env, bucket, sqlite, stats };
}

function adminHeaders(): HeadersInit {
    return { 'cf-access-authenticated-user-email': OWNER };
}

describe('photo API', () => {
    it('pages the public list in taken-at order and filters by color', async () => {
        const { env } = bindEnv();
        const older = await upload(env, {
            location: 'Kyoto',
            takenAt: '2020-01-01T00:00:00.000Z',
            colors: '["blue"]',
        });
        const newer = await upload(env, {
            location: 'Paris',
            takenAt: '2022-01-01T00:00:00.000Z',
            colors: '["red"]',
        });

        const first = await app.request('/api/photos?limit=1', {}, env);
        expect(first.status).toBe(200);
        const firstBody = listSchema.parse(await first.json());
        expect(firstBody.photos.map((photo) => photo.id)).toEqual([newer]);
        expect(firstBody.hasMore).toBe(true);
        expect(firstBody.nextCursor).toBeTruthy();

        const second = await app.request(
            `/api/photos?limit=1&cursor=${encodeURIComponent(firstBody.nextCursor ?? '')}`,
            {},
            env,
        );
        const secondBody = listSchema.parse(await second.json());
        expect(secondBody.photos.map((photo) => photo.id)).toEqual([older]);
        expect(secondBody.hasMore).toBe(false);

        const blue = await app.request('/api/photos?color=blue', {}, env);
        const blueBody = listSchema.parse(await blue.json());
        expect(blueBody.photos.map((photo) => photo.id)).toEqual([older]);

        const bad = await app.request('/api/photos?cursor=not-a-cursor', {}, env);
        expect(bad.status).toBe(400);
    });

    it('filters by camera and keeps camera facets open while a camera is selected', async () => {
        const { env } = bindEnv();
        const newer = await upload(env, {
            location: 'Kyoto',
            takenAt: '2020-01-01T00:00:00.000Z',
            colors: '["blue"]',
            camera: 'Rolleicord',
            country: 'Japan',
        });
        const older = await upload(env, {
            location: 'Osaka',
            takenAt: '2019-05-01T00:00:00.000Z',
            colors: '["green"]',
            camera: 'rolleicord',
        });
        await upload(env, {
            location: 'Paris',
            takenAt: '2021-01-01T00:00:00.000Z',
            colors: '["red"]',
            camera: 'iPhone 15 Pro',
            country: 'France',
        });
        await upload(env, {
            location: 'Rome',
            takenAt: '2022-01-01T00:00:00.000Z',
            colors: '["blue"]',
            camera: '   ',
        });

        const filtered = await app.request('/api/photos?camera=ROLLEICORD', {}, env);
        expect(filtered.status).toBe(200);
        const filteredBody = listSchema.parse(await filtered.json());
        expect(filteredBody.photos.map((photo) => photo.id)).toEqual([newer, older]);

        const facets = await app.request('/api/photos/cameras?camera=Rolleicord', {}, env);
        expect(facets.status).toBe(200);
        const facetBody = cameraFacetSchema.parse(await facets.json());
        expect(facetBody.cameras).toEqual([
            { value: 'iPhone 15 Pro', label: 'iPhone 15 Pro', count: 1 },
            { value: 'Rolleicord', label: 'Rolleicord', count: 2 },
        ]);

        const japan = await app.request('/api/photos/cameras?country=Japan', {}, env);
        const japanBody = cameraFacetSchema.parse(await japan.json());
        expect(japanBody.cameras.map((camera) => camera.value)).toEqual(['Rolleicord']);

        const colors = await app.request('/api/photos/colors?camera=Rolleicord', {}, env);
        const colorBody = colorFacetSchema.parse(await colors.json());
        expect(colorBody.colors.map((color) => color.value)).toEqual(['green', 'blue']);

        const timelineResponse = await app.request(
            '/api/photos/timeline?camera=Rolleicord',
            {},
            env,
        );
        const timeline = z
            .object({
                groups: z.array(
                    z.object({ year: z.number(), month: z.number(), count: z.number() }),
                ),
            })
            .parse(await timelineResponse.json());
        expect(timeline.groups).toEqual([
            { year: 2020, month: 1, count: 1 },
            { year: 2019, month: 5, count: 1 },
        ]);
    });

    it('returns color facets without applying the selected color', async () => {
        const { env } = bindEnv();
        await upload(env, {
            location: 'Kyoto',
            takenAt: '2020-01-01T00:00:00.000Z',
            colors: '["blue","green"]',
        });
        await upload(env, {
            location: 'Paris',
            takenAt: '2021-01-01T00:00:00.000Z',
            colors: '["red"]',
        });
        const response = await app.request('/api/photos/colors?color=blue', {}, env);
        expect(response.status).toBe(200);
        const body = colorFacetSchema.parse(await response.json());
        expect(body.colors.map((color) => color.value)).toEqual(['red', 'green', 'blue']);
    });

    it('rejects an anonymous admin call and saves a metadata patch', async () => {
        const { env } = bindEnv();
        const id = await upload(env, {
            location: 'Kyoto',
            takenAt: '2020-06-01T00:00:00.000Z',
            colors: '[]',
        });
        const denied = await app.request('/api/admin/photos', {}, env);
        expect(denied.status).toBe(401);

        const saved = await app.request(
            `/api/admin/photos/${id}`,
            {
                method: 'PATCH',
                headers: { ...adminHeaders(), 'content-type': 'application/json' },
                body: JSON.stringify({ location: 'Tokyo', takenAt: '2020-06-02' }),
            },
            env,
        );
        expect(saved.status).toBe(200);
        const body = z
            .object({
                photo: z.object({ location: z.string(), takenAt: z.string() }),
            })
            .parse(await saved.json());
        expect(body.photo.location).toBe('Tokyo');
        expect(body.photo.takenAt).toBe('2020-06-02');

        const metadata = await app.request(`/api/photos/${id}/metadata`, {}, env);
        const detail = photoDetailSchema.parse(await metadata.json());
        expect(detail.thumbnail.url).toContain('format=auto');
    });

    it('stores film as optional trimmed text on upload and patch', async () => {
        const { env } = bindEnv();
        const withFilm = await upload(env, {
            location: 'Kyoto',
            takenAt: '2020-01-01T00:00:00.000Z',
            colors: '[]',
            film: '  Portra 400  ',
        });
        const withoutFilm = await upload(env, {
            location: 'Paris',
            takenAt: '2021-01-01T00:00:00.000Z',
            colors: '[]',
        });

        const detail = async (id: string) =>
            photoDetailSchema.parse(
                await (await app.request(`/api/photos/${id}/metadata`, {}, env)).json(),
            ).film;
        const patchFilm = (id: string, film: string) =>
            app.request(
                `/api/admin/photos/${id}`,
                {
                    method: 'PATCH',
                    headers: { ...adminHeaders(), 'content-type': 'application/json' },
                    body: JSON.stringify({ film }),
                },
                env,
            );

        expect(await detail(withFilm)).toBe('Portra 400');
        expect(await detail(withoutFilm)).toBe('');

        expect((await patchFilm(withoutFilm, ' Ilford HP5 ')).status).toBe(200);
        expect(await detail(withoutFilm)).toBe('Ilford HP5');

        expect((await patchFilm(withFilm, '   ')).status).toBe(200);
        expect(await detail(withFilm)).toBe('');
    });

    it('deletes the row and the stored object', async () => {
        const { env, bucket } = bindEnv();
        const id = await upload(env, {
            location: 'Rome',
            takenAt: '2019-01-01T00:00:00.000Z',
            colors: '[]',
        });
        expect(bucket.objects.size).toBe(1);
        const removed = await app.request(
            `/api/admin/photos/${id}`,
            {
                method: 'DELETE',
                headers: adminHeaders(),
            },
            env,
        );
        expect(removed.status).toBe(200);
        expect(bucket.objects.size).toBe(0);
        const missing = await app.request(`/api/photos/${id}/metadata`, {}, env);
        expect(missing.status).toBe(404);
    });

    it('serves the timeline, the geo index, and the stored bytes', async () => {
        const { env } = bindEnv();
        const id = await upload(env, {
            location: 'Rome',
            takenAt: '2019-03-04T00:00:00.000Z',
            colors: '[]',
        });
        const saved = await app.request(
            `/api/admin/photos/${id}`,
            {
                method: 'PATCH',
                headers: { ...adminHeaders(), 'content-type': 'application/json' },
                body: JSON.stringify({ latitude: 41.9, longitude: 12.5 }),
            },
            env,
        );
        expect(saved.status).toBe(200);

        const timeline = z
            .object({
                groups: z.array(
                    z.object({ year: z.number(), month: z.number(), count: z.number() }),
                ),
            })
            .parse(await (await app.request('/api/photos/timeline', {}, env)).json());
        expect(timeline.groups).toEqual([{ year: 2019, month: 3, count: 1 }]);

        const geo = z
            .object({
                locations: z.array(
                    z.object({ id: z.string(), latitude: z.number(), longitude: z.number() }),
                ),
            })
            .parse(await (await app.request('/api/photos/geo', {}, env)).json());
        expect(geo.locations).toEqual([{ id, latitude: 41.9, longitude: 12.5 }]);

        const image = await app.request(`/api/photos/${id}/image`, {}, env);
        expect(image.status).toBe(200);
        expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

        const denied = await app.request('/api/photos/geo', { method: 'POST' }, env);
        expect(denied.status).toBe(405);
    });

    it('rejects an unknown color with 400', async () => {
        const { env } = bindEnv();
        const response = await app.request('/api/photos?color=navy', {}, env);
        expect(response.status).toBe(400);
        expect(
            z.object({ error: z.literal('Unknown color.') }).parse(await response.json()),
        ).toEqual({ error: 'Unknown color.' });
    });

    it('returns stored bytes when the image cache cannot be scheduled', async () => {
        const puts: string[] = [];
        vi.stubGlobal('caches', {
            default: {
                async match() {
                    return undefined;
                },
                async put(request: Request) {
                    puts.push(request.url);
                },
            },
        });
        try {
            const { env } = bindEnv();
            const id = await upload(env, {
                location: 'Lisbon',
                takenAt: '2018-01-02T00:00:00.000Z',
                colors: '[]',
            });
            const image = await app.request(`/api/photos/${id}/image`, {}, env);
            expect(image.status).toBe(200);
            expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
            expect(puts).toEqual([]);
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it('stores plain calendar dates on upload and rejects invalid dates', async () => {
        const { env } = bindEnv();
        const plainId = await upload(env, {
            location: 'Kyoto',
            takenAt: '2025-08-29',
            colors: '[]',
        });
        const isoId = await upload(env, {
            location: 'Nara',
            takenAt: '2025-08-29T00:00:00.000Z',
            colors: '[]',
        });

        const plainDetail = photoDetailSchema.parse(
            await (await app.request(`/api/photos/${plainId}/metadata`, {}, env)).json(),
        );
        const isoDetail = photoDetailSchema.parse(
            await (await app.request(`/api/photos/${isoId}/metadata`, {}, env)).json(),
        );
        expect(plainDetail.takenAt).toBe('2025-08-29');
        expect(isoDetail.takenAt).toBe('2025-08-29');

        const badForm = new FormData();
        badForm.set(
            'photo',
            new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' }),
        );
        badForm.set('location', 'Kyoto');
        badForm.set('takenAt', '2025-02-30');
        const rejected = await app.request(
            '/api/admin/photos',
            {
                method: 'POST',
                headers: adminHeaders(),
                body: badForm,
            },
            env,
        );
        expect(rejected.status).toBe(400);
    });

    it('reorders same-day photos in one batched D1 write and preserves cursor pagination', async () => {
        const { env, sqlite, stats } = bindEnv();
        const morning = await upload(env, {
            location: 'Kyoto Morning',
            takenAt: '2025-08-29',
            colors: '[]',
        });
        const noon = await upload(env, {
            location: 'Kyoto Noon',
            takenAt: '2025-08-29',
            colors: '[]',
        });
        const sunset = await upload(env, {
            location: 'Kyoto Sunset',
            takenAt: '2025-08-29',
            colors: '[]',
        });

        // Attach coordinates so we can verify /api/photos/geo ascending order too.
        for (const [id, lat] of [
            [morning, 35.0],
            [noon, 35.1],
            [sunset, 35.2],
        ] as const) {
            await app.request(
                `/api/admin/photos/${id}`,
                {
                    method: 'PATCH',
                    headers: { ...adminHeaders(), 'content-type': 'application/json' },
                    body: JSON.stringify({ latitude: lat, longitude: 135.7 }),
                },
                env,
            );
        }

        // Default order is newest upload first (sortOrder 2, 1, 0).
        const initial = listSchema.parse(
            await (await app.request('/api/photos?limit=10', {}, env)).json(),
        );
        expect(initial.photos.map((photo) => photo.id)).toEqual([sunset, noon, morning]);

        // Reorder in one batched request: morning -> sunset -> noon.
        const beforeBatch = stats.batchCalls;
        const beforeRuns = stats.runCalls;
        const reorder = await app.request(
            '/api/admin/photos/order',
            {
                method: 'PATCH',
                headers: { ...adminHeaders(), 'content-type': 'application/json' },
                body: JSON.stringify({
                    items: [
                        { id: morning, sortOrder: 2 },
                        { id: sunset, sortOrder: 1 },
                        { id: noon, sortOrder: 0 },
                    ],
                }),
            },
            env,
        );
        expect(reorder.status).toBe(200);
        expect(await reorder.json()).toEqual({
            success: true,
            updated: 3,
            message: 'Photo order saved.',
        });
        expect(stats.batchCalls - beforeBatch).toBe(1);
        expect(stats.runCalls - beforeRuns).toBe(0);

        // Step through the public feed 1 item per page to verify cursor pagination respects sortOrder.
        const pagedIds: string[] = [];
        let cursor: string | null = null;
        for (let step = 0; step < 5; step += 1) {
            const url = cursor
                ? `/api/photos?limit=1&cursor=${encodeURIComponent(cursor)}`
                : '/api/photos?limit=1';
            const page = listSchema.parse(await (await app.request(url, {}, env)).json());
            pagedIds.push(...page.photos.map((photo) => photo.id));
            cursor = page.nextCursor;
            if (!page.hasMore) {
                break;
            }
        }
        expect(pagedIds).toEqual([morning, sunset, noon]);

        // Geo route walks oldest-first (ascending sortOrder on the same date).
        const geo = z
            .object({ locations: z.array(z.object({ id: z.string() })) })
            .parse(await (await app.request('/api/photos/geo', {}, env)).json());
        expect(geo.locations.map((loc) => loc.id)).toEqual([noon, sunset, morning]);

        // A subsequent upload on the same date gets max(sort_order) + 1 so it lands at the top.
        const night = await upload(env, {
            location: 'Kyoto Night',
            takenAt: '2025-08-29',
            colors: '[]',
        });
        const afterUpload = listSchema.parse(
            await (await app.request('/api/photos?limit=10', {}, env)).json(),
        );
        expect(afterUpload.photos.map((photo) => photo.id)).toEqual([night, morning, sunset, noon]);

        // Verify the covering index avoids temp B-tree sorting on the feed query.
        const plan = sqlite
            .prepare(
                'EXPLAIN QUERY PLAN SELECT id, taken_at, sort_order, uploaded_at, width, height FROM photos ORDER BY taken_at DESC, sort_order DESC, uploaded_at DESC, id DESC LIMIT 25',
            )
            .all()
            .map((row) => String(row.detail ?? ''))
            .join(' ');
        expect(plan).toContain('idx_photos_chronology_order');
        expect(plan).not.toContain('TEMP B-TREE');

        // Anonymous and invalid order requests are rejected.
        expect(
            (
                await app.request(
                    '/api/admin/photos/order',
                    {
                        method: 'PATCH',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ items: [{ id: morning, sortOrder: 0 }] }),
                    },
                    env,
                )
            ).status,
        ).toBe(401);
        expect(
            (
                await app.request(
                    '/api/admin/photos/order',
                    {
                        method: 'PATCH',
                        headers: { ...adminHeaders(), 'content-type': 'application/json' },
                        body: JSON.stringify({
                            items: [
                                { id: morning, sortOrder: 1 },
                                { id: morning, sortOrder: 0 },
                            ],
                        }),
                    },
                    env,
                )
            ).status,
        ).toBe(400);
    });
});

async function upload(
    env: Bindings,
    fields: {
        location: string;
        takenAt: string;
        colors: string;
        camera?: string;
        film?: string;
        country?: string;
    },
): Promise<string> {
    const form = new FormData();
    form.set('photo', new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' }));
    form.set('location', fields.location);
    form.set('takenAt', fields.takenAt);
    form.set('colors', fields.colors);
    if (fields.camera !== undefined) {
        form.set('camera', fields.camera);
    }
    if (fields.film !== undefined) {
        form.set('film', fields.film);
    }
    if (fields.country) {
        form.set('country', fields.country);
    }
    const response = await app.request(
        '/api/admin/photos',
        {
            method: 'POST',
            headers: adminHeaders(),
            body: form,
        },
        env,
    );
    expect(response.status).toBe(201);
    const body = z.object({ photoId: z.string() }).parse(await response.json());
    return body.photoId;
}
