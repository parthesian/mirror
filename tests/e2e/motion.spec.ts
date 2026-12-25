import { expect, type Page, test } from '@playwright/test';

const touchHelpers = `
    const photo = document.getElementById('modal-image');
    const fire = (type, x, y) => {
        const touch = new Touch({ identifier: 1, target: photo, clientX: x, clientY: y, pageX: x, pageY: y });
        const ended = type === 'touchend' || type === 'touchcancel';
        photo.dispatchEvent(new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: ended ? [] : [touch],
            targetTouches: ended ? [] : [touch],
            changedTouches: [touch]
        }));
    };
    const drag = (dx) => {
        const rect = photo.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const sign = Math.sign(dx);
        fire('touchstart', x, y);
        fire('touchmove', x + sign * 10, y);
        fire('touchmove', x + sign * 10 + dx, y);
        return () => fire('touchend', x + sign * 10 + dx, y);
    };
    const boxOf = (node) => {
        const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = node;
        return [offsetLeft, offsetTop, offsetWidth, offsetHeight].map(Math.round);
    };
    const landed = async () => {
        while (window.modal.transit) await new Promise((resolve) => requestAnimationFrame(resolve));
    };
`;

async function openPhoto(page: Page, index: number) {
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.evaluate(`window.modal.open(window.app.imageService.images[${index}].id)`);
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(
        `document.getElementById('modal-image').naturalWidth > 1 && window.modal._photoStage === 'full'`,
    );
}

test('a reduced-motion swipe lands at once and leaves nothing behind', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
        hasTouch: true,
    });
    const page = await context.newPage();
    await openPhoto(page, 0);
    const result = (await page.evaluate(`(async () => {
        ${touchHelpers}
        const before = window.modal.currentImageId;
        drag(-200)();
        await landed();
        const after = window.modal.currentImageId;
        drag(-90);
        fire('touchcancel', 0, 0);
        await landed();
        return {
            moved: before !== after,
            kept: window.modal.currentImageId === after,
            frames: document.querySelectorAll('.frame').length,
            transform: getComputedStyle(photo).transform,
            opacity: getComputedStyle(photo).opacity
        };
    })()`)) as object;
    expect(result).toEqual({
        moved: true,
        kept: true,
        frames: 0,
        transform: 'none',
        opacity: '1',
    });
    await context.close();
});

test('a short drag puts the photo and its caption back', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'no-preference',
        hasTouch: true,
    });
    const page = await context.newPage();
    await openPhoto(page, 0);
    const result = (await page.evaluate(`(async () => {
        ${touchHelpers}
        const before = window.modal.currentImageId;
        const release = drag(-40);
        const frames = document.querySelectorAll('.frame').length;
        await new Promise((resolve) => setTimeout(resolve, 150));
        release();
        await landed();
        return {
            frames,
            same: window.modal.currentImageId === before,
            left: document.querySelectorAll('.frame').length,
            caption: document.querySelector('.modal-details').style.opacity
        };
    })()`)) as object;
    expect(result).toEqual({ frames: 2, same: true, left: 0, caption: '' });
    await context.close();
});

for (const style of ['unveil', 'print', 'develop', 'focus', 'film']) {
    test(`${style} trades two photos of different shapes without resizing either`, async ({
        browser,
    }) => {
        const context = await browser.newContext({
            viewport: { width: 390, height: 844 },
            hasTouch: true,
        });
        const page = await context.newPage();
        await openPhoto(page, 0);
        const result = (await page.evaluate(`(async () => {
            ${touchHelpers}
            window.modal.setStyle('${style}');
            const from = boxOf(photo);
            const rest = [photo.parentElement.offsetLeft + from[0], photo.parentElement.offsetTop + from[1], from[2], from[3]];
            const shadow = getComputedStyle(photo).boxShadow;
            const release = drag(-160);
            const [leaving, entering] = document.querySelectorAll('.frame');
            const boxes = [boxOf(leaving), boxOf(entering)];
            const shadows = [leaving, entering].map((frame) => getComputedStyle(frame).boxShadow);
            release();
            await landed();
            const next = [
                photo.parentElement.offsetLeft + photo.offsetLeft,
                photo.parentElement.offsetTop + photo.offsetTop,
                photo.offsetWidth,
                photo.offsetHeight
            ].map(Math.round);
            return { rest, next, boxes, sameShadow: shadows.every((value) => value === shadow), shadow };
        })()`)) as {
            rest: number[];
            next: number[];
            boxes: number[][];
            sameShadow: boolean;
            shadow: string;
        };
        expect(result.boxes[0]).toEqual(result.rest);
        expect(result.boxes[1]).toEqual(result.next);
        expect(result.next[3]).not.toBe(result.rest[3]);
        expect(result.shadow).not.toBe('none');
        expect(result.sameShadow).toBe(true);
        await context.close();
    });
}

