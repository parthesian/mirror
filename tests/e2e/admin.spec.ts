import { expect, type Page, test } from '@playwright/test';

const TINY_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
    'base64',
);

const COLOR_SVG = (bg: string, accent: string, label: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="112" viewBox="0 0 160 112">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="${accent}"/>` +
    `</linearGradient></defs>` +
    `<rect width="160" height="112" fill="url(#g)"/>` +
    `<text x="12" y="98" fill="#ffffffcc" font-family="sans-serif" font-size="14">${label}</text>` +
    `</svg>`;

interface MockPhotoRow {
    id: string;
    storageKey: string;
    location: string;
    description: string;
    takenAt: string;
    uploadedAt: string;
    sortOrder: number;
    width: number;
    height: number;
    latitude: number | null;
    longitude: number | null;
    country: string;
    state: string;
    camera: string;
    film: string;
    colors: string[];
    imageUrl: string;
    thumbnailUrl: string;
}

function makeAdminFixtures(): MockPhotoRow[] {
    return [
        {
            id: 'kyoto-3',
            storageKey: 'photos/kyoto-3.jpg',
            location: 'Fushimi Inari',
            description: 'Evening torii gates in Kyoto',
            takenAt: '2025-08-29',
            uploadedAt: '2025-08-30T03:00:00.000Z',
            sortOrder: 2,
            width: 1600,
            height: 1120,
            latitude: 34.9671,
            longitude: 135.7727,
            country: 'Japan',
            state: 'Kyoto',
            camera: 'Leica M6',
            film: 'Portra 400',
            colors: ['red', 'orange'],
            imageUrl: '/api/photos/kyoto-3/image',
            thumbnailUrl: '/api/photos/kyoto-3/image',
        },
        {
            id: 'kyoto-2',
            storageKey: 'photos/kyoto-2.jpg',
            location: 'Arashiyama Bamboo Grove',
            description: 'Afternoon shadows through bamboo',
            takenAt: '2025-08-29',
            uploadedAt: '2025-08-30T02:00:00.000Z',
            sortOrder: 1,
            width: 1600,
            height: 1120,
            latitude: 35.0169,
            longitude: 135.6713,
            country: 'Japan',
            state: 'Kyoto',
            camera: 'Leica M6',
            film: 'Portra 400',
            colors: ['green'],
            imageUrl: '/api/photos/kyoto-2/image',
            thumbnailUrl: '/api/photos/kyoto-2/image',
        },
        {
            id: 'kyoto-1',
            storageKey: 'photos/kyoto-1.jpg',
            location: 'Kamo River',
            description: 'Early morning bridge reflection',
            takenAt: '2025-08-29',
            uploadedAt: '2025-08-30T01:00:00.000Z',
            sortOrder: 0,
            width: 1600,
            height: 1120,
            latitude: 35.0116,
            longitude: 135.7681,
            country: 'Japan',
            state: 'Kyoto',
            camera: 'Leica M6',
            film: 'Portra 400',
            colors: ['blue'],
            imageUrl: '/api/photos/kyoto-1/image',
            thumbnailUrl: '/api/photos/kyoto-1/image',
        },
        {
            id: 'nara-1',
            storageKey: 'photos/nara-1.jpg',
            location: 'Nara Park',
            description: 'Legacy midnight UTC row',
            takenAt: '2025-08-20T00:00:00.000Z',
            uploadedAt: '2025-08-21T01:00:00.000Z',
            sortOrder: 0,
            width: 1600,
            height: 1120,
            latitude: 34.6851,
            longitude: 135.843,
            country: 'Japan',
            state: 'Nara',
            camera: 'Rolleicord',
            film: 'Gold 200',
            colors: ['green', 'brown'],
            imageUrl: '/api/photos/nara-1/image',
            thumbnailUrl: '/api/photos/nara-1/image',
        },
    ];
}

async function mockAdminShell(page: Page) {
    await page.route('**/api/admin/session', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ authenticated: true, email: 'owner@example.com' }),
        }),
    );
    await page.route('**/api/admin/backfill-colors', (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ total: 4, missing: 0, complete: true }),
        }),
    );
    await page.route(/\/api\/photos\/[^/]+\/image/, (route) =>
        route.fulfill({
            status: 200,
            contentType: 'image/svg+xml',
            body: COLOR_SVG('#31475e', '#c05a3a', 'photo'),
        }),
    );
}

test('calendar date stays identical across upload, admin table, and public site in America/Los_Angeles and Asia/Kolkata', async ({
    browser,
}) => {
    for (const timezoneId of ['America/Los_Angeles', 'Asia/Kolkata']) {
        const context = await browser.newContext({
            viewport: { width: 1280, height: 900 },
            timezoneId,
        });
        const page = await context.newPage();
        const fixtures = makeAdminFixtures();
        let uploadedTakenAt: string | null = null;

        await mockAdminShell(page);

        await page.route(/\/api\/admin\/photos(\?.*)?$/, async (route) => {
            const req = route.request();
            if (req.method() === 'GET') {
                await route.fulfill({
                    status: 200,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        photos: fixtures,
                        count: fixtures.length,
                        hasMore: false,
                        nextCursor: null,
                    }),
                });
                return;
            }
            if (req.method() === 'POST') {
                const postBody = req.postData() ?? '';
                const match = postBody.match(/name="takenAt"\r?\n\r?\n([^\r\n]+)/);
                uploadedTakenAt = match?.[1] ?? null;
                await route.fulfill({
                    status: 201,
                    contentType: 'application/json',
                    body: JSON.stringify({
                        photo: {
                            ...fixtures[0],
                            id: 'uploaded-1',
                            location: 'Tokyo',
                            takenAt: uploadedTakenAt ?? '2025-08-29',
                        },
                    }),
                });
                return;
            }
            await route.continue();
        });

        await page.goto('/admin/');
        await expect(page.locator('#metadata-table-body tr[data-photo-id]')).toHaveCount(4);

        const kyotoDate = await page
            .locator('tr[data-photo-id="kyoto-3"] input[data-field="takenAt"]')
            .inputValue();
        const legacyMidnightDate = await page
            .locator('tr[data-photo-id="nara-1"] input[data-field="takenAt"]')
            .inputValue();
        expect(kyotoDate, `admin table date in ${timezoneId}`).toBe('2025-08-29');
        expect(legacyMidnightDate, `legacy midnight UTC date in ${timezoneId}`).toBe('2025-08-20');

        await page.locator('[data-admin-tab="upload"]').click();
        await page.locator('#photo-location').fill('Tokyo');
        await page.locator('#photo-timestamp').fill('2025-08-29');
        await page.locator('#photo-timestamp').focus();
        await expect(page.locator('.custom-calendar.active')).toBeVisible();
        await expect(page.locator('.custom-calendar.active .calendar-day.selected')).toHaveText(
            '29',
        );
        await page
            .locator('.custom-calendar.active .calendar-day:not(.disabled)', {
                hasText: /^\s*15\s*$/,
            })
            .click();
        await expect(page.locator('#photo-timestamp')).toHaveValue('2025-08-15');

        await page.locator('#photo-file').setInputFiles({
            name: 'tokyo.png',
            mimeType: 'image/png',
            buffer: TINY_PNG,
        });
        await page.locator('#submit-upload').click();
        await expect(page.locator('#upload-success')).toBeVisible();
        expect(uploadedTakenAt, `uploaded takenAt in ${timezoneId}`).toBe('2025-08-15');

        await page.route('**/api/photos/colors', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ colors: [] }),
            }),
        );
        await page.route('**/api/photos/cameras', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ cameras: [] }),
            }),
        );
        await page.route('**/api/photos/timeline', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ photos: [] }),
            }),
        );
        await page.route('**/api/photos/geo', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ photos: [] }),
            }),
        );
        await page.route(/\/api\/photos(\?.*)?$/, (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    photos: [
                        {
                            id: 'uploaded-1',
                            storageKey: 'photos/uploaded-1.jpg',
                            takenAt: '2025-08-15',
                            sortOrder: 0,
                            width: 1600,
                            height: 1120,
                            colors: ['blue'],
                            imageUrl: '/api/photos/uploaded-1/image',
                            thumbnailUrl: '/api/photos/uploaded-1/image',
                        },
                    ],
                    count: 1,
                    hasMore: false,
                    nextCursor: null,
                }),
            }),
        );
        await page.route('**/api/photos/uploaded-1/metadata', (route) =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    photo: {
                        ...fixtures[0],
                        id: 'uploaded-1',
                        location: 'Tokyo',
                        takenAt: '2025-08-15',
                    },
                }),
            }),
        );

        await page.goto('/');
        await expect(page.locator('.gallery-item').first()).toBeVisible();
        await page.locator('.gallery-item').first().click();
        await expect(page.locator('#modal.active')).toBeVisible();
        await expect(page.locator('#modal .modal-details')).not.toHaveClass(/is-pending/);
        await expect(page.locator('#modal-timestamp')).toHaveText('August 15, 2025');

        await context.close();
    }
});

test('admin reorder supports drag, nudge, sort by date, reset, and single batched save', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const fixtures = makeAdminFixtures();
    const batchPayloads: Array<{
        items: Array<{ id: string; sortOrder: number; takenAt?: string }>;
    }> = [];

    await mockAdminShell(page);

    await page.route('**/api/admin/photos/order', async (route) => {
        const body = route.request().postDataJSON() as {
            items: Array<{ id: string; sortOrder: number; takenAt?: string }>;
        };
        batchPayloads.push(body);
        const byId = new Map(body.items.map((item) => [item.id, item]));
        for (const photo of fixtures) {
            const update = byId.get(photo.id);
            if (update) {
                photo.sortOrder = update.sortOrder;
                if (update.takenAt) photo.takenAt = update.takenAt;
            }
        }
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ updated: body.items.length, items: body.items }),
        });
    });

    await page.route(/\/api\/admin\/photos(\?.*)?$/, (route) =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                photos: fixtures,
                count: fixtures.length,
                hasMore: false,
                nextCursor: null,
            }),
        }),
    );

    await page.goto('/admin/');
    await expect(page.locator('#metadata-table-body tr[data-photo-id]')).toHaveCount(4);

    const rowIds = () =>
        page
            .locator('#metadata-table-body tr[data-photo-id]')
            .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-photo-id')));

    expect(await rowIds()).toEqual(['kyoto-3', 'kyoto-2', 'kyoto-1', 'nara-1']);
    await expect(page.locator('tr[data-photo-id="kyoto-3"] .admin-order-badge')).toHaveText('1/3');
    await expect(page.locator('tr[data-photo-id="nara-1"] .admin-drag-handle')).toBeDisabled();
    await expect(page.locator('#save-order-button')).toBeHidden();

    // Pointer-drag kyoto-1 up above kyoto-3 within the same-day group.
    const handleBox = await page
        .locator('tr[data-photo-id="kyoto-1"] .admin-drag-handle')
        .boundingBox();
    const topRowBox = await page.locator('tr[data-photo-id="kyoto-3"]').boundingBox();
    if (!handleBox || !topRowBox) throw new Error('missing drag geometry');

    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(
        handleBox.x + handleBox.width / 2,
        topRowBox.y + topRowBox.height * 0.25,
        { steps: 10 },
    );
    await page.mouse.up();

    expect(await rowIds()).toEqual(['kyoto-1', 'kyoto-3', 'kyoto-2', 'nara-1']);
    await expect(page.locator('#save-order-button')).toBeVisible();
    await expect(page.locator('#order-pending-status')).toContainText('3 photos to update');

    // Reset restores saved order without hitting the network.
    await page.locator('#reset-order-button').click();
    expect(await rowIds()).toEqual(['kyoto-3', 'kyoto-2', 'kyoto-1', 'nara-1']);
    await expect(page.locator('#save-order-button')).toBeHidden();
    expect(batchPayloads).toHaveLength(0);

    // Nudge kyoto-2 up above kyoto-3, then move nara-1 to a newer date and click "sort by date".
    await page.locator('tr[data-photo-id="kyoto-2"] [data-reorder-dir="-1"]').click();
    expect(await rowIds()).toEqual(['kyoto-2', 'kyoto-3', 'kyoto-1', 'nara-1']);

    await page.locator('tr[data-photo-id="nara-1"] input[data-field="takenAt"]').fill('2025-09-01');
    await page.locator('#sort-by-date-button').click();
    expect(await rowIds()).toEqual(['nara-1', 'kyoto-2', 'kyoto-3', 'kyoto-1']);

    // Persist everything in a single batched PATCH request.
    await page.locator('#save-order-button').click();
    await expect(page.locator('#metadata-save-status')).toContainText(
        'Photo order saved (3 photos updated).',
    );
    await expect(page.locator('#save-order-button')).toBeHidden();

    expect(batchPayloads).toHaveLength(1);
    expect(batchPayloads[0]?.items).toEqual([
        { id: 'nara-1', sortOrder: 0, takenAt: '2025-09-01' },
        { id: 'kyoto-2', sortOrder: 2 },
        { id: 'kyoto-3', sortOrder: 1 },
    ]);
});
