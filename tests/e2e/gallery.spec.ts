import { expect, type Page, test } from '@playwright/test';

const pinchPhoto = (deltaY: number) => `(() => {
    const image = document.getElementById('modal-image');
    const rect = image.getBoundingClientRect();
    image.dispatchEvent(new WheelEvent('wheel', {
        deltaY: ${deltaY},
        ctrlKey: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.top + rect.height / 2,
        bubbles: true,
        cancelable: true
    }));
    return image.style.transform;
})()`;

test('pinching a photo zooms the photo, and the globe wheel zooms only the globe', async ({
    page,
}) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(`(() => {
        const image = document.getElementById('modal-image');
        const box = image && image.getBoundingClientRect();
        return Boolean(image && image.naturalWidth > 1 && box.width > 40 && box.height > 40);
    })()`);

    expect(await page.evaluate(pinchPhoto(-480))).toContain('scale(4)');
    await expect(page.locator('#modal.active')).toBeVisible();

    await page.evaluate('window.app.globeExplorer.open()');
    const before = (await page.evaluate(
        'window.app.globeExplorer.globeMap.map.getZoom()',
    )) as number;
    await page.evaluate(`document.querySelector('#globe-explorer-scene canvas').dispatchEvent(new WheelEvent('wheel', {
        deltaY: -100,
        bubbles: true,
        cancelable: true
    }))`);
    await expect
        .poll(() => page.evaluate('window.app.globeExplorer.globeMap.map.getZoom()'))
        .toBeGreaterThan(before + 0.1);
    expect(await page.evaluate('window.app.globeExplorer.isOpen')).toBe(true);

    await page.evaluate('window.app.globeExplorer.close()');
    await expect.poll(() => page.evaluate('window.app.globeExplorer.isOpen')).toBe(false);
    expect(await page.evaluate(pinchPhoto(480))).not.toContain('scale(4)');
    await expect(page.locator('#modal.active')).toBeVisible();
});

test('photo zoom stays on the image', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(`(() => {
        const image = document.getElementById('modal-image');
        const box = image && image.getBoundingClientRect();
        return Boolean(image && image.naturalWidth > 1 && box.width > 40 && box.height > 40);
    })()`);

    const scrolled = (await page.evaluate(`(() => {
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        const event = new WheelEvent('wheel', {
            deltaY: -8.5,
            deltaMode: 0,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            bubbles: true,
            cancelable: true
        });
        image.dispatchEvent(event);
        return { transform: image.style.transform, defaultPrevented: event.defaultPrevented };
    })()`)) as { transform: string; defaultPrevented: boolean };
    expect(scrolled.transform).toBe('');
    expect(scrolled.defaultPrevented).toBe(false);
    await expect(page.locator('#modal.active')).toBeVisible();

    const notch = (await page.evaluate(`(() => {
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        image.dispatchEvent(new WheelEvent('wheel', {
            deltaY: -100,
            deltaMode: 0,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            bubbles: true,
            cancelable: true
        }));
        return image.style.transform;
    })()`)) as string;
    expect(notch).toContain('scale(1.25)');

    const box = await page.locator('#modal-image').boundingBox();
    if (!box) throw new Error('photo has no box');
    const centerX = box.x + box.width / 2;
    const centerY = box.y + box.height / 2;
    await page.mouse.move(centerX, centerY);
    await page.mouse.down();
    await page.mouse.move(centerX + 36, centerY + 12);
    await page.mouse.up();
    const panned = (await page.evaluate(`(() => {
        const transform = document.getElementById('modal-image').style.transform;
        const match = /translate\\(([-0-9.]+)px/.exec(transform);
        return { transform, x: match ? Number(match[1]) : 0 };
    })()`)) as { transform: string; x: number };
    expect(panned.transform).toContain('scale(1.25)');
    expect(panned.x).toBeGreaterThan(10);

    await page.keyboard.press('0');
    await expect
        .poll(() => page.evaluate(`document.getElementById('modal-image').style.transform`))
        .toBe('none');

    await page.locator('#modal-image').click();
    await expect
        .poll(() => page.evaluate(`document.getElementById('modal-image').style.transform`))
        .toContain('scale(2.5)');
    await page.locator('#modal-image').click();
    await expect
        .poll(() => page.evaluate(`document.getElementById('modal-image').style.transform`))
        .toBe('none');

    const before = (await page.evaluate('window.modal.currentImageId')) as string;
    await page.keyboard.press('=');
    await expect
        .poll(() => page.evaluate(`document.getElementById('modal-image').style.transform`))
        .toContain('scale(1.25)');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).not.toBe(before);
    await expect
        .poll(() => page.evaluate(`document.getElementById('modal-image').style.transform`))
        .toBe('none');
});

