import { expect, type Page, type Route, test } from '@playwright/test';

function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

interface FixturePhoto {
    id: string;
    takenAt: string;
    uploadedAt: string;
    width: number;
    height: number;
    country: string;
    state: string;
    location: string;
    description: string;
    latitude: number;
    longitude: number;
    camera: string;
    film: string;
    color: string;
}

function buildFixturePhotos(count: number, country = 'Japan', prefix = 'p'): FixturePhoto[] {
    return Array.from({ length: count }, (_, index) => {
        const day = String((index % 27) + 1).padStart(2, '0');
        const month = String((Math.floor(index / 27) % 12) + 1).padStart(2, '0');
        return {
            id: `${prefix}-${String(index).padStart(2, '0')}`,
            takenAt: `2025-${month}-${day}`,
            uploadedAt: `2025-${month}-${day}T18:00:00.000Z`,
            width: 800,
            height: 1200,
            country,
            state: country === 'Japan' ? 'Kyoto' : 'Provence',
            location: `${country} Spot ${index + 1}`,
            description: `${country} photo ${index + 1}`,
            latitude: country === 'Japan' ? 35.01 : 43.67,
            longitude: country === 'Japan' ? 135.76 : 4.63,
            camera: 'Rolleicord',
            film: 'Portra 400',
            color: index % 2 === 0 ? '#2f5d8c' : '#c45c26',
        };
    });
}

