import { expect, test } from '@playwright/test';

test('a reduced-motion swipe does not leave the photo offset', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
        hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(
        `document.getElementById('modal-image') && document.getElementById('modal-image').naturalWidth > 0`,
    );
    const result = (await page.evaluate(`(async () => {
        function fire(type, x, y) {
            const target = document.getElementById('modal-image');
            const touch = new Touch({
                identifier: 1,
                target,
                clientX: x,
                clientY: y,
                pageX: x,
                pageY: y
            });
            const ended = type === 'touchend' || type === 'touchcancel';
            target.dispatchEvent(new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: ended ? [] : [touch],
                targetTouches: ended ? [] : [touch],
                changedTouches: [touch]
            }));
        }
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        fire('touchstart', x, y);
        fire('touchmove', x - 254, y);
        const dragged = image.style.transform;
        fire('touchend', x - 254, y);
        fire('touchstart', x, y);
        fire('touchmove', x - 90, y);
        fire('touchcancel', x - 90, y);
        return { dragged, transform: getComputedStyle(image).transform };
    })()`)) as { dragged: string; transform: string };
    expect(result.dragged).toBe('translate3d(-254px, 0px, 0px)');
    expect(result.transform).toBe('none');
    await context.close();
});

test('a short drag clears the inline transform once it settles', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'no-preference',
        hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    await page.locator('.gallery-item').first().click();
    await expect(page.locator('#modal.active')).toBeVisible();
    await page.waitForFunction(
        `document.getElementById('modal-image') && document.getElementById('modal-image').naturalWidth > 0`,
    );
    const during = (await page.evaluate(`(async () => {
        function fire(type, x, y) {
            const target = document.getElementById('modal-image');
            const touch = new Touch({
                identifier: 1,
                target,
                clientX: x,
                clientY: y,
                pageX: x,
                pageY: y
            });
            const ended = type === 'touchend';
            target.dispatchEvent(new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: ended ? [] : [touch],
                targetTouches: ended ? [] : [touch],
                changedTouches: [touch]
            }));
        }
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        fire('touchstart', x, y);
        fire('touchmove', x - 30, y);
        const dragged = image.style.transform;
        const willChange = image.style.willChange;
        const transition = image.style.transition;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        fire('touchend', x - 30, y);
        return {
            dragged,
            willChange,
            transition,
            target: image.style.transform,
            inline: image.style.transition
        };
    })()`)) as {
        dragged: string;
        willChange: string;
        transition: string;
        target: string;
        inline: string;
    };
    expect(during.dragged).toBe('translate3d(-30px, 0px, 0px)');
    expect(during.willChange).toBe('transform');
    expect(during.transition).toBe('none');
    expect(during.target).toBe('none');
    expect(during.inline.startsWith('transform')).toBe(true);
    await page.waitForTimeout(320);
    const after = (await page.evaluate(`(() => {
        const image = document.getElementById('modal-image');
        return {
            inline: image.style.transition,
            willChange: image.style.willChange,
            transform: getComputedStyle(image).transform,
            property: getComputedStyle(image).transitionProperty
        };
    })()`)) as { inline: string; willChange: string; transform: string; property: string };
    expect(after.inline).toBe('');
    expect(after.willChange).toBe('');
    expect(after.transform).toBe('none');
    expect(after.property).not.toBe('transform');
    await context.close();
});

