import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');

function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

interface PhotoRecord {
    id: string;
    takenAt: string;
    uploadedAt: string;
    width: number;
    height: number;
}

interface PagePayload {
    photos: PhotoRecord[];
    hasMore: boolean;
    nextCursor: string | null;
}

interface TestImageService {
    images: Array<{ id: string; url: string; thumbnailUrl: string }>;
    orderedIds: string[];
    hasMore: boolean;
    nextCursor: string | null;
    countryFilter: string | null;
    viewMode: 'chrono' | 'random';
    fetchImages(): Promise<Array<{ id: string }>>;
    loadMorePhotos(): Promise<Array<{ id: string }>>;
    getImageIndex(id: string): number;
    getImageById(id: string): { id: string; url: string; thumbnailUrl: string } | null;
    peekAdjacentImage(id: string, dir: 'previous' | 'next'): { id: string } | null;
    getAdjacentImage(id: string, dir: 'previous' | 'next'): Promise<{ id: string } | null>;
    setViewMode(mode: 'chrono' | 'random'): boolean;
    setCountryFilter(country: string | null): Promise<Array<{ id: string }>>;
}

interface SandboxResult {
    service: TestImageService;
    appendedEvents: number[];
    Modal: {
        PAGINATION_LOOKAHEAD: number;
        prototype: {
            ensurePaginationAhead(this: unknown, imageId?: string | null): void;
        };
    };
    FrameModal: {
        releasePace(gesture: unknown): { vx: number; vy: number };
        prototype: {
            settleGesture(this: unknown, gesture: unknown): void;
        };
    };
}

function makePhotos(prefix: string, count: number): PhotoRecord[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `${prefix}-${String(index).padStart(2, '0')}`,
        takenAt: `2025-01-${String(Math.max(1, 28 - (index % 28))).padStart(2, '0')}`,
        uploadedAt: `2025-01-${String(Math.max(1, 28 - (index % 28))).padStart(2, '0')}T12:00:00.000Z`,
        width: 1200,
        height: 900,
    }));
}

function createHarness(
    fetchImpl: (url: string, init?: { signal?: AbortSignal }) => Promise<PagePayload>,
): SandboxResult {
    const appendedEvents: number[] = [];
    const win: Record<string, unknown> = {
        CONFIG: { API_BASE_URL: '' },
        location: { origin: 'http://local.test', protocol: 'http:', hostname: 'local.test' },
        matchMedia: () => ({ matches: false }),
    };
    const doc = {
        dispatchEvent(event: { type: string; detail?: { count?: number } }) {
            if (event.type === 'photosAppended') {
                appendedEvents.push(event.detail?.count ?? 0);
            }
        },
    };
    class FakeCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
            this.type = type;
            this.detail = init?.detail;
        }
    }
    const fetch = async (url: string, init?: { signal?: AbortSignal }) => {
        const payload = await fetchImpl(url, init);
        return {
            ok: true,
            status: 200,
            json: async () => payload,
        };
    };

    const orderModule = { exports: {} as Record<string, unknown> };
    new Function(
        'globalThis',
        'module',
        readFileSync(join(repoRoot, 'js/galleryOrder.js'), 'utf8'),
    )(win, orderModule);

    const runBrowserScript = (
        relPath: string,
        extraNames: string[] = [],
        extraValues: unknown[] = [],
    ) => {
        const source = readFileSync(join(repoRoot, relPath), 'utf8');
        new Function('window', 'document', 'CustomEvent', 'fetch', 'module', ...extraNames, source)(
            win,
            doc,
            FakeCustomEvent,
            fetch,
            undefined,
            ...extraValues,
        );
    };

    runBrowserScript('js/imageService.js');
    runBrowserScript('js/modal.js');
    runBrowserScript('js/frameModal.js', ['Modal'], [win.Modal]);

    const typed = win as unknown as {
        ImageService: new () => TestImageService;
        Modal: SandboxResult['Modal'];
        FrameModal: SandboxResult['FrameModal'];
    };

    return {
        service: new typed.ImageService(),
        appendedEvents,
        Modal: typed.Modal,
        FrameModal: typed.FrameModal,
    };
}

