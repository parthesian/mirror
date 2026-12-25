import { expect, type Page, test } from '@playwright/test';

type Point = { x: number; y: number };
type Rect = {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
};
interface PageMap {
    loaded(): boolean;
    getZoom(): number;
    getCenter(): { lng: number; lat: number };
    getBearing(): number;
    getPitch(): number;
    jumpTo(options: { center?: [number, number]; zoom?: number }): void;
    getStyle(): { sources: Record<string, unknown> };
    getLayer(id: string): unknown;
    getContainer(): { getBoundingClientRect(): Rect };
    project(lngLat: [number, number]): Point;
    on(event: string, listener: () => void): void;
    off(event: string, listener: () => void): void;
    _frameRequest?: object | null;
}
interface PageGlobe {
    map: PageMap;
    active?: boolean;
    spinning: boolean;
    spin: { frame: number };
    turn: object | null;
    setSpin(enabled: boolean): void;
    focus(lng: number, lat: number): void;
    markerHits(x: number, y: number, radius: number): { keys: string[] }[];
    markers: { clusters: { level: number; groups: string[][] }; cachedLevels: number };
}
interface PageWindow {
    app: {
        globeExplorer: {
            open(focus?: { latitude: number; longitude: number } | null): Promise<void>;
            close(): Promise<void>;
            isOpen: boolean;
            stage: number;
            p: number;
            context: string;
            place: { lat: number; lng: number; label: string } | null;
            hasPlaceFilterData: boolean;
            globeMap: PageGlobe;
            locationGroupByKey: Map<string, { sample: { latitude: unknown; longitude: unknown } }>;
            sceneContainer: {
                clientWidth: number;
                clientHeight: number;
                getBoundingClientRect(): Rect;
            };
            _commitContext(): void;
            _paint(p: number): void;
            _pose(p: number): { cx: number; cy: number; r: number };
        };
        imageService: {
            images: {
                id: string;
                width: number;
                height: number;
                location?: string;
                state?: string;
                country?: string;
                latitude?: number;
                longitude?: number;
            }[];
            getImageById(id: string): {
                latitude: unknown;
                longitude: unknown;
                location?: string;
                state?: string;
            };
        };
    };
    modal: {
        currentImageId: string;
        transit: object | null;
        open(id: string): Promise<void>;
        onViewportChange(): void;
    };
    GlobeMap: {
        fitDistance(width: number, height: number): number;
        zoomForDistance(distance: number, height: number, lat: number): number;
    };
}
declare const window: PageWindow;
type ElementAnimate = (
    keyframes: unknown,
    options?: number | { delay?: number; duration?: number },
) => unknown;
declare const document: {
    getElementById(id: string): {
        classList: { contains(name: string): boolean };
        textContent: string | null;
        style: { getPropertyValue(name: string): string };
        animate?: ElementAnimate;
        getBoundingClientRect(): Rect;
    };
    querySelector(selector: string): {
        getBoundingClientRect(): Rect;
    } | null;
};
declare function requestAnimationFrame(callback: () => void): number;
declare function getComputedStyle(
    element: unknown,
    pseudoElement?: string | null,
): {
    opacity: string;
    visibility: string;
    fontFamily: string;
    textTransform: string;
    top: string;
    getPropertyValue(name: string): string;
};
declare const navigator: object;

const TILE_HOSTS = /tiles\.versatiles\.org|gibs\.earthdata\.nasa\.gov/;

function trackRequests(page: Page) {
    const urls: string[] = [];
    page.on('request', (request) => {
        urls.push(request.url());
    });
    return urls;
}

/** Tiles come from third parties; the suite never waits on them. */
async function blockTiles(page: Page) {
    await page.route(TILE_HOSTS, (route) => route.abort());
}

async function openExplorer(page: Page, focus?: { latitude: number; longitude: number }) {
    await page.evaluate((location) => window.app.globeExplorer.open(location), focus ?? null);
}

interface TouchTo {
    from: [number, number];
    to: [number, number];
}

/** One finger, moved in steps, through the browser's own touch input. */
async function swipe(page: Page, { from, to }: TouchTo) {
    const session = await page.context().newCDPSession(page);
    const at = (t: number) => [
        { x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, id: 1 },
    ];
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
    for (let step = 1; step <= 10; step += 1) {
        await session.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: at(step / 10),
        });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function expectStage(page: Page, stage: number) {
    await page.waitForFunction((wanted) => {
        const globe = window.app.globeExplorer;
        return globe.stage === wanted && globe.p === wanted && !globe.globeMap?.turn;
    }, stage);
}

async function placeCueOpacity(page: Page) {
    return page.evaluate(() =>
        Number(getComputedStyle(document.getElementById('modal-location'), '::after').opacity),
    );
}

test.beforeEach(async ({ page }) => {
    await blockTiles(page);
});