test('mobile portrait photo shadow is unclipped and hugs the frame', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    const settled = (await page.evaluate(`(async () => {
        const images = window.app.imageService.images;
        const portrait = images.find((image) => image.height > image.width);
        const landscape = images.find((image) => image.width > image.height * 1.3);
        const square = images.find((image) => image.width === image.height);
        const measure = async (id) => {
            await window.app.modal.open(id);
            const image = document.getElementById('modal-image');
            await new Promise((resolve) => {
                if (image.naturalWidth > 1 && !image.classList.contains('is-placeholder')) {
                    resolve();
                    return;
                }
                image.addEventListener('load', resolve, { once: true });
            });
            await new Promise((resolve) => requestAnimationFrame(resolve));
            const content = document.querySelector('.modal-content');
            const container = document.querySelector('.modal-image-container');
            const box = image.getBoundingClientRect();
            const style = getComputedStyle(image);
            return {
                aspect: box.width / box.height,
                natural: image.naturalWidth / image.naturalHeight,
                shadow: style.boxShadow,
                overflow: getComputedStyle(container).overflow,
                contentOverflowX: getComputedStyle(content).overflowX,
                contentOverflowY: getComputedStyle(content).overflowY,
                scrollOverflowX: content.scrollWidth - content.clientWidth,
                pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                unresolved: image.classList.contains('is-unresolved'),
            };
        };
        return {
            portrait: await measure(portrait.id),
            landscape: await measure(landscape.id),
            square: await measure(square.id),
        };
    })()`)) as {
        portrait: {
            aspect: number;
            natural: number;
            shadow: string;
            overflow: string;
            contentOverflowX: string;
            contentOverflowY: string;
            scrollOverflowX: number;
            pageOverflowX: number;
            unresolved: boolean;
        };
        landscape: { aspect: number; natural: number; shadow: string; unresolved: boolean };
        square: { aspect: number; natural: number; shadow: string; unresolved: boolean };
    };

    for (const shot of [settled.portrait, settled.landscape, settled.square]) {
        expect(Math.abs(shot.aspect - shot.natural)).toBeLessThan(0.02);
        expect(shot.shadow).not.toBe('none');
        expect(shot.unresolved).toBe(false);
    }
    expect(settled.portrait.overflow).toBe('visible');
    expect(settled.portrait.contentOverflowX).toBe('hidden');
    expect(settled.portrait.contentOverflowY).toBe('auto');
    expect(settled.portrait.scrollOverflowX).toBeLessThanOrEqual(0);
    expect(settled.portrait.pageOverflowX).toBeLessThanOrEqual(0);

    await context.close();
});

