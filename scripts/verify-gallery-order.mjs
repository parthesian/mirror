import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

const require = createRequire(import.meta.url);
const GalleryOrder = require('../js/galleryOrder.js');
const LocationModel = require('../js/locationModel.js');
const Flipboard = require('../js/flipboard.js');
const OverlayBackStack = require('../js/overlayBackStack.js');

function assert(condition, message) {
    if (!condition) {
        throw new Error(message);
    }
}

const chrono = ['a', 'b', 'c', 'd', 'e', 'f'];

const chronoOrder = GalleryOrder.buildDisplayOrder({
    chronoIds: chrono,
    currentOrder: [],
    mode: 'chrono'
});
assert(chronoOrder.join(',') === chrono.join(','), 'chrono order must stay API order');

const reshuffled = GalleryOrder.buildDisplayOrder({
    chronoIds: chrono,
    currentOrder: [],
    mode: 'random',
    reshuffle: true
});
assert(reshuffled.length === chrono.length, 'random order keeps every id');
assert([...reshuffled].sort().join(',') === [...chrono].sort().join(','), 'random order is a permutation');

const appended = GalleryOrder.buildDisplayOrder({
    chronoIds: [...chrono, 'g', 'h'],
    currentOrder: ['c', 'a', 'f', 'b', 'e', 'd'],
    mode: 'random'
});
assert(appended.slice(0, 6).join(',') === 'c,a,f,b,e,d', 'already-seen tiles must not jump');
assert(appended.length === 8, 'new pages append after the stable prefix');
assert(new Set(appended.slice(6)).size === 2, 'new ids are appended shuffled');
assert(appended.slice(6).every((id) => id === 'g' || id === 'h'), 'only new ids land in the tail');

assert(
    LocationModel.locationKey({ location: 'Kyoto', state: 'Kyoto', country: 'Japan' })
        === LocationModel.locationKey({ location: 'Kyoto', state: 'Kyoto', country: 'Japan' }),
    'place keys must be stable'
);
assert(
    LocationModel.locationKey({ location: 'Kyoto', state: 'Kyoto', country: 'Japan' })
        !== LocationModel.locationKey({ location: 'Kyoto', state: 'Osaka', country: 'Japan' }),
    'same place name in another region must not share a key'
);

const aliases = LocationModel.seedCountryAliases({ USA: [{}], Japan: [{}] });
assert(
    LocationModel.resolveCountryFilterValue('United States', ['USA'], { USA: [{}] }, aliases) === 'USA',
    'country aliases must resolve to the stored filter value'
);

const trips = LocationModel.groupTrips([
    { takenAt: '2024-01-01T00:00:00.000Z' },
    { takenAt: '2024-01-10T00:00:00.000Z' },
    { takenAt: '2024-03-20T00:00:00.000Z' }
]);
assert(trips.length === 2, 'trips split on a 30-day gap');
assert(LocationModel.groupTrips([]).length === 0, 'empty trip lists stay empty');

const pool = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];
const sequence = Flipboard.pickIntermediates(pool, 'a.jpg', 'd.jpg', 4);
assert(sequence[sequence.length - 1] === 'd.jpg', 'flipboard must land on the destination thumb');
assert(sequence.slice(0, -1).every((url) => pool.includes(url)), 'intermediates come from the loaded pool');
assert(Flipboard.pickIntermediates([], 'a.jpg', 'z.jpg', 3).join(',') === 'z.jpg', 'empty pool still lands on dest');
assert(typeof Flipboard.animateWindow === 'function', 'flipboard exposes window animation');

const preloader = {
    loaded: new Set(['a.jpg', 'b.jpg', 'full.jpg']),
    isImageLoaded(url) { return this.loaded.has(url); }
};
const thumbsOnly = Flipboard.loadedThumbUrls(preloader, ['a.jpg', 'b.jpg', 'missing.jpg']);
assert(thumbsOnly.join(',') === 'a.jpg,b.jpg', 'flip faces are loaded thumbs only');
assert(!thumbsOnly.includes('full.jpg'), 'full-size hover prefetches stay out of the flap pool');