test('the gallery stays unloaded at rest and photo open pre-warms a hidden, paused globe', async ({
    page,
}) => {
    const urls = trackRequests(page);
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page
        .locator('#control-menu .cm-hub, #control-menu [aria-label="Open control menu"]')
        .first()
        .click();
    await page.waitForFunction(() => window.app.globeExplorer.hasPlaceFilterData);

    expect(
        await page.evaluate(
            () => getComputedStyle(document.getElementById('globe-stage')).visibility,
        ),
    ).toBe('hidden');
    expect(await page.evaluate(() => 'maplibregl' in window)).toBe(false);
    expect(urls.filter((url) => url.includes('/vendor/maplibre-gl'))).toEqual([]);

    // Opening and closing a photo quickly cancels the deferred warm before MapLibre loads.
    await page.keyboard.press('Escape');
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal.active')).toHaveCount(0);
    await page.waitForTimeout(350);
    expect(await page.evaluate(() => 'maplibregl' in window)).toBe(false);
    expect(urls.filter((url) => url.includes('/vendor/maplibre-gl'))).toEqual([]);

    // Leaving a photo open warms the hidden globe in the background with zero idle RAF.
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await expect(page.locator('#modal-location')).toBeVisible();
    await page.waitForFunction(() =>
        document.getElementById('globe-stage').classList.contains('is-ready'),
    );

    const warmed = await page.evaluate(async () => {
        const stage = document.getElementById('globe-stage');
        const globe = window.app.globeExplorer.globeMap;
        let renders = 0;
        const onRender = () => {
            renders += 1;
        };
        globe?.map?.on('render', onRender);
        await new Promise((resolve) => setTimeout(resolve, 350));
        globe?.map?.off('render', onRender);
        return {
            visibility: getComputedStyle(stage).visibility,
            active: Boolean(globe?.active),
            spinFrame: globe?.spin?.frame ?? -1,
            frameRequest: Boolean(globe?.map?._frameRequest),
            renders,
            cachedLevels: globe?.markers?.cachedLevels ?? -1,
        };
    });
    expect(warmed.visibility).toBe('hidden');
    expect(warmed.active).toBe(false);
    expect(warmed.spinFrame).toBe(0);
    expect(warmed.frameRequest).toBe(false);
    expect(warmed.renders).toBe(0);
    expect(warmed.cachedLevels).toBeLessThanOrEqual(2);
    expect(
        urls.filter((url) => url.includes('/vendor/maplibre-gl-5.24.1/maplibre-gl.js')).length,
    ).toBe(1);
    await expect(page.locator('#globe-rotate-toggle')).toHaveCount(0);
    await expect(page.locator('#globe-explorer-close')).toHaveCount(0);
    await expect(page.locator('#globe-lip')).toHaveCount(0);
});

test('the far view loads the photo and the countries file, and no tiles', async ({ page }) => {
    const statuses = new Map<string, number>();
    page.on('response', (response) => {
        statuses.set(new URL(response.url()).pathname, response.status());
    });
    const urls = trackRequests(page);
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await openExplorer(page);
    await page.waitForTimeout(300);

    expect(statuses.get('/earth_atmos_2048.webp')).toBe(200);
    expect(statuses.get('/data/globe-countries-50m.v1.json')).toBe(200);
    expect(statuses.get('/vendor/maplibre-gl-5.24.1/maplibre-gl.js')).toBe(200);
    expect(urls.filter((url) => TILE_HOSTS.test(url))).toEqual([]);
    expect(await page.evaluate(() => window.app.globeExplorer.globeMap.spinning)).toBe(true);
    expect(
        await page.evaluate(() => {
            const { map } = window.app.globeExplorer.globeMap;
            return {
                routes: Boolean(map.getLayer('routes')),
                pulses: Boolean(map.getLayer('pulses')),
                markers: Boolean(map.getLayer('markers')),
            };
        }),
    ).toEqual({ routes: false, pulses: true, markers: true });
});

test('focusing a photo centres it at any latitude, at the fit zoom, and stops the spin', async ({
    page,
}) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await openExplorer(page, { latitude: 72, longitude: -42 });

    const view = await page.evaluate(() => {
        const explorer = window.app.globeExplorer;
        const center = explorer.globeMap.map.getCenter();
        const { width, height } = explorer.sceneContainer.getBoundingClientRect();
        const fit = window.GlobeMap.zoomForDistance(
            window.GlobeMap.fitDistance(width, height),
            height,
            center.lat,
        );
        return {
            ...center,
            zoom: explorer.globeMap.map.getZoom(),
            fit,
            spinning: explorer.globeMap.spinning,
        };
    });
    expect(view.lat).toBeCloseTo(72, 3);
    expect(view.lng).toBeCloseTo(-42, 3);
    expect(view.zoom).toBeCloseTo(view.fit, 3);
    expect(view.spinning).toBe(false);

    await page.evaluate(() => window.app.globeExplorer.close());
    await expect.poll(() => page.evaluate(() => window.app.globeExplorer.isOpen)).toBe(false);
    await openExplorer(page, { latitude: -10, longitude: 20 });
    expect(
        await page.evaluate(() => window.app.globeExplorer.globeMap.map.getCenter().lat),
    ).toBeCloseTo(-10, 3);
});