test('unknown photo dimensions keep the shadow hidden until the frame matches the pixels', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    const early = (await page.evaluate(`(async () => {
        const image = window.app.imageService.images.find((entry) => entry.height > entry.width * 1.2);
        const preloader = window.app.imagePreloader;
        preloader.loadedImages.delete(image.thumbnailUrl);
        preloader.loadedImages.delete(image.url);
        image.width = null;
        image.height = null;
        image.aspectRatio = 4 / 3;
        image.aspectRatioKnown = false;
        const opening = window.app.modal.open(image.id);
        const photo = document.getElementById('modal-image');
        const unresolved = photo.classList.contains('is-unresolved') || photo.classList.contains('is-placeholder');
        const shadow = getComputedStyle(photo).boxShadow;
        await opening;
        return {
            unresolved,
            shadow,
            known: image.aspectRatioKnown,
            stage: window.app.modal._photoStage,
        };
    })()`)) as { unresolved: boolean; shadow: string; known: boolean; stage: string };
    if (!early.known) {
        expect(early.unresolved).toBe(true);
        expect(early.shadow).toBe('none');
    }

    await page.waitForFunction(
        `(() => {
            const image = document.getElementById('modal-image');
            return image && image.naturalWidth > 1 && !image.classList.contains('is-placeholder') && !image.classList.contains('is-unresolved');
        })()`,
    );
    const settled = (await page.evaluate(`(() => {
        const image = document.getElementById('modal-image');
        const box = image.getBoundingClientRect();
        const content = document.querySelector('.modal-content');
        return {
            aspect: box.width / box.height,
            natural: image.naturalWidth / image.naturalHeight,
            shadow: getComputedStyle(image).boxShadow,
            scrollOverflowX: content.scrollWidth - content.clientWidth,
        };
    })()`)) as { aspect: number; natural: number; shadow: string; scrollOverflowX: number };
    expect(Math.abs(settled.aspect - settled.natural)).toBeLessThan(0.02);
    expect(settled.shadow).not.toBe('none');
    expect(settled.scrollOverflowX).toBeLessThanOrEqual(0);
    await context.close();
});

test('a short desktop photo fits the modal content box', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 844, height: 390 },
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(
        `document.getElementById('modal-image') && document.getElementById('modal-image').naturalWidth > 0`,
    );
    await page.waitForTimeout(200);
    const fit = (await page.evaluate(`(() => {
        const content = document.querySelector('.modal-content');
        const image = document.getElementById('modal-image');
        const style = getComputedStyle(content);
        const padTop = parseFloat(style.paddingTop) || 0;
        const padBottom = parseFloat(style.paddingBottom) || 0;
        const box = content.getBoundingClientRect();
        const photo = image.getBoundingClientRect();
        return {
            overflow: Math.round(photo.bottom - (box.bottom - padBottom)),
            topGap: Math.round(photo.top - (box.top + padTop))
        };
    })()`)) as { overflow: number; topGap: number };
    expect(fit.overflow).toBeLessThanOrEqual(0);
    expect(fit.topGap).toBeGreaterThanOrEqual(0);
    await context.close();
});

test('reduced motion keeps shuffled tiles from gliding or fading', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const motion = (await page.evaluate(`(async () => {
        const nodes = Array.from(document.querySelectorAll('.gallery-item')).slice(0, 8);
        const tops = nodes.map(() => []);
        const sample = () => {
            nodes.forEach((node, index) => {
                tops[index].push(Math.round(node.getBoundingClientRect().top));
            });
        };
        sample();
        const timer = setInterval(sample, 16);
        await window.viewMode.setMode('random', { forceRefresh: true });
        await new Promise((resolve) => setTimeout(resolve, 400));
        clearInterval(timer);
        sample();
        const image = document.querySelector('.gallery-item.instant .gallery-item-image');
        const unique = tops.map((list) => new Set(list).size);
        return {
            maxUnique: Math.max(...unique, 0),
            transition: image ? getComputedStyle(image).transition : ''
        };
    })()`)) as { maxUnique: number; transition: string };
    expect(motion.maxUnique).toBeLessThanOrEqual(3);
    expect(motion.transition).toBe('none');
    await context.close();
});