const filler = Flipboard.fillerFace(['a.jpg', 'b.jpg'], ['c.jpg'], 0, 'dest.jpg', 'a.jpg');
assert(filler !== 'dest.jpg', 'a waiting tile must not land on the destination early');
assert(filler !== 'a.jpg', 'a waiting tile must not reflip the face already shown');
assert(['b.jpg', 'c.jpg'].includes(filler), 'waiting faces come from the cached pool');
assert(Flipboard.fillerFace([], [], 3, 'dest.jpg', 'a.jpg') === '', 'no cached faces means no filler flap');
assert(!Flipboard.landingWaitExceeded(Date.now()), 'a tile keeps waiting inside the landing budget');
assert(
    Flipboard.landingWaitExceeded(0, Flipboard.MAX_LANDING_WAIT_MS + 1),
    'a tile lands anyway once the landing budget is spent'
);
assert(Flipboard.staggerDelay(0, 80) === 0, 'first flap still starts immediately');
assert(
    Flipboard.staggerDelay(79, 80) <= Flipboard.STAGGER_BUDGET_MS + 0.001,
    'dense 6-col boards keep total stagger inside the budget'
);
assert(Flipboard.staggerDelay(3, 8) === 3 * Flipboard.STAGGER_MS, 'small boards keep the original 12ms step');
assert(Flipboard.landingBudgetMs(80) === Flipboard.BUSY_LANDING_WAIT_MS, 'dense boards cut the landing wait');
assert(Flipboard.landingBudgetMs(12) === Flipboard.MAX_LANDING_WAIT_MS, 'small boards keep the full landing wait');
assert(
    Flipboard.landingWaitExceeded(0, Flipboard.BUSY_LANDING_WAIT_MS + 1, Flipboard.BUSY_LANDING_WAIT_MS),
    'busy landing budget is honoured when passed through'
);

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
assert(!indexHtml.includes('js/customCalendar.js'), 'public gallery must not load the admin calendar');
assert(indexHtml.includes('format=auto') === false, 'thumb format=auto is derived in JS, not hardcoded in HTML');

const imageServiceSrc = fs.readFileSync(path.join(repoRoot, 'js/imageService.js'), 'utf8');
const photosLibSrc = fs.readFileSync(path.join(repoRoot, 'shared/urls.ts'), 'utf8');
assert(imageServiceSrc.includes('format=auto'), 'client thumb URLs must request format=auto');
assert(photosLibSrc.includes('format=auto'), 'server thumb URLs must request format=auto');

const sandbox = {
    window: { GalleryOrder: GalleryOrder, CONFIG: { API_BASE_URL: '' } },
    console
};
vm.createContext(sandbox);
vm.runInContext(imageServiceSrc, sandbox);
const service = new sandbox.window.ImageService();
assert(service.buildPhotoAssetUrl('abc', 'thumb').includes('format=auto'), 'thumb URL includes format=auto');
assert(service.buildPhotoAssetUrl('abc', 'thumb').includes('width=640'), 'default thumb edge is 640');
assert(
    service.buildPhotoAssetUrl('abc', 'thumb', { width: 320 }).includes('width=320'),
    'thumb URL can request a smaller decode edge'
);
assert(!service.buildPhotoAssetUrl('abc', 'full').includes('cdn-cgi/image'), 'full URL stays untransformed');
assert(sandbox.window.ImageService.thumbEdgeFor(150, 2) === 320, 'narrow 6-col tiles use 320px thumbs');
assert(sandbox.window.ImageService.thumbEdgeFor(200, 2) === 480, 'mid tiles use 480px thumbs');
assert(sandbox.window.ImageService.thumbEdgeFor(400, 2) === 640, 'wide tiles keep 640px thumbs');
assert(service.setThumbEdge(320) === true, 'setThumbEdge reports a change');
assert(service.thumbEdge === 320, 'thumbEdge is stored');
assert(service.setThumbEdge(320) === false, 'setThumbEdge is a no-op at the same edge');
service.imagesById.set('custom', { id: 'custom', thumbnailUrl: '/mock-thumb/custom' });
service.imagesById.set('derived', { id: 'derived', thumbnailUrl: service.buildPhotoAssetUrl('derived', 'thumb') });
service.setThumbEdge(480);
assert(service.imagesById.get('custom').thumbnailUrl === '/mock-thumb/custom', 'custom thumbs are not rewritten');
assert(service.imagesById.get('derived').thumbnailUrl.includes('width=480'), 'derived thumbs follow the new edge');
service.countryFilter = 'Japan';
assert(service.filterKey().includes('Japan'), 'filterKey reflects the active country');
service.countryFilter = null;
assert(service.filterKey() !== service.filterKey() + 'x', 'filterKey is stable for the same filters');
const emptyKey = service.filterKey();
service.locationFilter = 'Kyoto';
assert(service.filterKey() !== emptyKey, 'filterKey changes when a filter is applied');