test('a drag turns the globe north-up and stops the idle spin', async ({ page }) => {
    test.slow();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await openExplorer(page);
    const box = await page.locator('#globe-explorer-scene canvas').boundingBox();
    if (!box) throw new Error('globe canvas has no box');
    const before = await page.evaluate(() => window.app.globeExplorer.globeMap.map.getCenter().lng);

    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 160, cy + 60, { steps: 12 });
    await page.mouse.up();

    const after = await page.evaluate(() => {
        const globe = window.app.globeExplorer.globeMap;
        return {
            lng: globe.map.getCenter().lng,
            bearing: globe.map.getBearing(),
            pitch: globe.map.getPitch(),
            spinning: globe.spinning,
        };
    });
    expect(Math.abs(after.lng - before)).toBeGreaterThan(5);
    expect(after.bearing).toBe(0);
    expect(after.pitch).toBe(0);
    expect(after.spinning).toBe(false);
});

test('panning at a fixed zoom never regroups the markers', async ({ page }) => {
    test.slow();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await openExplorer(page);
    await page.evaluate(() => {
        const globe = window.app.globeExplorer.globeMap;
        globe.setSpin(false);
        globe.map.jumpTo({ center: [0, 40], zoom: 1.6 });
    });
    await page.waitForTimeout(300);
    const read = () =>
        page.evaluate(() => {
            const globe = window.app.globeExplorer.globeMap;
            return {
                clusters: globe.markers.clusters,
                drawn: globe.markerHits(0, 0, 1e9).map((hit) => [...hit.keys].sort().join('\n')),
            };
        });
    const before = await read();
    expect(before.clusters.groups.some((keys) => keys.length > 1)).toBe(true);
    const groupOf = new Map(
        before.clusters.groups.flatMap((keys) =>
            keys.map((key) => [key, [...keys].sort().join('\n')]),
        ),
    );

    for (const [dx, dy] of [
        [260, 0],
        [0, 180],
    ] as const) {
        await page.mouse.move(640, 360);
        await page.mouse.down();
        await page.mouse.move(640 + dx, 360 + dy, { steps: 4 });
        await page.mouse.up();
        await page.waitForTimeout(200);
        const after = await read();
        expect(after.clusters).toEqual(before.clusters);
        for (const mark of after.drawn) {
            expect(groupOf.get(mark.split('\n')[0] ?? '')).toBe(mark);
        }
    }
});

test('wheel zoom moves in steps and the camera can reach street level', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await openExplorer(page);
    const box = await page.locator('#globe-explorer-scene canvas').boundingBox();
    if (!box) throw new Error('globe canvas has no box');
    const fit = await page.evaluate(() => window.app.globeExplorer.globeMap.map.getZoom());

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -100);
    await expect
        .poll(() => page.evaluate(() => window.app.globeExplorer.globeMap.map.getZoom()))
        .toBeGreaterThan(fit + 0.2);
    const oneNotch = await page.evaluate(() => window.app.globeExplorer.globeMap.map.getZoom());
    expect(oneNotch - fit).toBeLessThan(1.5);

    const close = await page.evaluate(() => {
        const map = window.app.globeExplorer.globeMap.map;
        map.jumpTo({ center: [12.48, 41.9], zoom: 12 });
        return map.getZoom();
    });
    expect(close).toBeCloseTo(12, 3);
});

test('tapping a photo place offers that place, Escape dismisses the prompt, and clicking empty backdrop closes the globe', async ({
    page,
}) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const target = await page.evaluate(async () => {
        const explorer = window.app.globeExplorer;
        await explorer.open();
        const [group] = explorer.locationGroupByKey.values();
        const lat = Number(group?.sample.latitude);
        const lng = Number(group?.sample.longitude);
        explorer.globeMap.setSpin(false);
        explorer.globeMap.focus(lng, lat);
        explorer.globeMap.map.jumpTo({ zoom: 6 });
        return { lng, lat };
    });
    await page.waitForTimeout(200);
    const point = await page.evaluate(({ lng, lat }) => {
        const map = window.app.globeExplorer.globeMap.map;
        const rect = map.getContainer().getBoundingClientRect();
        const projected = map.project([lng, lat]);
        return { x: rect.left + projected.x, y: rect.top + projected.y };
    }, target);

    await page.mouse.click(point.x, point.y);
    const pickUi = page
        .locator('#globe-pick-confirm:not([hidden]), #globe-intersect-picker:not(.hidden)')
        .first();
    await expect(pickUi).toBeVisible();

    const panelFonts = await page.evaluate(() => {
        const title = document.querySelector(
            '#globe-pick-confirm:not([hidden]) .globe-pick-confirm-title, #globe-intersect-picker:not(.hidden) .globe-intersect-picker-label',
        );
        const attrib = document.querySelector('.maplibregl-ctrl-attrib');
        return {
            panelFont: title ? getComputedStyle(title).fontFamily : '',
            attribFont: attrib ? getComputedStyle(attrib).fontFamily : '',
        };
    });
    expect(panelFonts.panelFont).toContain('Jost');
    expect(panelFonts.panelFont).not.toContain('Cormorant');
    if (panelFonts.attribFont) expect(panelFonts.attribFont).toContain('Jost');

    await page.keyboard.press('Escape');
    await expect(pickUi).toBeHidden();
    expect(await page.evaluate(() => window.app.globeExplorer.stage)).toBe(2);

    // At fit zoom, clicking empty space outside the globe closes the globe.
    await page.evaluate(({ lng, lat }) => {
        window.app.globeExplorer.globeMap.focus(lng, lat);
    }, target);
    await page.mouse.click(24, 24);
    await expectStage(page, 0);
    await expect(page.locator('#globe-explorer')).toBeHidden();
});