test('a touch photo zooms on double-tap, not on a single tap', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await page.locator('.gallery-item').first().tap();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(`document.getElementById('modal-image').naturalWidth > 1`);
    const box = await page.locator('#modal-image').boundingBox();
    if (!box) throw new Error('photo has no box');
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const transform = () =>
        page.evaluate(`document.getElementById('modal-image').style.transform || 'none'`);

    await page.touchscreen.tap(x, y);
    // Past the browser's double-click interval, so the next tap starts a new pair.
    await page.waitForTimeout(700);
    expect(await transform()).toBe('none');

    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect.poll(transform).toContain('scale(2.5)');
    await context.close();
});

test('mock gallery mounts tiles from the classic scripts', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('h1')).toHaveText('Parth Nain');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const color = await page.evaluate('window.PhotoColors.classifyPixel(40, 90, 190)');
    expect(color).toBe('blue');
});

test('a tap does not leave the mobile click box', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const highlight = (await page.evaluate(`(() => {
        const tile = getComputedStyle(document.querySelector('.gallery-item')).webkitTapHighlightColor;
        const hub = getComputedStyle(document.getElementById('cm-hub')).webkitTapHighlightColor;
        return { tile, hub };
    })()`)) as { tile: string; hub: string };
    expect(highlight.tile).toBe('rgba(0, 0, 0, 0)');
    expect(highlight.hub).toBe('rgba(0, 0, 0, 0)');

    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    const afterOpen = (await page.evaluate(
        `getComputedStyle(document.getElementById('modal-location')).webkitTapHighlightColor`,
    )) as string;
    expect(afterOpen).toBe('rgba(0, 0, 0, 0)');

    await page.keyboard.press('Escape');
    await page.locator('#cm-hub').click();
    await expect(page.locator('#cm-hub')).toHaveAttribute('aria-expanded', 'true');
    const pointerOutline = (await page.evaluate(
        `getComputedStyle(document.getElementById('cm-hub')).outlineStyle`,
    )) as string;
    expect(pointerOutline).toBe('none');
});

test('the control menu filters the gallery by camera', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    await page.locator('#cm-hub').click();
    await page.locator('#cm-sectors .cm-node', { hasText: 'FILTER' }).click();
    await page.locator('#cm-options .cm-node', { hasText: 'CAMERA' }).click();

    const leaf = page.locator('#cm-leaf .cm-node');
    await expect(leaf.filter({ hasText: 'ROLLEICORD' })).toBeVisible();
    await expect(leaf.filter({ hasText: 'IPHONE 15 PRO' })).toBeVisible();
    await expect(leaf.filter({ hasText: 'CANON EOS R5' })).toBeVisible();

    const boxes = (await page.evaluate(`(() => {
        return [...document.querySelectorAll('#cm-options .cm-node')].map((node) => {
            const rect = node.getBoundingClientRect();
            return {
                text: (node.textContent || '').trim(),
                top: rect.top,
                left: rect.left,
                right: rect.right,
                bottom: rect.bottom
            };
        });
    })()`)) as Array<{ text: string; top: number; left: number; right: number; bottom: number }>;
    expect(boxes).toHaveLength(6);
    expect(boxes.map((box) => box.text)).toEqual(
        expect.arrayContaining(['COUNTRY', 'REGION', 'PLACE', 'COLOR', 'CAMERA', 'CLEAR']),
    );
    for (const box of boxes) {
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(1280);
        expect(box.bottom).toBeLessThanOrEqual(900);
    }

    await leaf.filter({ hasText: 'ROLLEICORD' }).click();
    await expect.poll(() => page.evaluate('window.imageService.cameraFilter')).toBe('Rolleicord');
    await expect
        .poll(() =>
            page.evaluate(`(() => {
        const ids = window.imageService.chronoIds || [];
        return [...new Set(ids.map((id) => window.MockPhotos.byId(id).camera))];
    })()`),
        )
        .toEqual(['Rolleicord']);
    await expect(page.locator('#control-menu')).toHaveClass(/has-filter/);
    await expect(leaf.filter({ hasText: 'IPHONE 15 PRO' })).toBeVisible();
    await expect(leaf.filter({ hasText: 'CANON EOS R5' })).toBeVisible();

    await page.locator('#cm-options .cm-node', { hasText: 'CLEAR' }).click();
    await expect.poll(() => page.evaluate('window.imageService.cameraFilter')).toBe(null);
    await expect
        .poll(() =>
            page.evaluate(`(() => {
        const ids = window.imageService.chronoIds || [];
        return new Set(ids.map((id) => window.MockPhotos.byId(id).camera)).size;
    })()`),
        )
        .toBeGreaterThan(1);
});