function svgForPhoto(photo: FixturePhoto): string {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${photo.width}" height="${photo.height}" viewBox="0 0 ${photo.width} ${photo.height}">
        <rect width="100%" height="100%" fill="${photo.color}"/>
        <text x="50%" y="50%" fill="#ffffff" font-size="64" text-anchor="middle">${photo.id}</text>
    </svg>`;
}

async function mountPaginatedApi(
    page: Page,
    photos: FixturePhoto[],
    options: {
        pageSize: number;
        onPageRequest?: (info: {
            pageIndex: number;
            cursor: string | null;
            country: string | null;
        }) => Promise<void> | void;
    },
) {
    const byId = new Map(photos.map((photo) => [photo.id, photo]));
    const pageRequests: Array<{ cursor: string | null; country: string | null }> = [];

    await page.route(/tiles\.versatiles\.org|gibs\.earthdata\.nasa\.gov/, (route) => route.abort());

    await page.route('**/cdn-cgi/image/**', async (route: Route) => {
        const match = route
            .request()
            .url()
            .match(/\/api\/photos\/([^/]+)\/image/);
        const photo = match ? byId.get(decodeURIComponent(match[1] ?? '')) : null;
        if (!photo) {
            await route.fulfill({ status: 404, body: 'not found' });
            return;
        }
        await route.fulfill({
            status: 200,
            contentType: 'image/svg+xml; charset=utf-8',
            body: svgForPhoto(photo),
        });
    });

    await page.route('**/api/photos**', async (route: Route) => {
        const url = new URL(route.request().url());
        const path = url.pathname.replace(/\/+$/, '');

        const imgMatch = path.match(/^\/api\/photos\/([^/]+)\/image$/);
        if (imgMatch) {
            const photo = byId.get(decodeURIComponent(imgMatch[1] ?? ''));
            if (!photo) {
                await route.fulfill({ status: 404, body: 'not found' });
                return;
            }
            await route.fulfill({
                status: 200,
                contentType: 'image/svg+xml; charset=utf-8',
                body: svgForPhoto(photo),
            });
            return;
        }

        const metaMatch = path.match(/^\/api\/photos\/([^/]+)\/metadata$/);
        if (metaMatch) {
            const photo = byId.get(decodeURIComponent(metaMatch[1] ?? ''));
            if (!photo) {
                await route.fulfill({ status: 404, json: { error: 'Not found' } });
                return;
            }
            await route.fulfill({
                status: 200,
                json: {
                    ...photo,
                    image: {
                        url: `/api/photos/${photo.id}/image`,
                        width: photo.width,
                        height: photo.height,
                    },
                    thumbnail: {
                        url: `/api/photos/${photo.id}/image`,
                        width: photo.width,
                        height: photo.height,
                    },
                },
            });
            return;
        }

        if (path === '/api/photos/geo') {
            await route.fulfill({
                status: 200,
                json: {
                    locations: photos.map((p) => ({
                        id: p.id,
                        latitude: p.latitude,
                        longitude: p.longitude,
                        country: p.country,
                        state: p.state,
                        location: p.location,
                        takenAt: p.takenAt,
                    })),
                },
            });
            return;
        }

        if (path === '/api/photos/timeline') {
            await route.fulfill({ status: 200, json: { groups: [] } });
            return;
        }

        if (path === '/api/photos/cameras') {
            await route.fulfill({
                status: 200,
                json: {
                    cameras: [{ value: 'Rolleicord', label: 'Rolleicord', count: photos.length }],
                },
            });
            return;
        }

        if (path === '/api/photos/colors') {
            await route.fulfill({ status: 200, json: { colors: [] } });
            return;
        }

        if (path === '/api/photos') {
            const cursor = url.searchParams.get('cursor');
            const country = url.searchParams.get('country');
            const scoped = country ? photos.filter((p) => p.country === country) : photos;
            const start = cursor ? Number(cursor) : 0;
            const pageIndex = Math.floor(start / options.pageSize);
            pageRequests.push({ cursor, country });
            if (options.onPageRequest) {
                await options.onPageRequest({ pageIndex, cursor, country });
            }
            const slice = scoped.slice(start, start + options.pageSize);
            const nextStart = start + options.pageSize;
            const hasMore = nextStart < scoped.length;
            await route.fulfill({
                status: 200,
                json: {
                    photos: slice.map((p) => ({
                        id: p.id,
                        takenAt: p.takenAt,
                        uploadedAt: p.uploadedAt,
                        width: p.width,
                        height: p.height,
                    })),
                    hasMore,
                    nextCursor: hasMore ? String(nextStart) : null,
                },
            });
            return;
        }

        await route.continue();
    });

    return { pageRequests };
}

async function swipeModal(page: Page, direction: 'next' | 'previous') {
    const sign = direction === 'next' ? -1 : 1;
    await page.evaluate(
        `(async (sign) => {
            const photo = document.getElementById('modal-image');
            const rect = photo.getBoundingClientRect();
            const x = rect.left + rect.width / 2;
            const y = rect.top + rect.height / 2;
            const fire = (type, px, py) => {
                const touch = new Touch({
                    identifier: 1,
                    target: photo,
                    clientX: px,
                    clientY: py,
                    pageX: px,
                    pageY: py
                });
                const ended = type === 'touchend' || type === 'touchcancel';
                photo.dispatchEvent(new TouchEvent(type, {
                    bubbles: true,
                    cancelable: true,
                    touches: ended ? [] : [touch],
                    targetTouches: ended ? [] : [touch],
                    changedTouches: [touch]
                }));
            };
            fire('touchstart', x, y);
            fire('touchmove', x + sign * 12, y);
            await new Promise((r) => setTimeout(r, 12));
            fire('touchmove', x + sign * 160, y);
            await new Promise((r) => setTimeout(r, 12));
            fire('touchend', x + sign * 160, y);
        })(${sign})`,
    );
}

test('swiping inside the mobile viewer seamlessly paginates past the initial batch until the true end', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    const photos = buildFixturePhotos(30, 'Japan', 'p');
    const { pageRequests } = await mountPaginatedApi(page, photos, { pageSize: 10 });

    await page.goto('/');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    // Only batch 1 (10 photos) should be loaded initially.
    expect(await page.evaluate('window.imageService.images.length')).toBe(10);
    expect(await page.evaluate('window.imageService.hasMore')).toBe(true);
    expect(pageRequests).toHaveLength(1);

    // Open photo 0 and swipe continuously through all 30 photos across 3 batches.
    await page.locator('.gallery-item').first().tap();
    await expect(page.locator('#modal.active')).toBeVisible();

    const visited: string[] = [];
    const firstId = (await page.evaluate('window.modal.currentImageId')) as string;
    visited.push(firstId);

    for (let step = 1; step < photos.length; step += 1) {
        const expectedId = photos[step]?.id;
        await swipeModal(page, 'next');
        await expect
            .poll(() => page.evaluate('window.modal.currentImageId'), {
                message: `expected swipe ${step} to reach ${expectedId}`,
            })
            .toBe(expectedId);
        visited.push(expectedId as string);

        // Proactive lookahead should have triggered batch 2 before reaching the end of batch 1.
        if (step === 6) {
            await expect.poll(() => pageRequests.length).toBeGreaterThanOrEqual(2);
        }
    }

    expect(visited).toEqual(photos.map((p) => p.id));
    expect(await page.evaluate('window.imageService.images.length')).toBe(30);
    expect(await page.evaluate('window.imageService.hasMore')).toBe(false);
    expect(pageRequests).toHaveLength(3);

    // Swiping past the true end never triggers extra empty page fetches.
    await swipeModal(page, 'next');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe('p-00');
    await page.waitForTimeout(80);
    expect(pageRequests).toHaveLength(3);

    // Closing the viewer leaves the gallery updated with the newly paginated collection.
    await page.evaluate('window.modal.close()');
    await expect(page.locator('#modal.active')).toHaveCount(0);
    expect(await page.evaluate('window.gallery.imageService.images.length')).toBe(30);

    await context.close();
});

test('swiping at the batch boundary while the next page is in flight advances as soon as it resolves and respects direction reversals', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        reducedMotion: 'no-preference',
    });
    const page = await context.newPage();
    const photos = buildFixturePhotos(30, 'Japan', 'w');

    const page2Started = createDeferred();
    const page2Release = createDeferred();
    const page3Started = createDeferred();
    const page3Release = createDeferred();

    await mountPaginatedApi(page, photos, {
        pageSize: 10,
        onPageRequest: async ({ pageIndex }) => {
            if (pageIndex === 1) {
                page2Started.resolve();
                await page2Release.promise;
            } else if (pageIndex === 2) {
                page3Started.resolve();
                await page3Release.promise;
            }
        },
    });

    await page.goto('/');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    expect(await page.evaluate('window.imageService.images.length')).toBe(10);

    // Open the last loaded photo of batch 1 directly so page 2 is in flight and unresolved.
    await page.evaluate(`window.modal.open('w-09')`);
    await expect(page.locator('#modal.active')).toBeVisible();
    await page2Started.promise;
    expect(await page.evaluate('window.imageService.images.length')).toBe(10);

    // Swipe left right at the boundary while page 2 is still in flight.
    await swipeModal(page, 'next');
    await page.waitForTimeout(80);
    expect(await page.evaluate('window.modal.currentImageId')).toBe('w-09');

    // Once page 2 resolves, the viewer immediately transitions to w-10 without another swipe.
    page2Release.resolve();
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe('w-10');
    await expect.poll(() => page.evaluate('window.modal.transit')).toBeNull();

    // Continue swiping seamlessly into batch 2.
    await swipeModal(page, 'next');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe('w-11');

    // Jump to the end of batch 2 (w-19) while page 3 is gated in flight.
    await page.evaluate(`window.modal.navigateToImage('w-19')`);
    await page3Started.promise;
    await swipeModal(page, 'next');
    await page.waitForTimeout(60);

    // Before page 3 resolves, user changes their mind and swipes RIGHT back to w-18.
    await swipeModal(page, 'previous');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe('w-18');

    // When page 3 finally resolves, the viewer must stay on w-18 without jumping forward.
    page3Release.resolve();
    await expect.poll(() => page.evaluate('window.imageService.images.length')).toBe(30);
    await page.waitForTimeout(100);
    expect(await page.evaluate('window.modal.currentImageId')).toBe('w-18');

    await context.close();
});

test('desktop keyboard navigation paginates smoothly under an active filter without leaking unfiltered photos', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const japan = buildFixturePhotos(48, 'Japan', 'jp');
    const france = buildFixturePhotos(24, 'France', 'fr');
    const { pageRequests } = await mountPaginatedApi(page, [...japan, ...france], {
        pageSize: 24,
    });

    await page.goto('/');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    // Apply a country filter; Gallery loads page 1 of Japan (24 photos, > 1 viewport) with hasMore: true.
    pageRequests.length = 0;
    await page.evaluate(`window.imageService.setCountryFilter('Japan')`);
    await page.evaluate(`window.gallery.loadImages()`);
    await expect.poll(() => page.evaluate('window.imageService.images.length')).toBe(24);
    expect(await page.evaluate('window.imageService.hasMore')).toBe(true);

    // Open the first filtered photo and step through every filtered photo using ArrowRight.
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();

    const visited: string[] = [(await page.evaluate('window.modal.currentImageId')) as string];
    for (let step = 1; step < japan.length; step += 1) {
        const expectedId = japan[step]?.id;
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe(expectedId);
        visited.push(expectedId as string);
    }

    expect(visited).toEqual(japan.map((p) => p.id));
    expect(visited.every((id) => id.startsWith('jp-'))).toBe(true);
    expect(await page.evaluate('window.imageService.hasMore')).toBe(false);
    expect(pageRequests.every((req) => req.country === 'Japan')).toBe(true);

    const requestCountAtEnd = pageRequests.length;
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe('jp-00');
    await page.waitForTimeout(80);
    expect(pageRequests).toHaveLength(requestCountAtEnd);
});

test('a single-photo collection stops cleanly at the end with no extra fetches or stray frames', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });
    const page = await context.newPage();
    const single = buildFixturePhotos(1, 'Japan', 'solo');
    const { pageRequests } = await mountPaginatedApi(page, single, { pageSize: 10 });

    await page.goto('/');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    expect(pageRequests).toHaveLength(1);

    await page.locator('.gallery-item').first().tap();
    await expect(page.locator('#modal.active')).toBeVisible();

    await swipeModal(page, 'next');
    await expect.poll(() => page.evaluate('window.modal.transit')).toBeNull();
    expect(await page.evaluate('window.modal.currentImageId')).toBe('solo-00');
    expect(await page.locator('.frame').count()).toBe(0);

    await swipeModal(page, 'previous');
    await expect.poll(() => page.evaluate('window.modal.transit')).toBeNull();
    expect(await page.evaluate('window.modal.currentImageId')).toBe('solo-00');
    expect(pageRequests).toHaveLength(1);

    await context.close();
});