test('desktop place-name globe cue hides when the globe rises and reappears when it hides', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await expect(page.locator('#modal-location')).toBeVisible();
    expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);

    await page.locator('#modal-location').click();
    await expectStage(page, 1);
    expect(await placeCueOpacity(page)).toBeCloseTo(0, 2);

    await page.mouse.click(200, 200);
    await expectStage(page, 0);
    await expect(page.locator('#modal.active')).toBeVisible();
    expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);
});

test('save-data skips photo-open pre-warm and keeps the explorer on the photo and country lines', async ({
    page,
}) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'connection', {
            configurable: true,
            value: { saveData: true },
        });
    });
    const urls = trackRequests(page);
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => 'maplibregl' in window)).toBe(false);
    expect(urls.filter((url) => url.includes('/vendor/maplibre-gl'))).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal.active')).toHaveCount(0);

    await openExplorer(page);
    const result = await page.evaluate(() => {
        const map = window.app.globeExplorer.globeMap.map;
        map.jumpTo({ zoom: 12 });
        return { sources: Object.keys(map.getStyle().sources), zoom: map.getZoom() };
    });
    await page.waitForTimeout(300);
    expect(result.sources).not.toContain('basemap');
    expect(result.sources).not.toContain('imagery');
    expect(result.zoom).toBeLessThanOrEqual(7);
    expect(urls.filter((url) => TILE_HOSTS.test(url))).toEqual([]);
});