const gateMetadata = `(() => {
    const base = window.fetch;
    const gates = new Map();
    window.metadataGate = {
        pending: (id) => gates.has(id),
        release: (id, ok = true) => {
            const open = gates.get(id);
            gates.delete(id);
            open(ok);
        }
    };
    window.fetch = (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        const match = url.match(/\\/api\\/photos\\/([^/]+)\\/metadata/);
        if (!match) return base(input, init);
        return new Promise((open) => gates.set(decodeURIComponent(match[1]), open))
            .then((ok) => (ok ? base(input, init) : new Response('{}', { status: 500 })));
    };
    window.revealedDetails = [];
    new MutationObserver(() => {
        if (document.querySelector('.modal-details').classList.contains('is-pending')) return;
        window.revealedDetails.push({
            id: window.modal.currentImageId,
            location: document.getElementById('modal-location').textContent,
            country: document.getElementById('modal-country').textContent,
            camera: document.getElementById('modal-camera-name').textContent,
            date: document.getElementById('modal-timestamp').textContent
        });
    }).observe(document.querySelector('.modal-details'), { attributes: true, attributeFilter: ['class'] });
})()`;

test('photo metadata appears in one piece, even while switching photos', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.evaluate(gateMetadata);
    const details = page.locator('#modal .modal-details');

    const first = (await page.evaluate('window.app.imageService.images[6].id')) as string;
    await page.evaluate(`window.modal.open(${JSON.stringify(first)})`);
    await expect(details).toHaveClass(/is-pending/);
    await expect(details).toHaveCSS('visibility', 'hidden');

    await page.evaluate('window.modal.showNextImage()');
    const second = (await page.evaluate('window.modal.currentImageId')) as string;
    expect(second).not.toBe(first);
    await expect
        .poll(() => page.evaluate(`window.metadataGate.pending(${JSON.stringify(second)})`))
        .toBe(true);

    await page.evaluate(`window.metadataGate.release(${JSON.stringify(first)})`);
    await page.evaluate('new Promise((done) => setTimeout(done, 50))');
    await expect(details).toHaveClass(/is-pending/);

    await page.evaluate(`window.metadataGate.release(${JSON.stringify(second)})`);
    await expect(details).not.toHaveClass(/is-pending/);
    await expect(details).toHaveCSS('visibility', 'visible');

    const photo = (await page.evaluate(`window.MockPhotos.byId(${JSON.stringify(second)})`)) as {
        location: string;
        country: string;
        camera: string;
    };
    const revealed = (await page.evaluate('window.revealedDetails')) as Array<
        Record<string, string>
    >;
    expect(revealed).toHaveLength(1);
    expect(revealed[0]?.id).toBe(second);
    expect(revealed[0]?.location).toContain(photo.location);
    expect(revealed[0]?.country).toBe(photo.country);
    expect(revealed[0]?.camera).toBe(photo.camera);
    expect(revealed[0]?.date).not.toBe('');

    await page.evaluate('window.modal.showPreviousImage()');
    await expect.poll(() => page.evaluate('window.modal.currentImageId')).toBe(first);
    await expect(details).not.toHaveClass(/is-pending/);
    expect(await page.evaluate('window.revealedDetails.at(-1).id')).toBe(first);
});