test('a pinch scales the photo and a swipe does not change it', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(`(() => {
        const image = document.getElementById('modal-image');
        const box = image && image.getBoundingClientRect();
        return Boolean(image && image.naturalWidth > 1 && box.width > 40 && box.height > 40);
    })()`);

    const pinched = (await page.evaluate(`(() => {
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        function fire(type, points) {
            const ended = type === 'touchend' || type === 'touchcancel';
            const list = points.map((point) => new Touch({
                identifier: point.id,
                target: image,
                clientX: point.x,
                clientY: point.y,
                pageX: point.x,
                pageY: point.y
            }));
            image.dispatchEvent(new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: ended ? [] : list,
                targetTouches: ended ? [] : list,
                changedTouches: list
            }));
        }
        fire('touchstart', [{ id: 1, x, y }]);
        fire('touchend', [{ id: 1, x, y }]);
        fire('touchstart', [{ id: 2, x, y }]);
        fire('touchend', [{ id: 2, x, y }]);
        const tapped = image.style.transform;
        const id = window.modal.currentImageId;
        fire('touchstart', [{ id: 3, x, y }]);
        fire('touchmove', [{ id: 3, x: x - 180, y }]);
        fire('touchend', [{ id: 3, x: x - 180, y }]);
        const afterSwipe = image.style.transform;
        const still = window.modal.currentImageId;
        fire('touchstart', [{ id: 4, x: x - 40, y }, { id: 5, x: x + 40, y }]);
        fire('touchmove', [{ id: 4, x: x - 80, y }, { id: 5, x: x + 80, y }]);
        const pinched = image.style.transform;
        const container = document.querySelector('.modal-image-container');
        const info = document.querySelector('.modal-info');
        return {
            tapped,
            afterSwipe,
            pinched,
            id,
            still,
            containerZ: Number(getComputedStyle(container).zIndex),
            infoZ: Number(getComputedStyle(info).zIndex),
        };
    })()`)) as {
        tapped: string;
        afterSwipe: string;
        pinched: string;
        id: string;
        still: string;
        containerZ: number;
        infoZ: number;
    };
    expect(pinched.tapped).toContain('scale(2.5)');
    expect(pinched.afterSwipe).toContain('scale(2.5)');
    expect(pinched.pinched).toContain('scale(4)');
    expect(pinched.still).toBe(pinched.id);
    expect(pinched.containerZ).toBeGreaterThan(pinched.infoZ);
    await context.close();
});

test('the caption fits every phone, holds its column in landscape, and exposures reuse site surfaces', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    await openPhoto(page, 0);
    const longest = {
        location: 'San Pedro de Atacama',
        state: 'Antofagasta',
        country: 'United States',
        camera: 'Rolleicord Vb White Face',
        film: 'Kodak Ektacolor Pro 400',
    };
    const shapes = (await page.evaluate(`(() => {
        const images = window.app.imageService.images;
        return [
            images.find((image) => image.height > image.width * 1.6).id,
            images.find((image) => image.width > image.height * 2).id
        ];
    })()`)) as string[];

    for (const rest of ['horizon', 'hidden']) {
        await page.evaluate(`window.app.globeExplorer.configure({ rest: '${rest}' })`);
        for (const viewport of [
            { width: 412, height: 915 },
            { width: 390, height: 844 },
            { width: 390, height: 664 },
            { width: 375, height: 667 },
            { width: 320, height: 568 },
        ]) {
            await page.setViewportSize(viewport);
            for (const id of shapes) {
                const fit = (await page.evaluate(`(async () => {
                    const service = window.app.imageService;
                    await service.ensurePhotoDetail('${id}');
                    Object.assign(service.getImageById('${id}'), ${JSON.stringify(longest)});
                    await window.modal.open('${id}');
                    window.modal.onViewportChange();
                    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
                    const content = document.querySelector('.modal-content');
                    return {
                        overflowX: content.scrollWidth - content.clientWidth,
                        overflowY: content.scrollHeight - content.clientHeight,
                        captionBelowPhoto: box('#modal-location').top - box('#modal-image').bottom,
                        pickerClear: box('#style-picker').top - box('.modal-metadata').bottom,
                        photoHeight: box('#modal-image').height
                    };
                })()`)) as Record<string, number>;
                expect(fit.overflowX).toBeLessThanOrEqual(0);
                expect(fit.overflowY).toBeLessThanOrEqual(0);
                expect(fit.captionBelowPhoto).toBeGreaterThan(8);
                expect(fit.pickerClear).toBeGreaterThanOrEqual(0);
                expect(fit.photoHeight).toBeGreaterThan(100);
            }
        }
    }

    const surfaces = (await page.evaluate(`(() => {
        const modal = document.getElementById('modal');
        const read = (cls) => {
            document.body.className = cls;
            const style = getComputedStyle(modal);
            return { bg: style.backgroundColor, color: style.color };
        };
        return {
            dark: read('exposure--1'),
            gray: read('exposure-0'),
            white: read('exposure-1'),
        };
    })()`)) as Record<'dark' | 'gray' | 'white', { bg: string; color: string }>;
    expect(surfaces.dark.bg).toBe('rgb(29, 20, 15)');
    expect(surfaces.gray).toEqual({ bg: 'rgb(168, 168, 168)', color: 'rgb(51, 51, 51)' });
    expect(surfaces.white).toEqual({ bg: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)' });

    for (const viewport of [
        { width: 915, height: 412 },
        { width: 844, height: 390 },
        { width: 740, height: 360 },
    ]) {
        await page.setViewportSize(viewport);
        const columns: number[] = [];
        for (const id of shapes) {
            const landscape = (await page.evaluate(`(async () => {
                await window.modal.open('${id}');
                window.modal.onViewportChange();
                const box = (selector) => document.querySelector(selector).getBoundingClientRect();
                const content = document.querySelector('.modal-content');
                return {
                    gap: box('.modal-info').left - box('#modal-image').right,
                    column: Math.round(box('.modal-info').left),
                    stacked: box('.modal-metadata').top - box('#modal-location').bottom,
                    overflowX: content.scrollWidth - content.clientWidth,
                    overflowY: content.scrollHeight - content.clientHeight
                };
            })()`)) as {
                gap: number;
                column: number;
                stacked: number;
                overflowX: number;
                overflowY: number;
            };
            expect(landscape.gap).toBeGreaterThan(0);
            expect(landscape.stacked).toBeGreaterThan(0);
            expect(landscape.overflowX).toBeLessThanOrEqual(0);
            expect(landscape.overflowY).toBeLessThanOrEqual(1);
            columns.push(landscape.column);
        }
        expect(new Set(columns).size).toBe(1);
    }

    await context.close();
});

