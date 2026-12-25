import { expect, test } from '@playwright/test';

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