test('a failed metadata lookup shows the date and nothing from the last photo', async ({
    page,
}) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const cached = (await page.evaluate('window.app.imageService.images[0].id')) as string;
    await page.evaluate(`window.modal.open(${JSON.stringify(cached)})`);
    await expect(page.locator('#modal-location')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#modal.active')).toHaveCount(0);

    await page.evaluate(gateMetadata);
    const missing = (await page.evaluate('window.app.imageService.images[12].id')) as string;
    await page.evaluate(`window.modal.open(${JSON.stringify(missing)})`);
    await expect
        .poll(() => page.evaluate(`window.metadataGate.pending(${JSON.stringify(missing)})`))
        .toBe(true);
    await page.evaluate(`window.metadataGate.release(${JSON.stringify(missing)}, false)`);

    await expect(page.locator('#modal .modal-details')).not.toHaveClass(/is-pending/);
    await expect(page.locator('#modal-timestamp')).not.toBeEmpty();
    await expect(page.locator('#modal-location')).toBeHidden();
    expect(await page.evaluate('window.app.globeExplorer.place')).toBe(null);
});

test('the viewer shows film only for photos that have one', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const [withFilm, withoutFilm] = (await page.evaluate(`(() => {
        const ids = window.app.imageService.images.map((image) => image.id);
        const hasFilm = (id) => Boolean(window.MockPhotos.byId(id).film);
        return [ids.find(hasFilm), ids.find((id) => !hasFilm(id))];
    })()`)) as [string, string];
    const film = (await page.evaluate(
        `window.MockPhotos.byId(${JSON.stringify(withFilm)}).film`,
    )) as string;
    const details = page.locator('#modal .modal-details');

    await page.evaluate(`window.modal.open(${JSON.stringify(withFilm)})`);
    await expect(details).not.toHaveClass(/is-pending/);
    await expect(page.locator('#modal-film-row')).toBeVisible();
    await expect(page.locator('#modal-film-name')).toHaveText(film);

    await page.evaluate(`window.modal.open(${JSON.stringify(withoutFilm)})`);
    await expect(details).not.toHaveClass(/is-pending/);
    await expect(page.locator('#modal-film-row')).toBeHidden();
    await expect(page.locator('#modal-film-name')).toBeEmpty();
});

test('the viewer shows the place, not the stored caption', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const id = (await page.evaluate('window.app.imageService.images[0].id')) as string;
    await page.evaluate(`window.modal.open(${JSON.stringify(id)})`);
    await expect(page.locator('#modal .modal-details')).not.toHaveClass(/is-pending/);

    const photo = (await page.evaluate(`window.MockPhotos.byId(${JSON.stringify(id)})`)) as {
        location: string;
        description: string;
    };
    await expect(page.locator('#modal-description')).toHaveCount(0);
    await expect(page.locator('#modal .modal-info')).not.toContainText(photo.description);
    await expect(page.locator('#modal-location')).toHaveClass(/modal-place/);
    await expect(page.locator('#modal-location')).toContainText(photo.location);
    await expect(page.locator('#modal-image')).toHaveAttribute('alt', photo.description);
});

test('the control menu has no globe entry', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('#cm-hub').click();
    await expect(page.locator('#cm-sectors .cm-node').first()).toBeVisible();
    await expect(page.locator('#cm-sectors .cm-node', { hasText: 'GLOBE' })).toHaveCount(0);
    await expect(page.locator('#cm-sectors .cm-node')).toHaveCount(4);
});

