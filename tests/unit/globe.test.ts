import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');

type Vec3 = [number, number, number];
type Place = { key: string; lng: number; lat: number; count: number };
type Level = { clusters: { keys: string[] }[]; of: Int32Array; keys: string[] };
type MarkState = { dir: Vec3; kind: number; alpha: number };
type Mark = { keys: string[]; start: MarkState; end: MarkState };
type Moves = { marks: Mark[]; markOf: Int32Array };
type StyleLayer = {
    id: string;
    type: string;
    source?: string;
    minzoom?: number;
    layout?: Record<string, unknown>;
};
type Style = {
    glyphs?: string;
    sources: Record<string, { type: string; tiles?: string[]; maxzoom?: number }>;
    layers: StyleLayer[];
};
type Feature = { name: string; adm0a3: string };
type Lines = {
    features: { properties: { kind: string }; geometry: { coordinates: number[][][] } }[];
};

interface GlobeWindow {
    GlobeGl: {
        sphere(lng: number, lat: number, radius?: number): Vec3;
        lngLat(x: number, y: number, z: number): { lng: number; lat: number };
        invert(m: number[]): number[];
        occluded(camera: { position: Vec3 }, point: Vec3): boolean;
        surfaceLift(altitude: number): number;
        liftHeight(height: number, lift: number, altitude: number): number;
        SURFACE: { full: number; ground: number };
    };
    GlobeMap: {
        MAPLIBRE_VERSION: string;
        fitDistance(width: number, height: number, fov?: number): number;
        zoomForDistance(distance: number, height: number, lat: number): number;
        zoomForKmPerPx(kmPerPx: number, lat: number): number;
    };
    GlobeStyle: {
        build(options: { dpr: number; saveData: boolean; countries: object }): Style;
        soften(zoom: number): number;
        BANDS: { imagery: { in: number[] }; tiles: number };
    };
    GlobeMarkerLayer: {
        create(id: string): {
            setPlaces(places: Place[]): void;
            setFocus(photo: { lng: number; lat: number; key: string } | null): void;
            setHush(opacity: number): void;
            onAdd(map: unknown, gl: unknown): void;
            prerender(gl: unknown, args: { modelViewProjectionMatrix: number[] }): void;
            hits(x: number, y: number, radius: number): { keys: string[]; distance: number }[];
        };
        markerSize(altitude: number): number;
        clusterLevels(places: Place[]): Map<number, Level>;
        createClusterCache(places: Place[]): {
            placeCount: number;
            size: number;
            has(level: number): boolean;
            get(level: number): Level;
        };
        levelFor(altitude: number, current: number | null): number;
        retarget(previous: Moves | null, level: Level, t: number): Moves;
        drawnAt(mark: Mark, t: number): MarkState;
    };
    GlobeEarthLayer: {
        create(options: {
            id: string;
            image: Promise<unknown>;
            soften: (zoom: number) => number;
            base: number[];
        }): {
            ready: Promise<void>;
            onAdd(map: unknown, gl: unknown): void;
        };
    };
    GlobePulseLayer: {
        pulseFrame(elapsed: number, scale: number): { angle: number; opacity: number }[] | null;
    };
    countryBoundaries: {
        ensureLoaded(): Promise<unknown>;
        findCountry(lon: number, lat: number): Feature | null;
        countryFeatureKey(feature: Feature | null): string;
        outline(feature: Feature | null): { features: { geometry: { type: string } }[] };
        lines: Lines;
    };
    Spring: {
        ramp(from: number, to: number, t: number): number;
        run(options: {
            from: number;
            to: number;
            velocity?: number;
            speed?: number;
            onFrame: (value: number) => void;
        }): { stop(): void; done: Promise<boolean> };
    };
}

function loadGlobe(): GlobeWindow {
    const window = {} as GlobeWindow;
    const fetch = async (url: string) => ({
        ok: true,
        json: async () => JSON.parse(readFileSync(join(repoRoot, 'public', url), 'utf8')),
    });
    for (const file of [
        'spring.js',
        'locationModel.js',
        'globeGl.js',
        'countryBoundaries.js',
        'globeStyle.js',
        'globeEarthLayer.js',
        'globePulseLayer.js',
        'globeMarkerLayer.js',
        'globeMap.js',
    ]) {
        new Function('window', 'fetch', 'module', readFileSync(join(repoRoot, 'js', file), 'utf8'))(
            window,
            fetch,
            undefined,
        );
    }
    return window;
}

const globe = loadGlobe();
const R_KM = 6371.0088;