test('intro veil plays once per session without blocking or overflow, and fades quietly under reduced motion', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
    });
    const page = await context.newPage();

    await page.goto('/?mock=1', { waitUntil: 'domcontentloaded' });
    const veil = page.locator('#intro-veil');
    await expect(veil).toBeVisible();

    const active = (await page.evaluate(`(() => {
        const el = document.getElementById('intro-veil');
        const path = el?.querySelector('.intro-veil-path');
        return {
            pointerEvents: el ? getComputedStyle(el).pointerEvents : null,
            pathAnimation: path ? getComputedStyle(path).animationName : null,
            overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
    })()`)) as {
        pointerEvents: string | null;
        pathAnimation: string | null;
        overflowX: number;
    };
    expect(active.pointerEvents).toBe('none');
    expect(active.pathAnimation).toBe('intro-mark-draw');
    expect(active.overflowX).toBeLessThanOrEqual(0);

    await expect(veil).toHaveCount(0, { timeout: 4000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(veil).toHaveCount(0);
    await context.close();

    const reducedContext = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        reducedMotion: 'reduce',
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto('/?mock=1', { waitUntil: 'domcontentloaded' });
    const reducedVeil = reducedPage.locator('#intro-veil');
    await expect(reducedVeil).toBeVisible();

    const reducedState = (await reducedPage.evaluate(`(() => {
        const path = document.querySelector('#intro-veil .intro-veil-path');
        return {
            pathAnimation: path ? getComputedStyle(path).animationName : null,
            fillOpacity: path ? getComputedStyle(path).fillOpacity : null,
        };
    })()`)) as {
        pathAnimation: string | null;
        fillOpacity: string | null;
    };
    expect(reducedState.pathAnimation).toBe('none');
    expect(Number(reducedState.fillOpacity)).toBeGreaterThan(0.5);

    await expect(reducedVeil).toHaveCount(0, { timeout: 2500 });
    await reducedContext.close();
});