async function dispatchTouch(
    page: Page,
    points: ReadonlyArray<readonly [number, number]>,
    stepDelay = 16,
) {
    const cdp = await page.context().newCDPSession(page);
    const first = points[0];
    if (!first) return;
    await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: first[0], y: first[1], radiusX: 11, radiusY: 11, force: 1, id: 1 }],
    });
    for (let i = 1; i < points.length; i += 1) {
        const pt = points[i];
        if (!pt) continue;
        if (stepDelay > 0) await page.waitForTimeout(stepDelay);
        await cdp.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [{ x: pt[0], y: pt[1], radiusX: 11, radiusY: 11, force: 1, id: 1 }],
        });
    }
    if (stepDelay > 0) await page.waitForTimeout(stepDelay);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('human touch taps with finger drift, long presses, edge drift, and post-scroll taps open photos crisply', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    await page.route(/tiles\.versatiles\.org|gibs\.earthdata\.nasa\.gov/, (route) => route.abort());
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    const firstTile = page.locator('.gallery-item').first();
    const firstId = await firstTile.getAttribute('data-image-id');
    const box = await firstTile.boundingBox();
    if (!box || !firstId) throw new Error('first gallery tile missing');
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    const resetModal = async () => {
        await page.evaluate('window.modal.isOpen ? window.modal.close() : Promise.resolve()');
        await expect(page.locator('#modal.active')).toHaveCount(0);
    };

    const tapPatterns: ReadonlyArray<{
        name: string;
        points: ReadonlyArray<readonly [number, number]>;
        stepDelay: number;
    }> = [
        { name: 'clean tap', points: [[cx, cy]], stepDelay: 16 },
        {
            name: 'left drift 16px',
            points: [
                [cx, cy],
                [cx - 6, cy],
                [cx - 12, cy],
                [cx - 16, cy],
            ],
            stepDelay: 16,
        },
        {
            name: 'right drift 16px',
            points: [
                [cx, cy],
                [cx + 6, cy],
                [cx + 12, cy],
                [cx + 16, cy],
            ],
            stepDelay: 16,
        },
        {
            name: 'diagonal drift (-16, +5)',
            points: [
                [cx, cy],
                [cx - 6, cy + 2],
                [cx - 12, cy + 4],
                [cx - 16, cy + 5],
            ],
            stepDelay: 16,
        },
        {
            name: 'vertical drift +12px',
            points: [
                [cx, cy],
                [cx, cy + 4],
                [cx, cy + 8],
                [cx, cy + 12],
            ],
            stepDelay: 16,
        },
        {
            name: 'edge tap drifting 5px into gap',
            points: [
                [box.x + box.width - 2, cy],
                [box.x + box.width + 3, cy],
            ],
            stepDelay: 16,
        },
        {
            name: 'longer press with subtle jitter',
            points: [
                [cx, cy],
                [cx + 2, cy + 2],
                [cx + 4, cy + 1],
            ],
            stepDelay: 110,
        },
    ];

    for (const pattern of tapPatterns) {
        await dispatchTouch(page, pattern.points, pattern.stepDelay);
        await expect(page.locator('#modal.active'), pattern.name).toBeVisible();
        expect(await page.evaluate('window.modal.currentImageId'), pattern.name).toBe(firstId);
        expect(await page.evaluate('window.app.globeExplorer.stage'), pattern.name).toBe(0);
        expect(await page.evaluate("'maplibregl' in window"), pattern.name).toBe(false);
        await resetModal();
    }

    // Immediate repeated tap on a second tile right after closing the modal opens it on the first try.
    const secondTile = page.locator('.gallery-item').nth(1);
    const secondId = await secondTile.getAttribute('data-image-id');
    const secondBox = await secondTile.boundingBox();
    if (!secondBox || !secondId) throw new Error('second gallery tile missing');
    await dispatchTouch(
        page,
        [
            [secondBox.x + secondBox.width / 2, secondBox.y + secondBox.height / 2],
            [secondBox.x + secondBox.width / 2 - 8, secondBox.y + secondBox.height / 2 + 3],
        ],
        16,
    );
    await expect(page.locator('#modal.active')).toBeVisible();
    expect(await page.evaluate('window.modal.currentImageId')).toBe(secondId);
    await resetModal();

    // Vertical scrolling never opens a photo or raises the globe, and a tap right after scrolling opens the tapped tile.
    await dispatchTouch(
        page,
        [
            [195, 660],
            [195, 560],
            [195, 440],
            [195, 320],
            [195, 220],
        ],
        16,
    );
    await page.waitForTimeout(80);
    expect(await page.evaluate('window.modal.isOpen')).toBe(false);
    expect(await page.evaluate('window.app.globeExplorer.stage')).toBe(0);
    expect(await page.evaluate("'maplibregl' in window")).toBe(false);
    expect(await page.evaluate('window.scrollY')).toBeGreaterThan(100);

    const visibleTile = (await page.evaluate(`(() => {
        const items = [...document.querySelectorAll('.gallery-item')];
        for (const el of items) {
            const r = el.getBoundingClientRect();
            if (r.top > 120 && r.bottom < 700 && r.width > 40) {
                return { id: el.dataset.imageId, x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
        }
        return null;
    })()`)) as { id: string; x: number; y: number } | null;
    if (!visibleTile) throw new Error('no visible tile after scroll');
    await dispatchTouch(
        page,
        [
            [visibleTile.x, visibleTile.y],
            [visibleTile.x - 5, visibleTile.y + 4],
        ],
        16,
    );
    await expect(page.locator('#modal.active')).toBeVisible();
    expect(await page.evaluate('window.modal.currentImageId')).toBe(visibleTile.id);

    await context.close();
});