describe('globe geometry', () => {
    it('round-trips longitude and latitude through the sphere', () => {
        for (const [lng, lat] of [
            [0, 0],
            [12.5, 42.5],
            [-51, 69.2],
            [179.5, -85],
        ] as const) {
            const back = globe.GlobeGl.lngLat(...globe.GlobeGl.sphere(lng, lat));
            expect(back.lng).toBeCloseTo(lng, 9);
            expect(back.lat).toBeCloseTo(lat, 9);
        }
    });

    it('inverts a matrix', () => {
        const m = [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 1, 2, 3, 1];
        const inv = globe.GlobeGl.invert(m);
        const product = Array.from({ length: 16 }, (_, i) => {
            const row = i % 4;
            const col = Math.floor(i / 4);
            return [0, 1, 2, 3].reduce(
                (sum, k) => sum + (m[k * 4 + row] ?? 0) * (inv[col * 4 + k] ?? 0),
                0,
            );
        });
        expect(product.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([
            1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
        ]);
    });

    it('hides points on the far side of the globe', () => {
        const camera = { position: [0, 0, 3] as Vec3 };
        expect(globe.GlobeGl.occluded(camera, [0, 0, 1.0025])).toBe(false);
        expect(globe.GlobeGl.occluded(camera, [0, 0, -1.0025])).toBe(true);
        expect(globe.GlobeGl.occluded(camera, globe.GlobeGl.sphere(60, 0, 1.0025))).toBe(false);
    });
});

describe('globe camera', () => {
    it('frames a portrait phone farther back than a square view', () => {
        const phone = globe.GlobeMap.fitDistance(390, 844);
        const square = globe.GlobeMap.fitDistance(800, 800);
        expect(phone).toBeGreaterThan(square + 1.5);
        expect(phone).toBeLessThanOrEqual(8);
        expect(square).toBeGreaterThanOrEqual(2.6);
    });

    it('matches the old 45° camera: distance and ground scale agree on one zoom', () => {
        const height = 800;
        const focal = height / 2 / Math.tan((22.5 * Math.PI) / 180);
        for (const [distance, lat] of [
            [3.09, 0],
            [1.5, 42.5],
            [1.05, 69.2],
        ] as const) {
            const kmPerPx = ((distance - 1) * R_KM) / focal;
            expect(globe.GlobeMap.zoomForDistance(distance, height, lat)).toBeCloseTo(
                globe.GlobeMap.zoomForKmPerPx(kmPerPx, lat),
                3,
            );
        }
    });

    it('loads the MapLibre build that is installed', () => {
        const installed = JSON.parse(
            readFileSync(join(repoRoot, 'node_modules/maplibre-gl/package.json'), 'utf8'),
        );
        expect(globe.GlobeMap.MAPLIBRE_VERSION).toBe(installed.version);
    });
});

describe('globe style', () => {
    const countries = { type: 'FeatureCollection', features: [] };

    it('fetches no tile below the imagery band', () => {
        const style = globe.GlobeStyle.build({ dpr: 2, saveData: false, countries });
        const tiled = style.layers.filter(
            (layer) => layer.source && style.sources[layer.source]?.tiles,
        );
        expect(tiled.length).toBeGreaterThan(5);
        for (const layer of tiled) {
            expect(layer.minzoom, layer.id).toBeGreaterThanOrEqual(
                globe.GlobeStyle.BANDS.imagery.in[0] ?? 0,
            );
        }
    });

    it('drops every tiled source when the browser asks to save data', () => {
        const style = globe.GlobeStyle.build({ dpr: 1, saveData: true, countries });
        expect(Object.values(style.sources).some((source) => source.tiles)).toBe(false);
        expect(style.layers.every((layer) => !layer.source || style.sources[layer.source])).toBe(
            true,
        );
        expect(style.layers.map((layer) => layer.id)).toContain('countries-coast');
    });

    it('keeps layer ids unique and their sources defined', () => {
        const style = globe.GlobeStyle.build({ dpr: 1, saveData: false, countries });
        const ids = style.layers.map((layer) => layer.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(style.layers.every((layer) => !layer.source || style.sources[layer.source])).toBe(
            true,
        );
    });

    it('softens the photo only once the tiles carry the detail', () => {
        expect(globe.GlobeStyle.soften(2)).toBe(0);
        expect(globe.GlobeStyle.soften(globe.GlobeStyle.BANDS.tiles)).toBe(0);
        expect(globe.GlobeStyle.soften(12)).toBeCloseTo(0.35);
    });

    it('caps the countries GeoJSON source at maxzoom 5', () => {
        const style = globe.GlobeStyle.build({ dpr: 2, saveData: false, countries });
        expect(style.sources.countries?.maxzoom).toBe(5);
    });

    it('omits remote glyphs and renders all map symbol layers with Jost', () => {
        const style = globe.GlobeStyle.build({ dpr: 2, saveData: false, countries });
        expect(style.glyphs).toBeUndefined();
        const symbols = style.layers.filter((layer) => layer.type === 'symbol');
        expect(symbols.length).toBeGreaterThan(0);
        for (const layer of symbols) {
            expect(layer.layout?.['text-font'], layer.id).toEqual(['Jost']);
        }
    });
});

describe('globe markers and pulses', () => {
    const { GlobeGl, GlobeMarkerLayer } = globe;
    const place = (key: string, lng: number, lat: number, count = 1): Place => ({
        key,
        lng,
        lat,
        count,
    });
    const places = [
        place('rome', 12.5, 41.9, 3),
        place('florence', 11.25, 43.77),
        place('tivoli', 12.8, 41.96),
        place('nuuk', -51.7, 64.18),
    ];
    const levels = GlobeMarkerLayer.clusterLevels(places);
    const groupsAt = (altitude: number) =>
        levels.get(GlobeMarkerLayer.levelFor(altitude, null))?.clusters.map((c) => c.keys);

    it('holds the old marker size at the fit view and a constant pixel size closer in', () => {
        expect(GlobeMarkerLayer.markerSize(2.09)).toBeCloseTo(0.06);
        expect(GlobeMarkerLayer.markerSize(0.8) / 0.8).toBeCloseTo(
            GlobeMarkerLayer.markerSize(0.01) / 0.01,
        );
    });

    it('keeps full height in the far view and eases onto the surface close in', () => {
        expect(GlobeGl.surfaceLift(2.09)).toBe(1);
        expect(GlobeGl.surfaceLift(GlobeGl.SURFACE.full)).toBe(1);
        expect(GlobeGl.surfaceLift(GlobeGl.SURFACE.ground)).toBe(0);
        const sweep = Array.from({ length: 60 }, (_, i) => GlobeGl.surfaceLift(0.3 * 0.95 ** i));
        expect(sweep.every((lift, i) => i === 0 || lift <= (sweep[i - 1] ?? 1))).toBe(true);
        const steps = sweep.slice(1).map((lift, i) => (sweep[i] ?? 0) - lift);
        expect(Math.max(...steps)).toBeLessThan(0.08);
    });

    it('never lifts anything to the camera and leaves far-view overlays alone', () => {
        expect(GlobeGl.liftHeight(0.3025, 1, 1.6)).toBe(0.3025);
        for (const altitude of [0.0008, 0.005, 0.02, 0.05, 0.2, 0.5, 1.6]) {
            const lift = GlobeGl.surfaceLift(altitude);
            for (const height of [0, 0.0025, 0.01, 0.1, 0.3025]) {
                const lifted = GlobeGl.liftHeight(height, lift, altitude);
                expect(lifted).toBeGreaterThanOrEqual(0);
                expect(lifted).toBeLessThanOrEqual(altitude / 2);
            }
        }
        expect(GlobeGl.liftHeight(0.0025, GlobeGl.surfaceLift(0.01), 0.01)).toBe(0);
    });

    it('merges nearby places far out and splits them closer in', () => {
        expect(groupsAt(2.09)).toEqual([['rome', 'tivoli', 'florence'], ['nuuk']]);
        expect(groupsAt(0.2)).toEqual([['rome', 'tivoli'], ['florence'], ['nuuk']]);
        expect(groupsAt(0.002)).toEqual([['rome'], ['florence'], ['nuuk'], ['tivoli']]);
    });

    it('only merges whole clusters as the camera pulls back', () => {
        const sorted = [...levels.keys()].sort((a, b) => a - b);
        for (const [coarse, fine] of sorted
            .slice(0, -1)
            .map((level, i) => [level, sorted[i + 1]])) {
            const outer = levels.get(coarse as number) as Level;
            const inner = levels.get(fine as number) as Level;
            for (const cluster of inner.clusters) {
                const parents = new Set(
                    cluster.keys.map((key) => outer.of[outer.keys.indexOf(key)]),
                );
                expect(parents.size).toBe(1);
            }
        }
    });

    it('holds a level until the camera is clearly past its edge', () => {
        const level = GlobeMarkerLayer.levelFor(0.1, null);
        const edge = 2 ** -((level + 1) * 0.25);
        expect(GlobeMarkerLayer.levelFor(edge * 0.97, level)).toBe(level);
        expect(GlobeMarkerLayer.levelFor(edge * 0.97, null)).toBe(level + 1);
        expect(GlobeMarkerLayer.levelFor(edge * 0.93, level)).toBe(level + 1);
    });

    it('slides marks between clusters and fades the extras', () => {
        const far = levels.get(GlobeMarkerLayer.levelFor(2.09, null)) as Level;
        const near = levels.get(GlobeMarkerLayer.levelFor(0.002, null)) as Level;
        const visible = (moves: Moves, t: number) =>
            moves.marks.filter((mark) => GlobeMarkerLayer.drawnAt(mark, t).alpha > 0).length;
        const still = GlobeMarkerLayer.retarget(null, far, 0);
        const split = GlobeMarkerLayer.retarget(still, near, 1);
        expect(split.marks.map((mark) => mark.keys)).toEqual([
            ['rome'],
            ['florence'],
            ['tivoli'],
            ['nuuk'],
        ]);
        expect([visible(split, 0), visible(split, 1)]).toEqual([2, 4]);
        const merge = GlobeMarkerLayer.retarget(GlobeMarkerLayer.retarget(null, near, 0), far, 1);
        expect([visible(merge, 0), visible(merge, 1)]).toEqual([4, 2]);
        expect(GlobeMarkerLayer.drawnAt(merge.marks[2] as Mark, 1).dir).toEqual(
            GlobeMarkerLayer.drawnAt(merge.marks[0] as Mark, 1).dir,
        );
    });

    it('starts a new move from wherever an interrupted one left the marks', () => {
        const far = levels.get(GlobeMarkerLayer.levelFor(2.09, null)) as Level;
        const near = levels.get(GlobeMarkerLayer.levelFor(0.002, null)) as Level;
        const split = GlobeMarkerLayer.retarget(GlobeMarkerLayer.retarget(null, far, 0), near, 1);
        const back = GlobeMarkerLayer.retarget(split, far, 0.4);
        split.marks.forEach((mark, index) => {
            const now = GlobeMarkerLayer.drawnAt(mark, 0.4);
            const next = GlobeMarkerLayer.drawnAt(back.marks[index] as Mark, 0);
            for (const [axis, v] of next.dir.entries()) {
                expect(v).toBeCloseTo(now.dir[axis] ?? 0, 12);
            }
            expect(next.alpha).toBeCloseTo(now.alpha, 12);
        });
    });

    it('runs the click pulse for three staggered rings, then stops', () => {
        expect(globe.GlobePulseLayer.pulseFrame(0, 1)).toEqual([]);
        const mid = globe.GlobePulseLayer.pulseFrame(300, 1) ?? [];
        expect(mid.length).toBe(3);
        expect(mid[0]?.angle).toBeGreaterThan(mid[2]?.angle ?? 0);
        expect(globe.GlobePulseLayer.pulseFrame(2000, 1)).toBeNull();
    });

    it('builds cluster levels lazily per altitude and caches repeats', () => {
        const cache = GlobeMarkerLayer.createClusterCache(places);
        expect(cache.size).toBe(0);

        const farLevel = GlobeMarkerLayer.levelFor(2.09, null);
        const far = cache.get(farLevel);
        expect(cache.size).toBe(1);
        expect(far.clusters.map((c) => [...c.keys].sort())).toEqual([
            ['florence', 'rome', 'tivoli'],
            ['nuuk'],
        ]);
        expect(cache.get(farLevel)).toBe(far);
        expect(cache.size).toBe(1);

        const midLevel = GlobeMarkerLayer.levelFor(0.2, null);
        const mid = cache.get(midLevel);
        expect(cache.size).toBe(2);
        expect(mid.clusters.map((c) => [...c.keys].sort())).toEqual([
            ['rome', 'tivoli'],
            ['florence'],
            ['nuuk'],
        ]);

        const nearLevel = GlobeMarkerLayer.levelFor(0.002, null);
        const near = cache.get(nearLevel);
        expect(cache.size).toBe(3);
        expect(near.clusters.map((c) => c.keys).sort()).toEqual([
            ['florence'],
            ['nuuk'],
            ['rome'],
            ['tivoli'],
        ]);
    });

    it('preserves monotonic cluster nesting across arbitrary lazy zoom order', () => {
        const many: Place[] = Array.from({ length: 24 }, (_, i) => ({
            key: `p${i}`,
            lng: 10 + (i % 6) * 0.45 + Math.floor(i / 6) * 0.12,
            lat: 40 + Math.floor(i / 6) * 0.55 + (i % 3) * 0.08,
            count: (i % 5) + 1,
        }));
        const cache = GlobeMarkerLayer.createClusterCache(many);
        const queried = [-4, 16, 4, -10, 10, 0, 28, 6];
        for (const level of queried) {
            cache.get(level);
        }
        expect(cache.size).toBe(queried.length);
        const sorted = [...queried].sort((a, b) => a - b);
        for (let i = 0; i < sorted.length - 1; i += 1) {
            const outer = cache.get(sorted[i] as number);
            const inner = cache.get(sorted[i + 1] as number);
            for (const cluster of inner.clusters) {
                const parents = new Set(
                    cluster.keys.map((key) => outer.of[outer.keys.indexOf(key)]),
                );
                expect(parents.size).toBe(1);
            }
        }
    });
});

describe('globe load parallelization and earth upload', () => {
    it('starts locations, countries, MapLibre, and earth image in parallel inside _createGlobe', async () => {
        const started: string[] = [];
        let resolveCountries!: (value: { lines: object }) => void;
        let resolveMapLibre!: () => void;
        let resolveLocations!: () => void;
        const countriesPromise = new Promise<{ lines: object }>((resolve) => {
            resolveCountries = resolve;
        });
        const mapLibrePromise = new Promise<void>((resolve) => {
            resolveMapLibre = resolve;
        });
        const locationsPromise = new Promise<void>((resolve) => {
            resolveLocations = resolve;
        });

        const sandbox = {
            countryBoundaries: {
                ensureLoaded: () => {
                    started.push('countries');
                    return countriesPromise;
                },
            },
            GlobeMap: {
                load: () => {
                    started.push('maplibre');
                    return mapLibrePromise;
                },
                create: async () => ({
                    setPlaces: () => {
                        started.push('setPlaces');
                    },
                }),
            },
            earthImage: {
                load: () => {
                    started.push('earth');
                    return Promise.resolve({});
                },
            },
        };

        const explorerWindow = Object.assign(Object.create(null), sandbox) as {
            GlobeExplorer: { prototype: { _createGlobe(): Promise<unknown> } };
        };
        new Function('window', readFileSync(join(repoRoot, 'js/globeExplorer.js'), 'utf8'))(
            explorerWindow,
        );

        const fakeExplorer = {
            sceneContainer: {},
            locations: [],
            globeMap: null,
            _fetchLocations: () => {
                started.push('locations');
                return locationsPromise;
            },
            _places: () => [],
            _onGlobeTap: () => {},
            _onGlobeHover: () => {},
        };

        const creating = explorerWindow.GlobeExplorer.prototype._createGlobe.call(fakeExplorer);
        expect(started).toEqual(['locations', 'earth', 'countries', 'maplibre']);

        resolveCountries({ lines: {} });
        resolveMapLibre();
        resolveLocations();
        await creating;
        expect(started).toContain('setPlaces');
    });

    it('uploads a pre-decoded earth image immediately inside onAdd before render', async () => {
        const fakeImage = { naturalWidth: 2048, naturalHeight: 1024 };
        const layer = globe.GlobeEarthLayer.create({
            id: 'earth',
            image: Promise.resolve(fakeImage),
            soften: () => 0,
            base: [0.2, 0.2, 0.2],
        });
        await layer.ready;

        let texUploads = 0;
        let mipmaps = 0;
        const fakeGl = {
            VERTEX_SHADER: 1,
            FRAGMENT_SHADER: 2,
            COMPILE_STATUS: 3,
            LINK_STATUS: 4,
            ARRAY_BUFFER: 5,
            STATIC_DRAW: 6,
            TEXTURE_2D: 7,
            UNPACK_FLIP_Y_WEBGL: 8,
            UNPACK_PREMULTIPLY_ALPHA_WEBGL: 9,
            RGBA: 10,
            UNSIGNED_BYTE: 11,
            TEXTURE_MIN_FILTER: 12,
            LINEAR_MIPMAP_LINEAR: 13,
            TEXTURE_MAG_FILTER: 14,
            LINEAR: 15,
            TEXTURE_WRAP_S: 16,
            REPEAT: 17,
            TEXTURE_WRAP_T: 18,
            CLAMP_TO_EDGE: 19,
            createProgram: () => ({}),
            createShader: () => ({}),
            shaderSource: () => {},
            compileShader: () => {},
            getShaderParameter: () => true,
            attachShader: () => {},
            linkProgram: () => {},
            deleteShader: () => {},
            getProgramParameter: () => true,
            getAttribLocation: () => 0,
            getUniformLocation: () => ({}),
            getExtension: () => null,
            createBuffer: () => ({}),
            bindBuffer: () => {},
            bufferData: () => {},
            createTexture: () => ({ id: 'earth-tex' }),
            bindTexture: () => {},
            pixelStorei: () => {},
            texImage2D: () => {
                texUploads += 1;
            },
            generateMipmap: () => {
                mipmaps += 1;
            },
            texParameteri: () => {},
        };

        layer.onAdd({ triggerRepaint: () => {} }, fakeGl);
        expect(texUploads).toBe(1);
        expect(mipmaps).toBe(1);
    });
});

describe('country boundaries', () => {
    const boundaries = globe.countryBoundaries;
    beforeAll(() => boundaries.ensureLoaded());

    it('finds the country under a point, across the antimeridian, and nothing at sea', () => {
        expect(boundaries.findCountry(12.5, 42.5)?.name).toBe('Italy');
        expect(boundaries.findCountry(-42, 72)?.name).toBe('Greenland');
        expect(boundaries.findCountry(2.35, 48.86)?.adm0a3).toBe('FRA');
        expect(boundaries.findCountry(178, 65)?.name).toBe('Russia');
        expect(boundaries.findCountry(-182, 65)?.name).toBe('Russia');
        expect(boundaries.findCountry(-28, 37.5)).toBeNull();
    });

    it('splits coast from shared borders', () => {
        const kinds = Object.fromEntries(
            boundaries.lines.features.map((feature) => [
                feature.properties.kind,
                feature.geometry.coordinates.length,
            ]),
        );
        expect(kinds.coast).toBeGreaterThan(100);
        expect(kinds.border).toBeGreaterThan(100);
    });

    it('outlines one country for the hover ink', () => {
        const italy = boundaries.findCountry(12.5, 42.5);
        expect(boundaries.countryFeatureKey(italy)).toBe('ITA');
        expect(boundaries.outline(italy).features[0]?.geometry.type).toBe('MultiLineString');
        expect(boundaries.outline(null).features).toEqual([]);
    });
});

describe('spring helpers', () => {
    it('clamps ramp between 0 and 1 across its window', () => {
        expect(globe.Spring.ramp(0.2, 0.8, 0.1)).toBe(0);
        expect(globe.Spring.ramp(0.2, 0.8, 0.5)).toBeCloseTo(0.5, 6);
        expect(globe.Spring.ramp(0.2, 0.8, 0.9)).toBe(1);
    });

    it('settles synchronously when already at rest', async () => {
        const frames: number[] = [];
        const run = globe.Spring.run({
            from: 1,
            to: 1,
            velocity: 0,
            onFrame: (value) => frames.push(value),
        });
        expect(await run.done).toBe(true);
        expect(frames).toEqual([1]);
    });
});

describe('globe horizon overlay close lifecycle', () => {
    it('does not deactivate the globe or abort an active turn while the stage is still raised', () => {
        const explorerWindow = {} as {
            GlobeExplorer: new () => unknown;
            GlobeHorizon: { prototype: { _onOverlayClosed(): void } };
        };
        new Function(
            'window',
            `${readFileSync(join(repoRoot, 'js/globeExplorer.js'), 'utf8')}\n${readFileSync(join(repoRoot, 'js/globeHorizon.js'), 'utf8')}`,
        )(explorerWindow);

        const activeCalls: boolean[] = [];
        const cleared: string[] = [];
        const fakeHorizon = {
            stage: 1,
            globeMap: {
                setActive(active: boolean) {
                    activeCalls.push(active);
                },
            },
            _setMarkerHover(keys: string[]) {
                cleared.push(`hover:${keys.length}`);
            },
            _setCountryHover(feature: unknown) {
                cleared.push(`country:${String(feature)}`);
            },
            _hideIntersectPicker() {
                cleared.push('picker');
            },
            _hidePickConfirm() {
                cleared.push('confirm');
            },
        };

        explorerWindow.GlobeHorizon.prototype._onOverlayClosed.call(fakeHorizon);
        expect(cleared).toEqual(['hover:0', 'country:null', 'picker', 'confirm']);
        expect(activeCalls).toEqual([]);

        fakeHorizon.stage = 0;
        explorerWindow.GlobeHorizon.prototype._onOverlayClosed.call(fakeHorizon);
        expect(activeCalls).toEqual([false]);
    });
});

describe('globe photo pointer focus and stage-1 horizontal swipe label stability', () => {
    it('draws a larger focused pointer mark and hushes non-focused marks until focus clears', () => {
        const bufferUploads: Float32Array[] = [];
        const fakeGl = {
            VERTEX_SHADER: 1,
            FRAGMENT_SHADER: 2,
            COMPILE_STATUS: 3,
            LINK_STATUS: 4,
            ARRAY_BUFFER: 5,
            DYNAMIC_DRAW: 6,
            TEXTURE_2D: 7,
            UNPACK_FLIP_Y_WEBGL: 8,
            UNPACK_PREMULTIPLY_ALPHA_WEBGL: 9,
            RGBA: 10,
            UNSIGNED_BYTE: 11,
            TEXTURE_MIN_FILTER: 12,
            TEXTURE_MAG_FILTER: 13,
            LINEAR: 14,
            TEXTURE_WRAP_S: 15,
            TEXTURE_WRAP_T: 16,
            CLAMP_TO_EDGE: 17,
            BLEND: 18,
            ONE: 19,
            ONE_MINUS_SRC_ALPHA: 20,
            DEPTH_TEST: 21,
            CULL_FACE: 22,
            TRIANGLES: 23,
            FLOAT: 24,
            createProgram: () => ({}),
            createShader: () => ({}),
            shaderSource: () => {},
            compileShader: () => {},
            getShaderParameter: () => true,
            attachShader: () => {},
            linkProgram: () => {},
            deleteShader: () => {},
            getProgramParameter: () => true,
            getAttribLocation: () => 0,
            getUniformLocation: () => ({}),
            createBuffer: () => ({}),
            bindBuffer: () => {},
            bufferData: (_target: number, data: Float32Array) => {
                bufferUploads.push(new Float32Array(data));
            },
            createTexture: () => ({}),
            bindTexture: () => {},
            pixelStorei: () => {},
            texImage2D: () => {},
            texParameteri: () => {},
            useProgram: () => {},
            uniformMatrix4fv: () => {},
            uniform3fv: () => {},
            activeTexture: () => {},
            uniform1i: () => {},
            enable: () => {},
            blendFunc: () => {},
            disable: () => {},
            enableVertexAttribArray: () => {},
            vertexAttribPointer: () => {},
            drawArrays: () => {},
            disableVertexAttribArray: () => {},
            getExtension: () => null,
        };
        const fakeCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({
                lineCap: '',
                strokeStyle: '',
                fillStyle: '',
                lineWidth: 0,
                beginPath: () => {},
                arc: () => {},
                stroke: () => {},
                fill: () => {},
            }),
        };
        const prevDoc = (globalThis as { document?: unknown }).document;
        (globalThis as { document?: unknown }).document = {
            createElement: () => fakeCanvas,
        };
        try {
            const layer = globe.GlobeMarkerLayer.create('markers') as ReturnType<
                GlobeWindow['GlobeMarkerLayer']['create']
            > & {
                render(gl: unknown, args: { modelViewProjectionMatrix: number[] }): void;
            };
            const map = {
                triggerRepaint: () => {},
                getCanvas: () => ({ clientWidth: 390, clientHeight: 844 }),
            };
            layer.onAdd(map, fakeGl);
            layer.setPlaces([
                { key: 'rome', lng: 12.5, lat: 41.9, count: 1 },
                { key: 'nuuk', lng: -51.7, lat: 64.18, count: 1 },
            ]);
            // Perspective-like matrix placing camera at [0, 0, 3] looking at the origin.
            const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, 2, 3];

            layer.setFocus({ lng: 12.5, lat: 41.9, key: 'rome' });
            layer.setHush(0.4);
            layer.prerender(fakeGl, { modelViewProjectionMatrix: matrix });
            layer.render(fakeGl, { modelViewProjectionMatrix: matrix });

            const focusedVerts = bufferUploads.at(-1) as Float32Array;
            // 2 quads * 6 vertices * 8 floats = 96 floats (nuuk hushed + rome focused, no duplicate rome)
            expect(focusedVerts.length).toBe(2 * 6 * 8);
            const firstQuadAlpha = focusedVerts[7];
            const focusQuadAlpha = focusedVerts[6 * 8 + 7];
            expect(firstQuadAlpha).toBeCloseTo(0.4, 5);
            expect(focusQuadAlpha).toBeCloseTo(1, 5);

            // Clearing focus restores full alpha on all marks
            layer.setFocus(null);
            layer.prerender(fakeGl, { modelViewProjectionMatrix: matrix });
            layer.render(fakeGl, { modelViewProjectionMatrix: matrix });
            const unfocusedVerts = bufferUploads.at(-1) as Float32Array;
            expect(unfocusedVerts.length).toBe(2 * 6 * 8);
            expect(unfocusedVerts[7]).toBeCloseTo(1, 5);
            expect(unfocusedVerts[6 * 8 + 7]).toBeCloseTo(1, 5);
        } finally {
            (globalThis as { document?: unknown }).document = prevDoc;
        }
    });

    it('keeps the globe place label stable on same-location swipes and transitions promptly when the label changes', () => {
        const win = {
            Spring: globe.Spring,
        } as unknown as {
            Spring: GlobeWindow['Spring'];
            GlobeExplorer: new () => unknown;
            GlobeHorizon: {
                LABEL_SWAP: { duration: number; rollingDelay: number; startOpacity: number };
                placeOf(
                    source: { latitude?: number; longitude?: number } | null,
                    label?: string,
                ): { lat: number; lng: number; label: string } | null;
                prototype: {
                    show(image: Record<string, unknown>): void;
                    fadeName(opacity: number): void;
                    _animatePlaceLabel(rolling: boolean, hadLabel: boolean): void;
                    _cancelLabelAnimation(): void;
                    _label(): void;
                    forgetTitle(): void;
                    _syncFocus(): void;
                };
            };
        };
        new Function(
            'window',
            `${readFileSync(join(repoRoot, 'js/globeExplorer.js'), 'utf8')}\n${readFileSync(join(repoRoot, 'js/globeHorizon.js'), 'utf8')}`,
        )(win);

        const animations: Array<{
            keyframes: Array<{ opacity?: number }>;
            options: { duration: number; delay: number };
        }> = [];
        const props = new Map<string, string>();
        const fakeHorizon = {
            stage: 1,
            p: 1,
            place: { lat: 47.61, lng: -122.03, label: 'Sammamish, Washington' },
            title: null,
            rolling: false,
            _nameFade: 1,
            _labelAnimation: null,
            globeMap: { markers: { setFocus: () => {} } },
            imageService: { getImageById: () => null },
            modal: {
                currentImageId: 'p1',
                modal: { classList: { toggle: () => {} } },
                formatLocationWithState: (img: { location: string; state: string }) =>
                    `${img.location}, ${img.state}`,
                prefersReducedMotion: () => false,
            },
            placeLabel: {
                textContent: 'Sammamish, Washington',
                style: {
                    opacity: '1',
                    setProperty: (k: string, v: string) => props.set(k, v),
                },
                animate: (
                    keyframes: Array<{ opacity?: number }>,
                    options: { duration: number; delay: number },
                ) => {
                    animations.push({ keyframes, options });
                    return { cancel: () => {}, onfinish: null, oncancel: null };
                },
            },
            _paint: () => {},
            _aim: () => Promise.resolve(),
            _label: win.GlobeHorizon.prototype._label,
            _syncFocus: win.GlobeHorizon.prototype._syncFocus,
            forgetTitle: win.GlobeHorizon.prototype.forgetTitle,
            fadeName: win.GlobeHorizon.prototype.fadeName,
            _animatePlaceLabel: win.GlobeHorizon.prototype._animatePlaceLabel,
            _cancelLabelAnimation: win.GlobeHorizon.prototype._cancelLabelAnimation,
        };

        // Swipe to another photo with the exact same display label (even slightly different coords):
        // label must NOT blink, hide, or start an opacity fade animation.
        win.GlobeHorizon.prototype.show.call(fakeHorizon, {
            latitude: 47.62,
            longitude: -122.04,
            location: 'Sammamish',
            state: 'Washington',
        });
        expect(animations).toEqual([]);
        expect(fakeHorizon.placeLabel.textContent).toBe('Sammamish, Washington');
        expect(fakeHorizon.placeLabel.style.opacity).toBe('1');

        // Swipe to a photo with a different display label:
        // transitions promptly with a subtle, non-zero dip and short delay.
        win.GlobeHorizon.prototype.show.call(fakeHorizon, {
            latitude: 35.66,
            longitude: 139.7,
            location: 'Shibuya',
            state: 'Tokyo',
        });
        expect(animations).toHaveLength(1);
        expect(fakeHorizon.placeLabel.textContent).toBe('Shibuya, Tokyo');
        expect(animations[0]?.options.delay).toBeLessThanOrEqual(100);
        expect(animations[0]?.options.duration).toBeLessThanOrEqual(200);
        expect(animations[0]?.keyframes[0]?.opacity).toBeGreaterThan(0);
    });

    it('FrameModal._paint skips globe label dimming when swiping to a photo with the same place label', () => {
        const win: Record<string, unknown> = {
            Spring: globe.Spring,
            matchMedia: () => ({ matches: false }),
        };
        new Function('window', readFileSync(join(repoRoot, 'js/modal.js'), 'utf8'))(win);
        new Function('window', 'Modal', readFileSync(join(repoRoot, 'js/frameModal.js'), 'utf8'))(
            win,
            win.Modal,
        );
        const FrameModal = win.FrameModal as {
            prototype: { _paint(t: number): void };
        };

        const makeNode = () => ({ style: { transform: '', opacity: '' } });
        const fades: number[] = [];
        const modal = {
            transit: {
                dir: 1,
                t: 0,
                committed: false,
                samePlace: true,
                leave: { node: makeNode(), veil: null },
                enter: { node: makeNode(), veil: makeNode() },
            },
            modalDetails: { style: { opacity: '' } },
            horizon: {
                fadeName(opacity: number) {
                    fades.push(opacity);
                },
            },
        };

        FrameModal.prototype._paint.call(modal, 0.5);
        expect(fades).toEqual([]);

        modal.transit.samePlace = false;
        FrameModal.prototype._paint.call(modal, 0.5);
        expect(fades).toHaveLength(1);
        expect(fades[0]).toBeGreaterThanOrEqual(0.35);
        expect(fades[0]).toBeLessThan(1);
    });
});