test('mobile portrait photo shadow is unclipped, hugs the frame, and stays locked while dragging', async ({
    browser,
}) => {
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

    const dragged = (await page.evaluate(`(async () => {
        const image = document.getElementById('modal-image');
        const rect = image.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        function fire(type, clientX, clientY) {
            const touch = new Touch({
                identifier: 1,
                target: image,
                clientX,
                clientY,
                pageX: clientX,
                pageY: clientY
            });
            const ended = type === 'touchend';
            image.dispatchEvent(new TouchEvent(type, {
                bubbles: true,
                cancelable: true,
                touches: ended ? [] : [touch],
                targetTouches: ended ? [] : [touch],
                changedTouches: [touch]
            }));
        }
        fire('touchstart', x, y);
        fire('touchmove', x + 72, y);
        const during = {
            transform: image.style.transform,
            willChange: image.style.willChange,
            transition: image.style.transition,
            shadow: getComputedStyle(image).boxShadow,
        };
        fire('touchend', x + 72, y);
        return during;
    })()`)) as { transform: string; willChange: string; transition: string; shadow: string };
    expect(dragged.transform).toBe('translate3d(72px, 0px, 0px)');
    expect(dragged.willChange).toBe('transform');
    expect(dragged.transition).toBe('none');
    expect(dragged.shadow).not.toBe('none');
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

test('changing photos keeps the globe round and does not ghost the photo', async ({ browser }) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();
    const firstId = (await page.evaluate(`window.app.imageService.images[0].id`)) as string;
    await page.evaluate(`window.app.modal.open(${JSON.stringify(firstId)})`);
    await page.waitForFunction(
        `document.getElementById('modal-image') && document.getElementById('modal-image').naturalWidth > 0 && document.querySelector('#modal-globe canvas')`,
    );
    const wide = (await page.evaluate(`(() => {
        const globe = document.getElementById('modal-globe').getBoundingClientRect();
        const frame = document.querySelector('.modal-globe-frame').getBoundingClientRect();
        return {
            w: Math.round(globe.width),
            h: Math.round(globe.height),
            expected: Math.round(frame.width)
        };
    })()`)) as { w: number; h: number; expected: number };
    expect(Math.abs(wide.w - wide.h)).toBeLessThanOrEqual(1);
    expect(Math.abs(wide.w - wide.expected)).toBeLessThanOrEqual(1);
    expect(wide.w).toBeGreaterThanOrEqual(88);
    expect(wide.w).toBeLessThanOrEqual(124);

    const changed = (await page.evaluate(`(async () => {
        await window.app.modal.showNextImage();
        const image = document.getElementById('modal-image');
        const globe = document.getElementById('modal-globe').getBoundingClientRect();
        const canvas = document.querySelector('#modal-globe canvas');
        const frame = document.querySelector('.modal-globe-frame').getBoundingClientRect();
        const sizing = image.getAnimations().some((entry) => entry.transitionProperty === 'width' || entry.transitionProperty === 'height');
        return {
            ghosts: document.querySelectorAll('.modal-photo-ghost').length,
            sizing,
            w: Math.round(globe.width),
            h: Math.round(globe.height),
            canvasW: canvas.clientWidth,
            canvasH: canvas.clientHeight,
            expected: Math.round(frame.width)
        };
    })()`)) as {
        ghosts: number;
        sizing: boolean;
        w: number;
        h: number;
        canvasW: number;
        canvasH: number;
        expected: number;
    };
    expect(changed.ghosts).toBe(0);
    expect(changed.sizing).toBe(false);
    expect(Math.abs(changed.w - changed.h)).toBeLessThanOrEqual(1);
    expect(Math.abs(changed.canvasW - changed.canvasH)).toBeLessThanOrEqual(1);
    expect(Math.abs(changed.w - changed.expected)).toBeLessThanOrEqual(1);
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
        const globeFrame = document.querySelector('.modal-globe-frame');
        const globeBox = globeFrame.getBoundingClientRect();
        const hitAtGlobe = document.elementFromPoint(
            globeBox.left + globeBox.width / 2,
            globeBox.top + globeBox.height / 2,
        )?.id;
        return {
            tapped,
            afterSwipe,
            pinched,
            id,
            still,
            containerZ: Number(getComputedStyle(container).zIndex),
            infoZ: Number(getComputedStyle(info).zIndex),
            globeIsolation: getComputedStyle(globeFrame).isolation,
            hitAtGlobe,
        };
    })()`)) as {
        tapped: string;
        afterSwipe: string;
        pinched: string;
        id: string;
        still: string;
        containerZ: number;
        infoZ: number;
        globeIsolation: string;
        hitAtGlobe: string | undefined;
    };
    expect(pinched.tapped).toContain('scale(2.5)');
    expect(pinched.afterSwipe).toContain('scale(2.5)');
    expect(pinched.pinched).toContain('scale(4)');
    expect(pinched.still).toBe(pinched.id);
    expect(pinched.globeIsolation).toBe('isolate');
    expect(pinched.containerZ).toBeGreaterThan(pinched.infoZ);
    expect(pinched.hitAtGlobe).toBe('modal-image');
    await context.close();
});

test('mobile globe aligns with metadata across line counts, landscape fits without scroll, and exposures reuse site surfaces', async ({
    browser,
}) => {
    const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
    });
    const page = await context.newPage();
    await page.goto('/?mock=1');
    await expect(page.locator('.gallery-item').first()).toBeVisible();

    const cases = [
        { country: '', timestamp: '2026-10-11', camera: '', film: '' },
        { country: 'Turkey', timestamp: '2026-10-11', camera: '', film: '' },
        { country: 'Portugal', timestamp: '2026-10-03', camera: 'Canon EOS 80D', film: '' },
        {
            country: 'USA',
            timestamp: '2026-12-06',
            camera: 'Rolleicord Vb White Face',
            film: 'Kodak Ektacolor Pro 400',
        },
    ];

    const portraitResults: Array<{
        delta: number;
        titleClear: number;
        titleGap: number;
        globeW: number;
        globeH: number;
    }> = [];
    for (const meta of cases) {
        const result = (await page.evaluate(`(async (meta) => {
            const svc = window.app.imageService;
            const id = svc.images[0].id;
            await svc.ensurePhotoDetail(id);
            const image = svc.getImageById(id);
            Object.assign(image, { location: 'Lisbon', state: '', latitude: 38.72, longitude: -9.14 }, meta);
            await window.app.modal.open(id);
            const content = document.querySelector('.modal-content');
            const title = document.getElementById('modal-location').getBoundingClientRect();
            const facts = document.querySelector('.modal-metadata').getBoundingClientRect();
            const globe = document.querySelector('.modal-globe-frame').getBoundingClientRect();
            const factsMid = facts.top + facts.height / 2;
            const globeMid = globe.top + globe.height / 2;
            return {
                delta: Math.abs(globeMid - factsMid),
                titleClear: globe.top - title.bottom,
                titleGap: facts.top - title.bottom,
                globeW: Math.round(globe.width),
                globeH: Math.round(globe.height),
                scrollOverflowX: content.scrollWidth - content.clientWidth,
                scrollOverflowY: content.scrollHeight - content.clientHeight,
            };
        })(${JSON.stringify(meta)})`)) as {
            delta: number;
            titleClear: number;
            titleGap: number;
            globeW: number;
            globeH: number;
            scrollOverflowX: number;
            scrollOverflowY: number;
        };
        expect(result.delta).toBeLessThanOrEqual(2);
        expect(result.titleClear).toBeGreaterThanOrEqual(4);
        expect(Math.abs(result.globeW - result.globeH)).toBeLessThanOrEqual(1);
        expect(result.scrollOverflowX).toBeLessThanOrEqual(0);
        expect(result.scrollOverflowY).toBeLessThanOrEqual(0);
        portraitResults.push(result);
    }
    const [, twoLines, threeLines, fourLines] = portraitResults;
    if (!twoLines || !threeLines || !fourLines) {
        throw new Error('Expected 2-, 3-, and 4-line portrait measurements');
    }
    expect(twoLines.globeW).toBeLessThan(threeLines.globeW);
    expect(threeLines.globeW).toBeLessThan(fourLines.globeW);
    expect(Math.abs(twoLines.titleGap - fourLines.titleGap)).toBeLessThanOrEqual(1);
    expect(Math.abs(threeLines.titleGap - fourLines.titleGap)).toBeLessThanOrEqual(1);

    await page.setViewportSize({ width: 412, height: 915 });
    const tallPortrait = (await page.evaluate(`(() => {
        window.app.modal.onViewportChange();
        const content = document.querySelector('.modal-content');
        return {
            overflowX: content.scrollWidth - content.clientWidth,
            overflowY: content.scrollHeight - content.clientHeight,
        };
    })()`)) as { overflowX: number; overflowY: number };
    expect(tallPortrait.overflowX).toBeLessThanOrEqual(0);
    expect(tallPortrait.overflowY).toBeLessThanOrEqual(0);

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
    })()`)) as {
        dark: { bg: string; color: string };
        gray: { bg: string; color: string };
        white: { bg: string; color: string };
    };
    expect(surfaces.dark.bg).toBe('rgb(29, 20, 15)');
    expect(surfaces.gray).toEqual({ bg: 'rgb(168, 168, 168)', color: 'rgb(51, 51, 51)' });
    expect(surfaces.white).toEqual({ bg: 'rgb(255, 255, 255)', color: 'rgb(0, 0, 0)' });

    for (const viewport of [
        { width: 915, height: 412 },
        { width: 844, height: 390 },
        { width: 740, height: 360 },
    ]) {
        await page.setViewportSize(viewport);
        const landscape = (await page.evaluate(`(() => {
            window.app.modal.onViewportChange();
            const content = document.querySelector('.modal-content');
            const img = document.getElementById('modal-image').getBoundingClientRect();
            const info = document.querySelector('.modal-info').getBoundingClientRect();
            const title = document.getElementById('modal-location').getBoundingClientRect();
            const facts = document.querySelector('.modal-metadata').getBoundingClientRect();
            const globe = document.querySelector('.modal-globe-frame').getBoundingClientRect();
            return {
                sideBySide: info.left >= img.right - 1,
                stacked: title.bottom < facts.top && facts.bottom < globe.top,
                overflowX: content.scrollWidth - content.clientWidth,
                overflowY: content.scrollHeight - content.clientHeight,
                globeW: Math.round(globe.width),
                globeH: Math.round(globe.height),
            };
        })()`)) as {
            sideBySide: boolean;
            stacked: boolean;
            overflowX: number;
            overflowY: number;
            globeW: number;
            globeH: number;
        };
        expect(landscape.sideBySide).toBe(true);
        expect(landscape.stacked).toBe(true);
        expect(landscape.overflowX).toBeLessThanOrEqual(0);
        expect(landscape.overflowY).toBeLessThanOrEqual(1);
        expect(Math.abs(landscape.globeW - landscape.globeH)).toBeLessThanOrEqual(1);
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