test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test.beforeEach(async ({ page }) => {
        await page.goto('/?mock=1');
        await expect(page.locator('.gallery-item').first()).toBeVisible();
    });

    test('swiping left on the gallery opens the full-screen globe directly and swiping right closes it', async ({
        page,
    }) => {
        // Rightward swipe at rest does nothing and never loads MapLibre.
        await swipe(page, { from: [80, 420], to: [260, 420] });
        await expectStage(page, 0);
        expect(await page.evaluate(() => 'maplibregl' in window)).toBe(false);

        // Leftward swipe goes straight from hidden (0) to full-screen (2).
        await swipe(page, { from: [330, 420], to: [120, 424] });
        await expectStage(page, 2);
        await expect(page.locator('#globe-explorer')).toHaveClass(/active/);
        await page.waitForFunction(() => Boolean(window.app.globeExplorer.globeMap));

        // Swiping right on the empty space above the globe returns straight to hidden (0).
        await swipe(page, { from: [60, 90], to: [340, 90] });
        await expectStage(page, 0);
        await expect(page.locator('#globe-explorer')).toBeHidden();
        expect(
            await page.evaluate(
                () => getComputedStyle(document.getElementById('globe-stage')).visibility,
            ),
        ).toBe('hidden');
    });

    test('scrolling the gallery leaves the globe hidden without loading MapLibre', async ({
        page,
    }) => {
        await swipe(page, { from: [200, 600], to: [204, 300] });
        await expectStage(page, 0);
        expect(await page.evaluate(() => 'maplibregl' in window)).toBe(false);
    });

    test('in the viewer the globe rises under the photo, hides the place cue, follows swipes, and returns cleanly', async ({
        page,
    }) => {
        await page.locator('.gallery-item').first().tap();
        await expect(page.locator('#modal.active')).toBeVisible();
        await page.waitForFunction(() => window.app.globeExplorer.context === 'photo');
        await expect(page.locator('#modal-location')).toBeVisible();
        expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);

        await swipe(page, { from: [195, 560], to: [195, 340] });
        await expectStage(page, 1);

        // Both extra metadata and the place-name globe cue vanish while the globe is visible.
        expect(await placeCueOpacity(page)).toBeCloseTo(0, 2);
        expect(
            await page.evaluate(() =>
                Number(getComputedStyle(document.querySelector('.modal-facts')).opacity),
            ),
        ).toBeCloseTo(0, 2);

        const reading = () =>
            page.evaluate(() => {
                const globe = window.app.globeExplorer;
                const image = window.app.imageService.getImageById(window.modal.currentImageId);
                return {
                    id: window.modal.currentImageId,
                    place: globe.place,
                    photo: { lat: Number(image.latitude), lng: Number(image.longitude) },
                };
            });
        const first = await reading();
        expect(first.place).toMatchObject(first.photo);

        // Swiping horizontally while the globe is raised switches photos and turns the globe.
        await swipe(page, { from: [300, 250], to: [90, 250] });
        await expect.poll(async () => (await reading()).id).not.toBe(first.id);
        const second = await reading();
        expect(second.place).toMatchObject(second.photo);
        await expectStage(page, 1);
        expect(await placeCueOpacity(page)).toBeCloseTo(0, 2);

        // Tapping the raised globe disc enters full-screen exploration.
        await page.touchscreen.tap(195, 780);
        await expectStage(page, 2);
        const center = await page.evaluate(() => window.app.globeExplorer.globeMap.map.getCenter());
        expect(center.lat).toBeCloseTo(second.photo.lat, 2);
        expect(center.lng).toBeCloseTo(second.photo.lng, 2);

        // Tapping empty space outside the globe puts the globe away, keeps the photo open, and restores the cue.
        await page.touchscreen.tap(30, 80);
        await expectStage(page, 0);
        await expect(page.locator('#modal.active')).toBeVisible();
        expect((await reading()).id).toBe(second.id);
        expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);
        expect(
            await page.evaluate(() =>
                Number(getComputedStyle(document.querySelector('.modal-facts')).opacity),
            ),
        ).toBeCloseTo(1, 2);
    });

    test('the raised globe leaves the photo its size, moves the place name onto the globe, and omits brackets and prototype controls', async ({
        page,
    }) => {
        await expect(page.locator('.globe-focus')).toHaveCount(0);
        await expect(page.locator('#globe-study')).toHaveCount(0);

        for (const viewport of [
            { width: 390, height: 844 },
            { width: 390, height: 664 },
            { width: 320, height: 568 },
        ]) {
            await page.setViewportSize(viewport);
            for (const shape of ['tall', 'wide']) {
                const fit = await page.evaluate(async (wanted) => {
                    const { images } = window.app.imageService;
                    const ratio = (image: { width: number; height: number }) =>
                        image.width / image.height;
                    const sorted = [...images].sort((a, b) => ratio(a) - ratio(b));
                    const [chosen] = wanted === 'tall' ? sorted : sorted.reverse();
                    if (chosen) await window.modal.open(chosen.id);
                    window.modal.onViewportChange();
                    const globe = window.app.globeExplorer;
                    const box = (id: string) => document.getElementById(id).getBoundingClientRect();
                    const rest = box('modal-image').width;
                    globe._commitContext();
                    globe._paint(1);
                    const pose = globe._pose(1);
                    const reading = {
                        kept: box('modal-image').width / rest,
                        top: box('modal-image').top,
                        clear: pose.cy - pose.r - box('modal-image').bottom,
                        modalLocationOpacity: Number(
                            getComputedStyle(document.getElementById('modal-location')).opacity,
                        ),
                        factsOpacity: Number(
                            getComputedStyle(document.querySelector('.modal-facts')).opacity,
                        ),
                        globePlaceOpacity: Number(
                            getComputedStyle(document.getElementById('globe-place')).opacity,
                        ),
                    };
                    globe._paint(0);
                    return reading;
                }, shape);
                expect(fit.kept).toBeGreaterThan(viewport.height < 600 ? 0.9 : 0.97);
                expect(fit.top).toBeGreaterThanOrEqual(0);
                expect(fit.clear).toBeGreaterThan(8);
                expect(fit.modalLocationOpacity).toBeCloseTo(0, 2);
                expect(fit.factsOpacity).toBeCloseTo(0, 2);
                expect(fit.globePlaceOpacity).toBeCloseTo(1, 2);
            }
        }
    });

    test('tapping the place name raises the globe and hides the cue, and tapping outside lowers it', async ({
        page,
    }) => {
        await page.locator('.gallery-item').first().tap();
        await page.waitForFunction(() => window.app.globeExplorer.context === 'photo');
        await expect(page.locator('#modal-location')).toBeVisible();
        expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);

        await page.locator('#modal-location').tap();
        await expectStage(page, 1);
        expect(await placeCueOpacity(page)).toBeCloseTo(0, 2);

        await page.touchscreen.tap(195, 20);
        await expectStage(page, 0);
        await expect(page.locator('#modal.active')).toBeVisible();
        expect(await placeCueOpacity(page)).toBeCloseTo(0.5, 2);
    });

    test('browser back dismisses full-screen globe back to the photo, then closes the photo', async ({
        page,
    }) => {
        await page.locator('.gallery-item').first().tap();
        await page.waitForFunction(() => window.app.globeExplorer.context === 'photo');
        await page.locator('#modal-location').tap();
        await expectStage(page, 1);
        await page.touchscreen.tap(195, 780);
        await expectStage(page, 2);

        await page.goBack();
        await expectStage(page, 0);
        await expect(page.locator('#modal.active')).toBeVisible();

        await page.goBack();
        await expect(page.locator('#modal.active')).toHaveCount(0);
    });

    test('a photo swipe lands a globe that is still closing', async ({ page }) => {
        await page.locator('.gallery-item').first().tap();
        await page.waitForFunction(() => window.app.globeExplorer.context === 'photo');
        await page.locator('#modal-location').tap();
        await expectStage(page, 1);
        const before = await page.evaluate(() => {
            void window.app.globeExplorer.close();
            return window.modal.currentImageId;
        });
        await swipe(page, { from: [320, 300], to: [90, 300] });
        await expect.poll(() => page.evaluate(() => window.modal.currentImageId)).not.toBe(before);
        await expectStage(page, 0);
        await page.waitForFunction(() => !window.modal.transit);
        await expect(page.locator('#modal-image')).toHaveCSS('opacity', '1');
    });

    test('dismissing the side globe with finger jitter immediately restores gallery tapping', async ({
        page,
    }) => {
        await swipe(page, { from: [330, 420], to: [120, 424] });
        await expectStage(page, 2);

        const tileBox = await page.locator('.gallery-item').first().boundingBox();
        if (!tileBox) throw new Error('first gallery tile missing');
        const cx = tileBox.x + tileBox.width / 2;
        const cy = tileBox.y + tileBox.height / 2;

        // Tap outside the globe with 9px of natural finger drift: should dismiss cleanly to stage 0.
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: cx, y: cy, radiusX: 11, radiusY: 11, force: 1, id: 1 }],
        });
        await page.waitForTimeout(16);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: cx + 9, y: cy + 6, radiusX: 11, radiusY: 11, force: 1, id: 1 }],
        });
        await page.waitForTimeout(16);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expectStage(page, 0);
        await expect(page.locator('#modal.active')).toHaveCount(0);

        // Immediately tapping the gallery tile at the same spot opens the photo on the first try.
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: cx, y: cy, radiusX: 11, radiusY: 11, force: 1, id: 1 }],
        });
        await page.waitForTimeout(16);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(page.locator('#modal.active')).toBeVisible();
    });

    test('swiping up immediately after opening a photo joins the load cleanly without duplicate MapLibre requests', async ({
        page,
    }) => {
        const urls = trackRequests(page);
        await page.locator('.gallery-item').first().tap();
        await expect(page.locator('#modal.active')).toBeVisible();
        await page.waitForFunction(() => window.app.globeExplorer.context === 'photo');

        // Swipe up immediately before the deferred photo-open warm timer finishes.
        await swipe(page, { from: [195, 560], to: [195, 340] });
        await expectStage(page, 1);
        await page.waitForFunction(() =>
            document.getElementById('globe-stage').classList.contains('is-ready'),
        );

        expect(
            urls.filter((url) => url.includes('/vendor/maplibre-gl-5.24.1/maplibre-gl.js')).length,
        ).toBe(1);
        expect(await page.evaluate(() => Boolean(window.app.globeExplorer.globeMap?.active))).toBe(
            true,
        );
    });

    test('swiping up to full globe and back down keeps the photo mark locked to its original coordinates', async ({
        page,
    }) => {
        test.slow();
        await page.locator('.gallery-item').first().tap();
        await expect(page.locator('#modal.active')).toBeVisible();
        await page.waitForFunction(() =>
            document.getElementById('globe-stage').classList.contains('is-ready'),
        );

        const measureMark = () =>
            page.evaluate(() => {
                const globe = window.app.globeExplorer;
                const { map } = globe.globeMap;
                const place = globe.place;
                if (!place) throw new Error('missing photo place');
                const scene = globe.sceneContainer;
                const sceneRect = scene.getBoundingClientRect();
                const reticleRect = document
                    .getElementById('globe-reticle')
                    .getBoundingClientRect();
                const projected = map.project([place.lng, place.lat]);
                const scaleX = sceneRect.width / scene.clientWidth;
                const scaleY = sceneRect.height / scene.clientHeight;
                const photoScreen = {
                    x: sceneRect.left + projected.x * scaleX,
                    y: sceneRect.top + projected.y * scaleY,
                };
                const reticleScreen = {
                    x: reticleRect.left + reticleRect.width / 2,
                    y: reticleRect.top + reticleRect.height / 2,
                };
                const center = map.getCenter();
                return {
                    place: { lat: place.lat, lng: place.lng },
                    center: { lat: center.lat, lng: center.lng },
                    zoom: map.getZoom(),
                    photoScreen,
                    reticleScreen,
                    isTurning: document
                        .getElementById('globe-stage')
                        .classList.contains('is-turning'),
                };
            });

        // Stage 0 -> Stage 1
        await swipe(page, { from: [195, 560], to: [195, 340] });
        await expectStage(page, 1);
        const initialStage1 = await measureMark();
        expect(initialStage1.photoScreen.x).toBeCloseTo(initialStage1.reticleScreen.x, 1);
        expect(initialStage1.photoScreen.y).toBeCloseTo(initialStage1.reticleScreen.y, 1);
        expect(initialStage1.isTurning).toBe(false);

        // Stage 1 -> Stage 2
        await swipe(page, { from: [195, 560], to: [195, 340] });
        await expectStage(page, 2);
        const stage2 = await measureMark();
        expect(stage2.center.lat).toBeCloseTo(stage2.place.lat, 3);
        expect(stage2.center.lng).toBeCloseTo(stage2.place.lng, 3);
        expect(stage2.photoScreen.x).toBeCloseTo(stage2.reticleScreen.x, 1);
        expect(stage2.photoScreen.y).toBeCloseTo(stage2.reticleScreen.y, 1);

        // Stage 2 -> Stage 1 via top grip
        await swipe(page, { from: [195, 20], to: [195, 240] });
        await expectStage(page, 1);
        const afterFirstDown = await measureMark();
        expect(afterFirstDown.center.lat).toBeCloseTo(initialStage1.center.lat, 3);
        expect(afterFirstDown.center.lng).toBeCloseTo(initialStage1.center.lng, 3);
        expect(afterFirstDown.zoom).toBeCloseTo(initialStage1.zoom, 3);
        expect(afterFirstDown.photoScreen.x).toBeCloseTo(initialStage1.photoScreen.x, 1);
        expect(afterFirstDown.photoScreen.y).toBeCloseTo(initialStage1.photoScreen.y, 1);
        expect(afterFirstDown.photoScreen.y).toBeCloseTo(afterFirstDown.reticleScreen.y, 1);
        expect(afterFirstDown.isTurning).toBe(false);

        // Repeat: Stage 1 -> Stage 2, pan away, then Stage 2 -> Stage 1 via beside-globe space
        await swipe(page, { from: [195, 560], to: [195, 340] });
        await expectStage(page, 2);
        await swipe(page, { from: [195, 420], to: [300, 340] });
        await swipe(page, { from: [195, 100], to: [195, 320] });
        await expectStage(page, 1);
        const afterExploreDown = await measureMark();
        expect(afterExploreDown.center.lat).toBeCloseTo(initialStage1.center.lat, 3);
        expect(afterExploreDown.center.lng).toBeCloseTo(initialStage1.center.lng, 3);
        expect(afterExploreDown.zoom).toBeCloseTo(initialStage1.zoom, 3);
        expect(afterExploreDown.photoScreen.x).toBeCloseTo(initialStage1.photoScreen.x, 1);
        expect(afterExploreDown.photoScreen.y).toBeCloseTo(initialStage1.photoScreen.y, 1);
        expect(afterExploreDown.isTurning).toBe(false);

        // Continue down: Stage 1 -> Stage 0 deactivates cleanly
        await swipe(page, { from: [195, 340], to: [195, 620] });
        await expectStage(page, 0);
        await expect
            .poll(() => page.evaluate(() => Boolean(window.app.globeExplorer.globeMap?.active)))
            .toBe(false);
    });

    test.describe('at 2x DPR', () => {
        test.use({ deviceScaleFactor: 2 });

        test('moves location text onto the globe in stage 1, hides it in stage 2, keeps same-location swipes stable, and transitions changed labels promptly', async ({
            page,
        }) => {
            test.slow();
            await page.locator('.gallery-item').first().tap();
            await expect(page.locator('#modal.active')).toBeVisible();
            await page.waitForFunction(() =>
                document.getElementById('globe-stage').classList.contains('is-ready'),
            );

            // Configure the next photo to share the current photo's display label, and the following photo to differ.
            await page.evaluate(() => {
                const service = window.app.imageService as unknown as {
                    getImageById(id: string): Record<string, unknown>;
                };
                const modal = window.modal as unknown as {
                    currentImageId: string;
                    peekAdjacentImage(id: string, dir: string): { id: string } | null;
                };
                const first = service.getImageById(modal.currentImageId);
                const nextRef = modal.peekAdjacentImage(modal.currentImageId, 'next');
                const thirdRef = nextRef ? modal.peekAdjacentImage(nextRef.id, 'next') : null;
                if (!first || !nextRef || !thirdRef) {
                    throw new Error('expected at least 3 adjacent mock photos');
                }
                const second = service.getImageById(nextRef.id);
                const third = service.getImageById(thirdRef.id);
                second.location = first.location;
                second.state = first.state;
                second.country = first.country;
                second.latitude = Number(first.latitude) + 0.004;
                second.longitude = Number(first.longitude) + 0.004;
                second.detailLoaded = true;
                const alt =
                    first.location === 'Reykjavik'
                        ? {
                              location: 'Shibuya',
                              state: 'Tokyo',
                              country: 'Japan',
                              latitude: 35.6595,
                              longitude: 139.7004,
                          }
                        : {
                              location: 'Reykjavik',
                              state: 'Capital Region',
                              country: 'Iceland',
                              latitude: 64.1466,
                              longitude: -21.9426,
                          };
                Object.assign(third, alt, { detailLoaded: true });
            });

            const readLabels = () =>
                page.evaluate(() => {
                    const place = document.getElementById('globe-place');
                    const placeStyle = getComputedStyle(place);
                    const modalLoc = document.getElementById('modal-location');
                    const facts = document.querySelector('.modal-facts');
                    return {
                        globeText: place.textContent || '',
                        globeOpacity: Number(placeStyle.opacity),
                        globeTop: placeStyle.top,
                        globeFont: placeStyle.fontFamily,
                        globeTransform: placeStyle.textTransform,
                        modalLocOpacity: Number(getComputedStyle(modalLoc).opacity),
                        factsOpacity: Number(getComputedStyle(facts).opacity),
                    };
                });

            // Stage 0: location sits under the photo, hidden on globe.
            const at0 = await readLabels();
            expect(at0.modalLocOpacity).toBeCloseTo(1, 2);
            expect(at0.factsOpacity).toBeCloseTo(1, 2);
            expect(at0.globeOpacity).toBeCloseTo(0, 2);

            // Stage 0 -> Stage 1: location moves onto globe with Today font and pointer offset (top: 18px).
            await swipe(page, { from: [195, 560], to: [195, 340] });
            await expectStage(page, 1);
            const at1 = await readLabels();
            expect(at1.globeOpacity).toBeCloseTo(1, 2);
            expect(at1.modalLocOpacity).toBeCloseTo(0, 2);
            expect(at1.factsOpacity).toBeCloseTo(0, 2);
            expect(at1.globeTop).toBe('18px');
            expect(at1.globeFont).toContain('Jost');
            expect(at1.globeTransform).toBe('uppercase');

            // Horizontal swipe to photo with the SAME location display text:
            // sample every frame and assert zero blink, zero fade, zero animations.
            await page.evaluate(() => {
                const place = document.getElementById('globe-place');
                const state = { active: true, minOpacity: 1, minNameFade: 1, animations: 0 };
                (window as unknown as Record<string, unknown>).__sameLabelProbe = state;
                const origAnimate = place.animate?.bind(place);
                if (origAnimate) {
                    place.animate = (...args: Parameters<typeof origAnimate>) => {
                        state.animations += 1;
                        return origAnimate(...args);
                    };
                }
                const tick = () => {
                    const style = getComputedStyle(place);
                    const opacity = Number(style.opacity);
                    const rawFade = place.style.getPropertyValue('--name-fade');
                    const fade = rawFade === '' ? 1 : Number(rawFade);
                    state.minOpacity = Math.min(state.minOpacity, opacity);
                    state.minNameFade = Math.min(state.minNameFade, fade);
                    if (state.active) requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
            });

            const firstId = await page.evaluate(() => window.modal.currentImageId);
            await swipe(page, { from: [310, 250], to: [80, 250] });
            await expect
                .poll(() => page.evaluate(() => window.modal.currentImageId))
                .not.toBe(firstId);
            await expectStage(page, 1);
            await page.waitForTimeout(200);

            const sameProbe = await page.evaluate(() => {
                const state = (window as unknown as Record<string, unknown>).__sameLabelProbe as {
                    active: boolean;
                    minOpacity: number;
                    minNameFade: number;
                    animations: number;
                };
                state.active = false;
                return {
                    minOpacity: state.minOpacity,
                    minNameFade: state.minNameFade,
                    animations: state.animations,
                    text: document.getElementById('globe-place').textContent || '',
                };
            });
            expect(sameProbe.text).toBe(at1.globeText);
            expect(sameProbe.minOpacity).toBeCloseTo(1, 2);
            expect(sameProbe.minNameFade).toBeCloseTo(1, 2);
            expect(sameProbe.animations).toBe(0);

            // Horizontal swipe to photo with a DIFFERENT location display text:
            // updates text and runs a short, calm transition without flashing blank.
            const secondId = await page.evaluate(() => window.modal.currentImageId);
            await page.evaluate(() => {
                const place = document.getElementById('globe-place');
                const timings: Array<{ delay: number; duration: number }> = [];
                (window as unknown as Record<string, unknown>).__changeLabelTimings = timings;
                const origAnimate = place.animate?.bind(place);
                if (origAnimate) {
                    place.animate = (keyframes, options) => {
                        if (options && typeof options === 'object') {
                            timings.push({
                                delay: Number(options.delay ?? 0),
                                duration: Number(options.duration ?? 0),
                            });
                        }
                        return origAnimate(keyframes, options);
                    };
                }
            });
            await swipe(page, { from: [310, 250], to: [80, 250] });
            await expect
                .poll(() => page.evaluate(() => window.modal.currentImageId))
                .not.toBe(secondId);
            await expectStage(page, 1);

            const changed = await page.evaluate(() => ({
                text: document.getElementById('globe-place').textContent || '',
                timings: (window as unknown as Record<string, unknown>)
                    .__changeLabelTimings as Array<{
                    delay: number;
                    duration: number;
                }>,
            }));
            expect(changed.text.length).toBeGreaterThan(0);
            expect(changed.text).not.toBe(at1.globeText);
            expect(changed.timings.length).toBeGreaterThan(0);
            expect(changed.timings[0]?.delay).toBeLessThanOrEqual(100);
            expect(changed.timings[0]?.duration).toBeLessThanOrEqual(220);

            // Stage 1 -> Stage 2: globe location text fades out while globe stays centered.
            await swipe(page, { from: [195, 560], to: [195, 340] });
            await expectStage(page, 2);
            const at2 = await readLabels();
            expect(at2.globeOpacity).toBeCloseTo(0, 2);

            // Stage 2 -> Stage 1 -> Stage 0: label returns on globe, then under photo.
            await swipe(page, { from: [195, 20], to: [195, 240] });
            await expectStage(page, 1);
            expect((await readLabels()).globeOpacity).toBeCloseTo(1, 2);

            await swipe(page, { from: [195, 340], to: [195, 620] });
            await expectStage(page, 0);
            const backAt0 = await readLabels();
            expect(backAt0.modalLocOpacity).toBeCloseTo(1, 2);
            expect(backAt0.factsOpacity).toBeCloseTo(1, 2);
            expect(backAt0.globeOpacity).toBeCloseTo(0, 2);
        });
    });
});