describe('viewer pagination and lookahead', () => {
    it('loads subsequent pages on demand, preserves order without duplicates, and stops fetching at the true end', async () => {
        const all = makePhotos('p', 9);
        const requests: string[] = [];
        const { service, appendedEvents } = createHarness(async (rawUrl) => {
            requests.push(rawUrl);
            const url = new URL(rawUrl);
            const cursor = url.searchParams.get('cursor');
            const start = cursor ? Number(cursor) : 0;
            const slice = all.slice(start, start + 3);
            const next = start + 3 < all.length ? String(start + 3) : null;
            return { photos: slice, hasMore: Boolean(next), nextCursor: next };
        });

        await service.fetchImages();
        expect(service.images.map((img) => img.id)).toEqual(['p-00', 'p-01', 'p-02']);
        expect(service.hasMore).toBe(true);
        expect(requests).toHaveLength(1);

        // At boundary of batch 1, peekAdjacentImage is null while hasMore is true,
        // and getAdjacentImage fetches batch 2 and advances to p-03.
        expect(service.peekAdjacentImage('p-02', 'next')).toBeNull();
        const fourth = await service.getAdjacentImage('p-02', 'next');
        expect(fourth?.id).toBe('p-03');
        expect(service.images.map((img) => img.id)).toEqual([
            'p-00',
            'p-01',
            'p-02',
            'p-03',
            'p-04',
            'p-05',
        ]);
        expect(appendedEvents).toEqual([3]);

        // Crossing batch 2 -> batch 3 loads the final page and flips hasMore to false.
        const seventh = await service.getAdjacentImage('p-05', 'next');
        expect(seventh?.id).toBe('p-06');
        expect(service.hasMore).toBe(false);
        expect(requests).toHaveLength(3);
        expect(appendedEvents).toEqual([3, 3]);

        // Once all photos are loaded, further navigation makes zero additional fetches.
        const wrapped = await service.getAdjacentImage('p-08', 'next');
        expect(wrapped?.id).toBe('p-00');
        expect(requests).toHaveLength(3);
        expect(new Set(service.images.map((img) => img.id)).size).toBe(9);
    });

    it('stops cleanly on a stalled cursor or empty trailing page without infinite loops', async () => {
        const firstBatch = makePhotos('s', 3);
        let calls = 0;
        const { service } = createHarness(async (rawUrl) => {
            calls += 1;
            const url = new URL(rawUrl);
            if (!url.searchParams.get('cursor')) {
                return { photos: firstBatch, hasMore: true, nextCursor: 'stuck' };
            }
            // Server misbehaves: returns empty page with same cursor and hasMore: true.
            return { photos: [], hasMore: true, nextCursor: 'stuck' };
        });

        await service.fetchImages();
        expect(service.hasMore).toBe(true);

        await service.loadMorePhotos();
        expect(service.hasMore).toBe(false);
        expect(service.nextCursor).toBeNull();
        expect(calls).toBe(2);

        // Subsequent calls do not hit the server again.
        await service.loadMorePhotos();
        expect(calls).toBe(2);
    });

    it('ignores stale in-flight loadMore responses after a filter change starts a new fetch', async () => {
        const unfiltered = makePhotos('u', 6);
        const japan = makePhotos('jp', 3);
        const staleGate = createDeferred();

        const { service } = createHarness(async (rawUrl) => {
            const url = new URL(rawUrl);
            const country = url.searchParams.get('country');
            const cursor = url.searchParams.get('cursor');
            if (country === 'Japan') {
                return { photos: japan, hasMore: false, nextCursor: null };
            }
            if (cursor === 'page2') {
                await staleGate.promise;
                return { photos: unfiltered.slice(3), hasMore: false, nextCursor: null };
            }
            return { photos: unfiltered.slice(0, 3), hasMore: true, nextCursor: 'page2' };
        });

        await service.fetchImages();
        const staleLoad = service.loadMorePhotos();
        await Promise.resolve();

        // User switches filter to Japan while page 2 of unfiltered is still in flight.
        await service.setCountryFilter('Japan');
        expect(service.images.map((img) => img.id)).toEqual(['jp-00', 'jp-01', 'jp-02']);

        // Release the stale unfiltered page 2; it must not pollute the Japan collection.
        staleGate.resolve();
        await staleLoad;
        expect(service.images.map((img) => img.id)).toEqual(['jp-00', 'jp-01', 'jp-02']);
        expect(service.hasMore).toBe(false);
    });

    it('proactively prefetches the next page when approaching the end and warms adjacent media on arrival', async () => {
        const all = makePhotos('a', 20);
        let pageCalls = 0;
        const { service, Modal } = createHarness(async (rawUrl) => {
            pageCalls += 1;
            const cursor = new URL(rawUrl).searchParams.get('cursor');
            const start = cursor ? Number(cursor) : 0;
            const slice = all.slice(start, start + 10);
            const next = start + 10 < all.length ? String(start + 10) : null;
            return { photos: slice, hasMore: Boolean(next), nextCursor: next };
        });

        await service.fetchImages();
        expect(pageCalls).toBe(1);

        const warmed: string[] = [];
        const modalStub = {
            isOpen: true,
            currentImageId: 'a-00',
            imageService: service,
            _prefetchAdjacentMedia(id: string) {
                warmed.push(id);
            },
        };

        // Far from the end (remaining = 9 > lookahead 6): should NOT fetch page 2 yet.
        Modal.prototype.ensurePaginationAhead.call(modalStub, 'a-00');
        await Promise.resolve();
        expect(pageCalls).toBe(1);

        // Within lookahead threshold (index 3 -> remaining = 6): fetches page 2 once and warms media.
        modalStub.currentImageId = 'a-03';
        Modal.prototype.ensurePaginationAhead.call(modalStub, 'a-03');
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(pageCalls).toBe(2);
        expect(service.images).toHaveLength(20);
        expect(service.hasMore).toBe(false);
        expect(warmed).toEqual(['a-03']);

        // Once hasMore is false, approaching the true end triggers zero extra fetches.
        modalStub.currentImageId = 'a-19';
        Modal.prototype.ensurePaginationAhead.call(modalStub, 'a-19');
        await Promise.resolve();
        expect(pageCalls).toBe(2);
    });

    it('FrameModal.settleGesture steps across an unloaded batch boundary when hasMore is true, and reverts cleanly on a single-photo collection', () => {
        const { FrameModal } = createHarness(async () => ({
            photos: [],
            hasMore: false,
            nextCursor: null,
        }));

        const stepped: Array<[number, number]> = [];
        let reverted = 0;

        const atBoundaryWithMore = {
            currentImageId: 'p-09',
            transit: { dir: 1, t: 0.45, image: null, span: 300, committed: false },
            imageService: { hasMore: true },
            peekAdjacentImage: () => null,
            step(dir: number, velocity: number) {
                stepped.push([dir, velocity]);
            },
            _revert() {
                reverted += 1;
            },
        };

        FrameModal.prototype.settleGesture.call(atBoundaryWithMore, {
            axis: 'x',
            pace: { vx: -0.6, vy: 0, at: performance.now() },
        });
        expect(stepped).toEqual([[1, 0]]);
        expect(reverted).toBe(0);

        const singlePhotoAtTrueEnd = {
            currentImageId: 'only-00',
            transit: { dir: 1, t: 0.45, image: null, span: 300, committed: false },
            imageService: { hasMore: false },
            peekAdjacentImage: () => null,
            step(dir: number, velocity: number) {
                stepped.push([dir, velocity]);
            },
            _revert() {
                reverted += 1;
            },
        };

        FrameModal.prototype.settleGesture.call(singlePhotoAtTrueEnd, {
            axis: 'x',
            pace: { vx: -0.6, vy: 0, at: performance.now() },
        });
        expect(stepped).toEqual([[1, 0]]);
        expect(reverted).toBe(1);
    });
});