test('desktop clicks with slight pointer drift across a tile edge open the photo while drags do not', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    const first = page.locator('.gallery-item').first();
    const firstId = await first.getAttribute('data-image-id');
    const box = await first.boundingBox();
    if (!box || !firstId) throw new Error('first tile missing');

    // Start 2px inside the right edge and drift 5px into the tile gap.
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width + 5, box.y + box.height / 2, { steps: 2 });
    await page.mouse.up();
    await expect(page.locator('#modal.active')).toBeVisible();
    expect(await page.evaluate('window.modal.currentImageId')).toBe(firstId);

    await page.keyboard.press('Escape');
    await expect(page.locator('#modal.active')).toHaveCount(0);

    // An intentional 30px mouse drag does not open the modal.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    await expect(page.locator('#modal.active')).toHaveCount(0);
});

test('the radial action menu supports smooth direct ring dragging alongside arrow stepping and crisp taps', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 3,
    });
    const page = await context.newPage();
    await page.route(/tiles\.versatiles\.org|gibs\.earthdata\.nasa\.gov/, (route) => route.abort());
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    await page.locator('#cm-hub').tap();
    await expect(page.locator('#cm-sectors .cm-node', { hasText: 'FILTER' })).toBeVisible();
    await page.locator('#cm-sectors .cm-node', { hasText: 'FILTER' }).tap();
    await page.locator('#cm-options .cm-node', { hasText: 'PLACE' }).tap();

    const readLeaf = () =>
        page.evaluate(`(() => ({
            offset: window.controlMenu.leafOffset,
            isOpen: window.controlMenu.isOpen,
            filter: window.imageService.locationFilter,
            scrollY: window.scrollY,
            globeStage: window.app.globeExplorer.stage,
            maplibre: 'maplibregl' in window,
            labels: [...document.querySelectorAll('#cm-leaf .cm-node:not(.cm-node-rotate)')]
                .map((n) => (n.querySelector('.cm-sector-label')?.textContent || '').trim())
        }))()`) as Promise<{
            offset: number;
            isOpen: boolean;
            filter: string | null;
            scrollY: number;
            globeStage: number;
            maplibre: boolean;
            labels: string[];
        }>;

    const initial = await readLeaf();
    expect(initial.offset).toBe(0);
    expect(initial.labels.length).toBeGreaterThan(2);

    const arcPoints = (angles: number[]) =>
        page.evaluate(
            `((degs) => {
                const r = window.controlMenu.geometry.ringC;
                const w = window.innerWidth;
                const h = window.innerHeight;
                return degs.map((deg) => {
                    const rad = (deg * Math.PI) / 180;
                    return [w - r * Math.cos(rad), h - r * Math.sin(rad)];
                });
            })(${JSON.stringify(angles)})`,
        ) as Promise<[number, number][]>;

    // Drag along the outer ring arc (starting directly on a leaf chip) to scroll forward smoothly.
    const forwardArc = await arcPoints([22, 32, 42, 52, 62, 70]);
    await dispatchTouch(page, forwardArc, 20);
    await expect.poll(async () => (await readLeaf()).offset).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(350);

    const afterForward = await readLeaf();
    expect(afterForward.isOpen).toBe(true);
    expect(afterForward.filter).toBe(null);
    expect(afterForward.scrollY).toBe(0);
    expect(afterForward.globeStage).toBe(0);
    expect(afterForward.maplibre).toBe(false);
    expect(afterForward.labels).not.toEqual(initial.labels);

    // Drag back along the ring to scroll in reverse without accidentally tapping or closing.
    const reverseArc = await arcPoints([68, 56, 44, 32, 20]);
    await dispatchTouch(page, reverseArc, 20);
    await expect.poll(async () => (await readLeaf()).offset).toBeLessThan(afterForward.offset - 1);
    await page.waitForTimeout(350);

    const afterReverse = await readLeaf();
    expect(afterReverse.isOpen).toBe(true);
    expect(afterReverse.filter).toBe(null);
    expect(afterReverse.globeStage).toBe(0);

    // Arrow buttons still step forward and backward crisply.
    const offsetBeforeArrows = afterReverse.offset;
    await page.locator('#cm-leaf .cm-node-rotate[title="More options"]').tap();
    await expect.poll(async () => (await readLeaf()).offset).toBeGreaterThan(offsetBeforeArrows);
    await page.waitForTimeout(350);
    const offsetAfterNext = (await readLeaf()).offset;

    await page.locator('#cm-leaf .cm-node-rotate[title="Previous options"]').tap();
    await expect.poll(async () => (await readLeaf()).offset).toBeLessThan(offsetAfterNext);
    await page.waitForTimeout(350);

    // Drag forward again, then immediately tap a newly scrolled-in place chip to apply that filter.
    await dispatchTouch(page, forwardArc, 20);
    await expect.poll(async () => (await readLeaf()).offset).toBeGreaterThanOrEqual(2);
    await page.waitForTimeout(350);

    const targetChip = page.locator('#cm-leaf .cm-node:not(.cm-node-rotate)').last();
    const targetTitle = (await targetChip.getAttribute('title')) || '';
    await targetChip.tap();
    await expect.poll(() => page.evaluate('window.imageService.locationFilter')).not.toBe(null);
    const applied = (await page.evaluate('window.imageService.locationFilter')) as string;
    expect(targetTitle.toLowerCase()).toContain(applied.toLowerCase());
    expect(await page.evaluate('window.controlMenu.isOpen')).toBe(true);

    await context.close();
});

test('desktop mouse drag on the scrollable submenu ring scrolls without triggering a chip click', async ({
    page,
}) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    await page.locator('#cm-hub').click();
    await page.locator('#cm-sectors .cm-node', { hasText: 'FILTER' }).click();
    await page.locator('#cm-options .cm-node', { hasText: 'PLACE' }).click();

    const pts = (await page.evaluate(`(() => {
        const r = window.controlMenu.geometry.ringC;
        const w = window.innerWidth;
        const h = window.innerHeight;
        return [24, 34, 44, 54, 64].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return [w - r * Math.cos(rad), h - r * Math.sin(rad)];
        });
    })()`)) as [number, number][];

    const start = pts[0];
    if (!start) throw new Error('missing drag points');
    await page.mouse.move(start[0], start[1]);
    await page.mouse.down();
    for (const pt of pts.slice(1)) {
        await page.mouse.move(pt[0], pt[1], { steps: 3 });
    }
    await page.mouse.up();

    await expect
        .poll(() => page.evaluate('window.controlMenu.leafOffset'))
        .toBeGreaterThanOrEqual(2);
    expect(await page.evaluate('window.imageService.locationFilter')).toBe(null);
    expect(await page.evaluate('window.controlMenu.isOpen')).toBe(true);
});