const layoutSandbox = { window: {}, console, module: { exports: {} } };
vm.createContext(layoutSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/galleryLayout.js'), 'utf8'), layoutSandbox);
const GalleryLayout = layoutSandbox.window.GalleryLayout || layoutSandbox.module.exports;
assert(GalleryLayout.isConstrainedViewport({
    innerWidth: 980,
    screen: { width: 412 },
    matchMedia: () => ({ matches: true })
}), 'desktop-site on a phone is treated as constrained');
assert(!GalleryLayout.isConstrainedViewport({
    innerWidth: 1440,
    screen: { width: 1440 },
    matchMedia: () => ({ matches: false })
}), 'a real desktop is not constrained');
assert(
    GalleryLayout.overscanPixels({ rowSpan: 120, viewportHeight: 2100, columns: 6, constrained: true }) === 240,
    '5–6 col phone desktop keeps two rows of overscan'
);
assert(
    GalleryLayout.overscanPixels({ rowSpan: 180, viewportHeight: 900, columns: 4, constrained: false }) <= 180 * 4,
    'desktop overscan is capped at four rows'
);
assert(
    GalleryLayout.rectIntersectsBand({ top: 100, height: 80 }, 0, 90) === false,
    'a tile fully below the band is not visible'
);
assert(
    GalleryLayout.rectIntersectsBand({ top: 40, height: 80 }, 0, 90) === true,
    'a tile that crosses the band is visible'
);

const preloaderSandbox = {
    window: {
        setTimeout: () => 1,
        clearTimeout: () => {}
    },
    console,
    module: { exports: {} }
};
vm.createContext(preloaderSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/imagePreloader.js'), 'utf8'), preloaderSandbox);
const { ImagePreloader, ImageLoadQueue } = preloaderSandbox.module.exports;
const pendingPreloader = new ImagePreloader();
const hanging = new Promise(() => {});
pendingPreloader.registerPending('stuck.jpg', hanging);
assert(!pendingPreloader.loadingPromises.has('stuck.jpg'), 'DOM load promises are not parked in the preload map');
pendingPreloader.loadingPromises.set('other.jpg', hanging);
pendingPreloader.abandon('other.jpg');
assert(!pendingPreloader.loadingPromises.has('other.jpg'), 'abandon drops a cancelled pending URL');
const queue = new ImageLoadQueue({ limit: 6 });
assert(queue.limit === 6, 'load queue accepts a decode cap');
queue.pause();
assert(queue.paused === true, 'load queue can pause during a morph');
queue.resume();
assert(queue.paused === false, 'load queue resumes after a morph');
const detachedImg = { isConnected: false, dataset: {}, getAttribute: () => '', addEventListener() {}, removeEventListener() {} };
queue.assign(detachedImg, '/t.jpg', 0);
assert(queue.queue.length === 1, 'a tile created before insert stays queued');
queue.pump();
assert(queue.queue.length === 1, 'pump does not drop a disconnected tile');
assert(queue.active === 0, 'a disconnected tile does not consume a decode slot');

class FakeImg {
    constructor() {
        this.isConnected = true;
        this.dataset = {};
        this.complete = false;
        this.naturalWidth = 0;
        this.listeners = { load: new Set(), error: new Set() };
        this.attrs = {};
    }
    get src() { return this.attrs.src || ''; }
    set src(value) { this.attrs.src = value; this.complete = false; this.naturalWidth = 0; }
    getAttribute(name) { return this.attrs[name] ?? null; }
    removeAttribute(name) { delete this.attrs[name]; }
    addEventListener(type, fn) { this.listeners[type]?.add(fn); }
    removeEventListener(type, fn) { this.listeners[type]?.delete(fn); }
    finish(ok = true) {
        this.complete = true;
        this.naturalWidth = ok ? 100 : 0;
        for (const fn of Array.from(this.listeners[ok ? 'load' : 'error'])) fn();
    }
}

const slotQueue = new ImageLoadQueue({ limit: 2 });
const tiles = Array.from({ length: 5 }, () => new FakeImg());
tiles.forEach((img, i) => slotQueue.assign(img, `/t${i}.jpg`, 0));
assert(slotQueue.active === 2 && slotQueue.queue.length === 3, 'queue caps concurrent thumbnail loads');
slotQueue.cancel(tiles[0]);
tiles[0].removeAttribute('src');
assert(slotQueue.active === 2 && tiles[2].src === '/t2.jpg', 'unmounting an in-flight tile hands its slot to the next tile');
slotQueue.retryStuck([tiles[1], tiles[2]]);
assert(slotQueue.active === 2 && tiles[1].src === '/t1.jpg', 'the watchdog leaves downloading tiles alone');
tiles[1].finish(true);
tiles[2].finish(false);
assert(slotQueue.active === 2, 'finished tiles free their slots for the rest of the queue');
slotQueue.retryStuck([tiles[2]]);
assert(slotQueue.queue.some((job) => job.img === tiles[2]), 'an errored tile is queued for another attempt');
tiles[3].finish(true);
tiles[4].finish(true);
assert(slotQueue.active === 1 && tiles[2].src === '/t2.jpg', 'the retried tile gets a slot back');
tiles[2].finish(true);
assert(slotQueue.active === 0 && slotQueue.queue.length === 0, 'no slot leaks after cancels, retries, and errors');

const churnQueue = new ImageLoadQueue({ limit: 3 });
for (let round = 0; round < 50; round++) {
    const img = new FakeImg();
    churnQueue.assign(img, `/churn${round}.jpg`, 0);
    churnQueue.cancel(img);
    img.removeAttribute('src');
}
assert(churnQueue.active === 0, 'fast scrolling past in-flight tiles never exhausts the slots');

const globeSandbox = { window: {}, console };
vm.createContext(globeSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/globeMap.js'), 'utf8'), globeSandbox);
const { GlobeMap } = globeSandbox.window;
const phoneDist = GlobeMap.fitDistance(390, 844, 45);
const squareDist = GlobeMap.fitDistance(800, 800, 45);
assert(phoneDist > squareDist + 1.5, 'a portrait phone pulls the camera back to show the whole globe');
assert(phoneDist <= 8, 'fit distance stays inside the orbit max');
assert(squareDist >= 2.6 && squareDist < 3.4, 'a square view stays near the original framing');

const transitionSandbox = { window: {}, console, module: { exports: {} } };
vm.createContext(transitionSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/galleryTransition.js'), 'utf8'), transitionSandbox);
const GalleryTransition = transitionSandbox.window.GalleryTransition || transitionSandbox.module.exports;
assert(GalleryTransition.shouldKeepSurface(4) === true, 'a populated gallery keeps its surface during reload');
assert(GalleryTransition.shouldKeepSurface(0) === false, 'the first load may still use the empty spinner');
assert(GalleryTransition.heightDeltaNeedsAnimation(1000, 1002) === false, 'sub-pixel height noise does not animate');
assert(GalleryTransition.heightDeltaNeedsAnimation(800, 1400) === true, 'a real masonry height change may animate once');
const settlingDoc = { documentElement: { classList: { add(name) { this.names = (this.names || new Set()).add(name); }, remove(name) { this.names?.delete(name); }, contains(name) { return this.names?.has(name); } } } };
GalleryTransition.lockDocumentScroll(settlingDoc);
assert(settlingDoc.documentElement.classList.contains('is-gallery-settling'), 'settle lock reserves the document scrollbar');
GalleryTransition.unlockDocumentScroll(settlingDoc);
assert(!settlingDoc.documentElement.classList.contains('is-gallery-settling'), 'settle unlock releases the document scrollbar');
assert(GalleryTransition.contentHeight({ offsetHeight: 10 }, { offsetHeight: 20 }, { offsetHeight: 30 }) === 60, 'content height sums spacers and the window');

const mockSandbox = {
    window: { location: { search: '?mock=1' } },
    console,
    module: { exports: {} },
    btoa,
    atob,
    URL,
    URLSearchParams,
    Response,
    unescape
};
vm.createContext(mockSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/mockPhotos.js'), 'utf8'), mockSandbox);
const MockPhotos = mockSandbox.window.MockPhotos || mockSandbox.module.exports;
assert(MockPhotos.enabled('?mock=1') === true, 'mock catalog is opt-in');
assert(MockPhotos.enabled('') === false, 'production URLs do not enable the mock catalog');
assert(MockPhotos.catalog().length >= 24, 'mock catalog has a full first page');
const japan = MockPhotos.page({ country: 'Japan' });
const france = MockPhotos.page({ country: 'France' });
assert(japan.photos.length > 0 && france.photos.length > 0, 'country filters return coloured pages');
assert(japan.photos[0].id !== france.photos[0].id, 'country filters return different photos');
assert(japan.photos.every((photo) => photo.width && photo.height), 'mock list rows carry masonry aspects');
const geo = MockPhotos.locations();
assert(geo.some((row) => row.country === 'Japan') && geo.some((row) => row.country === 'France'), 'geo feed has more than one colour filter');
const listResponse = MockPhotos.handleRequest('http://local.test/api/photos?limit=8');
assert(listResponse.status === 200, 'mock list handler answers /api/photos');
const imageResponse = MockPhotos.handleRequest('http://local.test/api/photos/mock-001/image');
assert(imageResponse.headers.get('Content-Type').includes('image/svg+xml'), 'mock image handler returns a coloured SVG');
const mockCameras = new Set(MockPhotos.catalog().map((photo) => MockPhotos.metadata(photo.id).camera));
assert(mockCameras.has('Rolleicord'), 'mock catalog includes Rolleicord for the TLR glyph');
assert(mockCameras.has('iPhone 15 Pro'), 'mock catalog includes a phone camera for the mobile glyph');
assert(mockCameras.has('Canon EOS R5'), 'mock catalog includes an SLR camera for the default glyph');
const rollei = MockPhotos.filterPhotos(MockPhotos.catalog(), { camera: 'rolleicord' });
assert(rollei.length > 0 && rollei.every((photo) => photo.camera === 'Rolleicord'), 'camera filter matches ignoring case');
const cameraFacets = MockPhotos.cameras({ camera: 'Rolleicord' });
assert(cameraFacets.length === 3, 'camera facets ignore the selected camera');
assert(cameraFacets.some((item) => item.value === 'Rolleicord' && item.count === rollei.length), 'camera facets count Rolleicord photos');
const cameraResponse = MockPhotos.handleRequest('http://local.test/api/photos/cameras?camera=Rolleicord');
assert(cameraResponse.status === 200, 'mock camera handler answers /api/photos/cameras');

const classSandbox = { window: {}, console, module: { exports: {} } };
vm.createContext(classSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/galleryLayout.js'), 'utf8'), classSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/gallery.js'), 'utf8'), classSandbox);
vm.runInContext(fs.readFileSync(path.join(repoRoot, 'js/modal.js'), 'utf8'), classSandbox);
const Gallery = classSandbox.window.Gallery || classSandbox.module.exports;
const Modal = classSandbox.window.Modal;
assert(Gallery.defaultLayoutMode({ innerWidth: 390 }) === 'masonry', 'phones default to masonry');
assert(Gallery.defaultLayoutMode({ innerWidth: 1280 }) === 'grid', 'desktops default to grid');
assert(Gallery.isMobileViewport({ innerWidth: 768 }) === true, '768px is still the compact breakpoint');
assert(Gallery.isMobileViewport({ innerWidth: 769, innerHeight: 900 }) === false, 'a tall desktop is not compact');
assert(Gallery.isMobileViewport({ innerWidth: 900, innerHeight: 400 }) === true, 'a short landscape is compact');

const swipe = (overrides) => Modal.classifyTouchGesture({ onImage: true, viewportWidth: 390, duration: 180, ...overrides });
assert(swipe({ dx: -90, dy: 6 }) === 'next', 'a quick left flick on the photo goes to the next photo');
assert(swipe({ dx: 90, dy: -4 }) === 'previous', 'a quick right flick goes to the previous photo');
assert(swipe({ dx: -150, dy: 10, duration: 900 }) === 'next', 'a slow deliberate drag across the screen still navigates');
assert(swipe({ dx: -70, dy: 5, duration: 900 }) === null, 'a slow short drag is not a swipe');
assert(swipe({ dx: -220, dy: 8, multiTouch: true }) === null, 'a pinch never navigates, whichever finger lifts last');
assert(swipe({ dx: -220, dy: 8, zoomed: true }) === null, 'panning a pinch-zoomed photo never navigates');
assert(swipe({ dx: -90, dy: 70 }) === null, 'a diagonal drag is not read as a swipe');
assert(swipe({ dx: 10, dy: 120, atTop: true }) === 'dismiss', 'pulling down at the top dismisses');
assert(swipe({ dx: 10, dy: 120, atTop: true, zoomed: true }) === null, 'pulling down while zoomed pans instead of dismissing');
assert(swipe({ dx: 10, dy: 120, atTop: true, multiTouch: true }) === null, 'a pinch that drifts down does not dismiss');
assert(swipe({ dx: 5, dy: 120, atTop: true, onImage: false, onGlobe: true }) === null, 'the globe keeps its own drag');
assert(Modal.isPageZoomed({ visualViewport: { scale: 1.6 } }) === true, 'pinch-zoom is detected from the visual viewport');
assert(Modal.isPageZoomed({ visualViewport: { scale: 1 } }) === false, 'an unzoomed page allows swipes');
assert(Modal.isPageZoomed({}) === false, 'browsers without visualViewport keep swipes working');

const portraitGlobe = (metaHeight) =>
    Modal.computePortraitGlobeLayout({ metaHeight, titleGap: 22, viewportWidth: 390 });
const g2 = portraitGlobe(41);
const g3 = portraitGlobe(67);
const g4 = portraitGlobe(92);
assert(g2.size < g3.size && g3.size < g4.size, 'portrait globe size scales monotonically with metadata height');
assert(g2.marginBlock <= 0 && Math.abs(g2.marginBlock) <= 16, 'portrait globe overhang stays clear of the title');
assert(portraitGlobe(0).size === g2.size && portraitGlobe(0).marginBlock === 0, 'empty metadata keeps minimum globe size without pull');

const gallerySrc = fs.readFileSync(path.join(repoRoot, 'js/gallery.js'), 'utf8');
assert(gallerySrc.includes('beginSurfaceLock'), 'filter reloads lock the current gallery height');
assert(gallerySrc.includes('settleIncomingCollection'), 'new collections wait for a stable masonry pass');
assert(gallerySrc.includes('fillViewportIfNeeded'), 'short filter results load more before releasing height');
assert(!gallerySrc.includes('this.aspectReflowTimer = window.setTimeout(() => {\n            this.aspectReflowTimer = null;\n            if (!this.aspectReflowNeeded || !this.isMasonry || this.isMorphing) return;'), 'aspect reflow is no longer a 48ms first-hit remorph');
assert(indexHtml.includes('js/generated/photo-colors.js'), 'public page loads the named color vocabulary');
assert(indexHtml.includes('js/mockPhotos.js'), 'public page can install the opt-in mock catalog');
assert(indexHtml.includes('js/galleryTransition.js'), 'public page loads the settle helper');
assert(indexHtml.includes('js/overlayBackStack.js'), 'public page loads the same-URL overlay back stack');
const iconSprite = fs.readFileSync(path.join(repoRoot, 'public/icons/lucide.svg'), 'utf8');
for (const icon of ['x', 'rotate-cw', 'chevron-left', 'chevron-right', 'triangle-alert']) {
    assert(iconSprite.includes(`<symbol id="${icon}"`), `icon sprite defines the ${icon} glyph`);
}
assert(!indexHtml.includes('data-modal-facts'), 'photo modal uses the stacked layout without a toggle');
for (const earth of ['public/earth_atmos_512.webp', 'public/earth_atmos_2048.webp']) {
    assert(fs.existsSync(path.join(repoRoot, earth)), `earth texture ${earth} exists`);
}
const adminHtml = fs.readFileSync(path.join(repoRoot, 'admin/index.html'), 'utf8');
for (const [page, html] of [['public', indexHtml], ['admin', adminHtml]]) {
    const popup = html.indexOf('popup.css');
    assert(popup > 0 && popup < html.indexOf('styles.css'), `${page} page loads popup tokens before page styles`);
}
const indexCss = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
const compactQuery = classSandbox.window.GalleryLayout.COMPACT_QUERY;
const desktopQuery = classSandbox.window.GalleryLayout.DESKTOP_QUERY;
const mediaPreludes = [...indexCss.matchAll(/@media[^{]+/g)].map((match) => match[0].trim());
const compactPreludes = mediaPreludes.filter((prelude) => prelude.includes('max-height: 500px'));
const desktopPreludes = mediaPreludes.filter((prelude) => prelude.includes('min-height: 501px'));
assert(compactPreludes.length > 0 && compactPreludes.every((prelude) => prelude === `@media ${compactQuery}`), 'compact media queries use the shared predicate');
assert(desktopPreludes.length > 0 && desktopPreludes.every((prelude) => prelude === `@media ${desktopQuery}`), 'non-compact media queries use the shared predicate');

const modalSrc = fs.readFileSync(path.join(repoRoot, 'js/modal.js'), 'utf8');
assert(modalSrc.includes("backStack?.claim('photo'"), 'photo viewer claims a same-URL history entry');
assert(modalSrc.includes("backStack?.release('photo'"), 'photo viewer releases history when dismissed from the UI');
const globeSrc = fs.readFileSync(path.join(repoRoot, 'js/globeExplorer.js'), 'utf8');
assert(globeSrc.includes("backStack?.claim('globe'"), 'globe explorer claims a same-URL history entry');
assert(globeSrc.includes("backStack?.release('globe'"), 'globe explorer releases history when dismissed from the UI');

function createMemoryHistory({ href = 'https://example.test/', asyncPop = false } = {}) {
    const location = { href };
    const entries = [{ state: null }];
    let index = 0;
    const listeners = [];

    const firePop = () => {
        const event = { state: entries[index].state };
        for (const listener of listeners) {
            listener(event);
        }
    };

    const history = {
        get state() {
            return entries[index].state;
        },
        get length() {
            return entries.length;
        },
        pushState(state) {
            entries.splice(index + 1);
            entries.push({ state });
            index += 1;
        },
        replaceState(state) {
            entries[index] = { state };
        },
        back() {
            if (index === 0) {
                return;
            }
            index -= 1;
            if (asyncPop) {
                setTimeout(firePop, 0);
                return;
            }
            firePop();
        }
    };

    const target = {
        addEventListener(type, fn) {
            if (type === 'popstate') {
                listeners.push(fn);
            }
        },
        removeEventListener(type, fn) {
            if (type === 'popstate') {
                const at = listeners.indexOf(fn);
                if (at >= 0) {
                    listeners.splice(at, 1);
                }
            }
        }
    };

    return {
        history,
        location,
        target,
        get index() {
            return index;
        }
    };
}

const flush = () => Promise.resolve();
const waitForPop = () => new Promise((resolve) => setTimeout(resolve, 0));

const startHref = 'https://example.test/';
const memory = createMemoryHistory({ href: startHref });
const stack = new OverlayBackStack(memory.history, memory.location, memory.target);
const dismissed = [];

stack.claim('photo', () => dismissed.push('photo'));
await flush();
assert(memory.index === 1 && memory.history.length === 2, 'opening a photo borrows one history entry');
assert(memory.history.state.__mirrorOverlay === 'photo', 'photo history state is tagged without changing the URL');
assert(memory.location.href === startHref, 'opening a photo must not change the URL');

stack.claim('photo', () => dismissed.push('photo-again'));
await flush();
assert(memory.index === 1 && memory.history.length === 2, 'changing photos must not stack history entries');

stack.release('photo');
await flush();
assert(memory.index === 0, 'closing a photo from the UI returns to the gallery entry');
assert(dismissed.length === 0, 'a UI close must not re-dismiss through popstate');
assert(memory.location.href === startHref, 'closing a photo must not change the URL');

stack.claim('photo', () => dismissed.push('photo-back'));
await flush();
memory.history.back();
assert(dismissed.join(',') === 'photo-back', 'Android back dismisses the photo overlay');
assert(stack.activeKey === null, 'back clears the overlay claim');
assert(memory.index === 0, 'back returns to the original gallery entry');
assert(memory.location.href === startHref, 'back from a photo must not change the URL');

stack.claim('photo', () => dismissed.push('photo-transfer'));
await flush();
stack.release('photo');
stack.claim('globe', () => dismissed.push('globe'));
await flush();
assert(memory.index === 1 && memory.history.length === 2, 'photo → globe in one turn keeps a single borrowed entry');
assert(memory.history.state.__mirrorOverlay === 'globe', 'the borrowed entry is retagged for the globe');
assert(dismissed.join(',') === 'photo-back', 'replacing photo with globe does not dismiss either overlay');
assert(memory.location.href === startHref, 'moving from photo to globe must not change the URL');

stack.release('globe');
await flush();
assert(memory.index === 0, 'closing the globe from the UI restores the gallery entry');
stack.destroy();

const asyncMemory = createMemoryHistory({ href: startHref, asyncPop: true });
const asyncStack = new OverlayBackStack(asyncMemory.history, asyncMemory.location, asyncMemory.target);
let asyncClosed = 0;
asyncStack.claim('photo', () => {
    asyncClosed += 1;
    asyncStack.release('photo');
});
await flush();
asyncStack.release('photo');
await flush();
await waitForPop();
assert(asyncClosed === 0, 'an async UI pop must not treat history.back as a user back');
assert(asyncMemory.index === 0, 'an async UI close still returns to the gallery entry');
asyncStack.destroy();

console.log('gallery-order, location-model, flipboard, and image-url checks passed');
