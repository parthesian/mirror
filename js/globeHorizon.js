/**
 * One globe that is always just out of view, under the gallery and under a photo.
 *
 * `p` is the continuous position: 0 rest, 1 peek, 2 full. A finger or a spring
 * moves it, and everything on screen is a function of it. A photo raises the
 * globe with an upward swipe. The gallery scrolls that way, so there a swipe to
 * the left rolls it in, and the globe turns to whatever is scrolled into view.
 *
 * Two choices are open in this prototype:
 *   ?globe=under    the globe stops halfway, under the photos, then fills the screen
 *   ?globe=pin      no stop halfway: the photos shrink to prints on the globe
 *   ?rest=hidden    nothing shows at rest, and a place name brings the globe
 *   ?rest=horizon   a shallow curve of the globe stays along the edge
 */
class GlobeHorizon extends GlobeExplorer {
    constructor(imageService, modal) {
        super(imageService);
        this.modal = modal;
        this.root = document.getElementById('globe-stage');
        this.room = document.getElementById('globe-room');
        this.globe = document.getElementById('globe-body');
        this.reticle = document.getElementById('globe-reticle');
        this.placeLabel = document.getElementById('globe-place');
        this.lip = document.getElementById('globe-lip');
        this.grip = document.getElementById('globe-grip');
        this.printLayer = document.getElementById('globe-prints');
        this.pin = document.getElementById('globe-pin');
        this.pinLabel = document.getElementById('globe-pin-place');
        this.lipLabel = document.getElementById('globe-lip-place');
        /** @type {{ print: GlobePrint, place: object, look: object }[]} */
        this.prints = [];
        this.gathered = false;
        this.options = GlobeHorizon.fromSearch(window.location.search);
        this.context = 'gallery';
        this.stage = 0;
        this.p = 0;
        /** @type {{ lat: number, lng: number, label: string } | null} */
        this.place = null;
        this.pull = null;
        this.spring = null;
        this.contextTimer = 0;
        this.hintTimer = 0;
        modal.horizon = this;
        this.measure();
        this._bindPulls();
        this._bindTaps();
        this._bindGallery();
        window.addEventListener('resize', () => this.measure(), { passive: true });
        if (window.matchMedia('(pointer: coarse)').matches) {
            window.addEventListener('load', () => this.warm(2200), { once: true });
        }
    }

    // ── options ──

    static fromSearch(search) {
        const asked = new URLSearchParams(search);
        return Object.fromEntries(Object.entries(GlobeHorizon.OPTIONS).map(([key, values]) => [
            key,
            values.includes(asked.get(key)) ? asked.get(key) : values[0]
        ]));
    }

    /** @param {{ globe?: 'under' | 'pin', rest?: 'hidden' | 'horizon' }} changes */
    configure(changes) {
        this.land();
        this.options = { ...this.options, ...changes };
        this.measure();
        this.modal.onViewportChange();
        void this._nod();
    }

    /** One movement from rest to full, with no stop between. */
    get direct() {
        return this.options.globe === 'pin';
    }

    /** The open photo travels onto the globe. */
    get pins() {
        return this.direct && this.context === 'photo';
    }

    // ── geometry ──

    /** Three discs per context, in px. `lead` is how far off centre the place sits, as a share of the radius. */
    measure() {
        const width = this.root.clientWidth;
        const height = this.root.clientHeight;
        if (!width || !height) return;
        const distance = window.GlobeMap.fitDistance(width, height);
        const focal = height / 2 / Math.tan(Math.PI / 8);
        const full = { cx: width / 2, cy: height / 2, r: focal / Math.sqrt(distance ** 2 - 1), lead: 0 };
        const photo = this.context === 'photo';
        this.view = { width, height, distance, radius: full.r };
        this.depth = Math.min(46, Math.max(24, height * 0.054));
        document.body.style.setProperty('--horizon', `${this.depth}px`);
        document.body.dataset.globeRest = this.options.rest;
        document.body.dataset.globeMode = this.options.globe;
        this.root.dataset.context = this.context;
        this.room.classList.toggle('pop-surface', photo);

        const peek = photo ? this._photoPeek() : this._galleryPeek();
        const rest = this._restPose(this.direct ? { ...peek, r: full.r, lead: 0 } : peek);
        this.poses = this.direct ? [rest, GlobeHorizon.mix(rest, full, 0.5), full] : [rest, peek, full];
        this.span = (photo ? height * 0.34 : Math.min(width * 0.55, 420)) * (this.direct ? 0.8 : 1);
        this.lip.style.left = `${peek.cx}px`;
        this._dropPrints();
        this.gathered = false;
        this._paint(this.p);
        if (this.stage > 0) void this._aim(0);
    }

    _photoPeek() {
        const { width, height } = this.view;
        const { info } = this.modal;
        const vertical = this.modal.isVerticalModal();
        const r = vertical ? width * 0.72 : Math.min(info.offsetWidth * 0.62, height * 0.38);
        this.lead = vertical ? 38 : 26;
        return {
            cx: vertical ? width / 2 : info.offsetLeft + info.offsetWidth / 2,
            cy: height * this.domeTop + r,
            r,
            lead: this._leadRatio()
        };
    }

    _galleryPeek() {
        const { width, height } = this.view;
        const r = Math.min(width * 0.72, height * 0.5);
        this.lead = 38;
        return { cx: width / 2, cy: height * this.domeTop + r, r, lead: this._leadRatio() };
    }

    /** Out of sight and a little smaller, or a wide curve along the bottom. */
    _restPose(near) {
        const { width, height, radius } = this.view;
        if (this.options.rest === 'hidden') {
            const r = near.r * 0.86;
            return this.context === 'photo'
                ? { ...near, r, cy: height + r + 8 }
                : { ...near, r, cx: width + r * 0.74, cy: height + r * 0.74 };
        }
        const chord = Math.min(width, near.cx * 2, (width - near.cx) * 2) * 1.06;
        const r = Math.min(radius * 3, (chord ** 2 / 4 + this.depth ** 2) / (2 * this.depth));
        return { ...near, r, cy: height - this.depth + r };
    }

    /** Where the raised globe starts, as a share of the screen height. */
    get domeTop() {
        return this.modal.isVerticalModal() ? 0.72 : 0.67;
    }

    /** On-screen offset of a point `lead` degrees from the centre, as a share of the disc's radius. */
    _leadRatio() {
        const { distance } = this.view;
        const angle = (this.lead * Math.PI) / 180;
        return (Math.sin(angle) * Math.sqrt(distance ** 2 - 1)) / (distance - Math.cos(angle));
    }

    /** The view centre that puts the place in the part of the disc that shows. */
    _aimAt({ lat, lng }) {
        const centred = this.stage === 2 || this.direct;
        return { lat: centred ? lat : Math.max(-80, lat - this.lead), lng };
    }

    static mix(from, to, t) {
        return Object.fromEntries(Object.keys(from).map((key) => [key, from[key] + (to[key] - from[key]) * t]));
    }

    _pose(p) {
        return p < 1
            ? GlobeHorizon.mix(this.poses[0], this.poses[1], p)
            : GlobeHorizon.mix(this.poses[1], this.poses[2], p - 1);
    }

    _paint(p) {
        this.p = p;
        const { width, height, radius } = this.view;
        const { ramp } = window.PhotoStyles;
        const { cx, cy, r, lead } = this._pose(p);
        const { direct } = this;
        const photo = this.context === 'photo';
        const raise = direct ? p / 2 : Math.min(1, p);
        const beyond = direct ? ramp(0.1, 0.8, raise) : Math.max(0, p - 1);

        this.globe.style.transform = p === 2
            ? 'none'
            : `translate3d(${cx - width / 2}px, ${cy - height / 2}px, 0) scale(${r / radius})`;
        this.globe.style.opacity = this.options.rest === 'hidden' ? String(ramp(0, 0.3, p)) : '';
        this.root.style.setProperty('--disc', `${radius * 2}px`);
        this.root.style.setProperty('--haze', String(Math.min(1, 2 - p)));
        this.root.style.setProperty('--raise', String(raise));
        this.root.classList.toggle('is-raised', p > 0.001);
        this.root.classList.toggle('is-covering', beyond > 0.01);
        this.room.style.opacity = String(beyond);
        this.reticle.style.transform = `translate3d(${cx}px, ${cy - lead * r}px, 0)`;
        this.reticle.style.opacity = String(this.place && !direct ? ramp(0.45, 0.95, raise) : 0);
        this.placeLabel.style.opacity = String(photo ? beyond : raise);

        this.modal.recede(photo ? raise : 0);
        this._placePrints();
    }

    /** Keep every print on its place while the globe rises, turns or is explored. */
    _placePrints() {
        const { p, direct, context, modal } = this;
        if (!direct || p <= 0.001 || (context === 'photo' && !modal.isOpen)) {
            this._dropPrints();
            this.gathered = false;
            return;
        }
        if (!this.gathered) {
            this.gathered = true;
            this.prints = context === 'photo' ? this._gatherPhoto() : this._gatherGallery();
        }
        const t = p / 2;
        for (const { print, place, look } of this.prints) print.place(t, this._spot(place), look);
        const { x, y, behind } = this._spot(this.place);
        this.pin.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        this.pin.style.opacity = String(this.place && !behind ? window.PhotoStyles.ramp(0.7, 1, t) : 0);
        this.pinLabel.textContent = this.place?.label || '';
    }

    _dropPrints() {
        if (!this.prints.length) return;
        for (const { print, tile } of this.prints) {
            print.remove();
            tile?.classList.remove('is-on-globe');
        }
        this.prints = [];
        this.pin.style.opacity = '0';
    }

    _gatherPhoto() {
        const { width, height } = this.view;
        const { modal } = this;
        const print = new window.GlobePrint(this.printLayer, {
            src: modal.modalImage.src,
            box: modal._frameBox(),
            label: 'Back to the photo'
        });
        this._bindPull(print.node);
        print.node.addEventListener('click', () => void this.close());
        const look = { edge: Math.min(132, Math.min(width, height) * 0.28), stem: 15 };
        return [{ print, place: this.place, look }];
    }

    /** The photos on screen, one pile of up to three per place. */
    _gatherGallery() {
        const { width, height } = this.view;
        const edge = Math.min(92, Math.min(width, height) * 0.17);
        const piles = new Map();
        const prints = this._tilesByCentre()
            .filter(({ tile, box }) => box.bottom > 0 && box.top < height && tile.querySelector('img')?.naturalWidth)
            .slice(0, GlobeHorizon.MOST_PRINTS)
            .map(({ tile, box, loc }) => {
                const place = GlobeHorizon.placeOf(loc, this._formatLocationWithRegion(loc));
                const key = `${place.lat.toFixed(1)},${place.lng.toFixed(1)}`;
                const depth = piles.get(key) || 0;
                piles.set(key, depth + 1);
                const image = tile.querySelector('img');
                const frame = image.getBoundingClientRect();
                return {
                    tile,
                    place,
                    source: { src: image.currentSrc || image.src, box: frame, label: `Open the photo from ${place.label}` },
                    look: { edge, stem: 9, tilt: [0, -5, 6][depth] || 0, fade: depth < 3 ? 1 : 0 }
                };
            });
        return prints.reverse().map(({ tile, place, source, look }) => {
            const print = new window.GlobePrint(this.printLayer, source);
            const { imageId } = tile.dataset;
            this._bindPull(print.node);
            print.node.addEventListener('click', () => {
                void this.close().then(() => this.modal.open(imageId));
            });
            tile.classList.add('is-on-globe');
            return { print, tile, place, look };
        });
    }

    /** A place on screen. Without one, the foot of the page. */
    _spot(place) {
        const { width, height, radius } = this.view;
        if (!place) return { x: width / 2, y: height - 40, behind: false };
        const { lat, lng } = place;
        const { cx, cy, r } = this._pose(this.p);
        const map = this.globeMap?.map;
        const at = map ? map.project([lng, lat]) : { x: width / 2, y: height / 2 };
        return {
            x: cx + ((at.x - width / 2) * r) / radius,
            y: cy + ((at.y - height / 2) * r) / radius,
            behind: Boolean(map?.transform.isLocationOccluded(new window.maplibregl.LngLat(lng, lat)))
        };
    }

    // ── movement ──

    /**
     * Follow a finger. The first call of a gesture remembers where the globe was.
     * @param {number} px travel in the raising direction since the gesture began
     */
    drag(px) {
        if (!this.pull) {
            this.spring?.stop();
            this._commitContext();
            if (this.stage === 0) this._wake();
            this.pull = { from: this.p };
        }
        const p = this.pull.from + px / this.span;
        this._paint(Math.min(2, Math.max(0, p)));
        if (this.globeMap && !this.globeMap.active && p > 0) this.globeMap.setActive(true);
    }

    /**
     * A flick moves one stage. A slow release has to cross a third of the way.
     * @param {number} pace px per ms, raising
     */
    release(pace) {
        if (!this.pull) return;
        const step = this.direct ? 2 : 1;
        const at = this.p / step;
        const lean = this.p > this.stage ? 0.18 : -0.18;
        const next = Math.abs(pace) < 0.35
            ? Math.round(at + lean)
            : pace > 0 ? Math.floor(at + 0.98) : Math.ceil(at - 0.98);
        void this.settle(Math.min(2, Math.max(0, next * step)), (pace * 1000) / this.span);
    }

    /** One stage closer. */
    advance() {
        void this.settle(this.direct ? 2 : Math.min(2, this.stage + 1));
    }

    /** Finish a globe that is on its way out, so the photo beneath can move. */
    land() {
        if (this.stage > 0 || this.p === 0) return;
        this.spring?.stop();
        this.pull = null;
        this._paint(0);
        this.globeMap?.setActive(false);
        this._commitContext();
    }

    /**
     * Send the globe to a stage.
     * @param {0 | 1 | 2} stage
     * @param {number} velocity stages per second at release
     */
    async settle(stage, velocity = 0) {
        this._commitContext();
        if (this.stage === 0 && !this.pull && stage > 0) this._wake();
        this.pull = null;
        this.stage = stage;
        this.root.dataset.stage = String(stage);
        this.root.classList.remove('is-exploring');
        if (stage === 2) this._enterFull();
        else this._leaveFull();
        this.lip.setAttribute('aria-expanded', String(stage > 0));

        const turned = this.globeMap ? this._aim(GlobeHorizon.TURN_MS) : this._load();
        if (stage > 0) this.globeMap?.setActive(true);
        this.spring?.stop();
        const spring = window.Spring.run({
            from: this.p,
            to: stage,
            velocity: Math.min(9, Math.max(-9, velocity)),
            speed: this.direct ? 11 : 13,
            onFrame: (p) => this._paint(Math.min(2, Math.max(0, p)))
        });
        this.spring = spring;
        const [arrived] = await Promise.all([spring.done, turned]);
        if (arrived && this.stage === 0) this.globeMap?.setActive(false);
        return arrived;
    }

    _enterFull() {
        if (this.isOpen) return;
        this._hidePickConfirm();
        void this.lifecycle.open();
        this.backStack?.claim('globe', () => this.close());
        this.modal.modal.inert = this.context === 'photo';
    }

    _leaveFull() {
        if (!this.isOpen) return;
        void super.close();
        this.modal.modal.inert = false;
        if (this.modal.isOpen) this.backStack?.claim('photo', () => this.modal.close());
    }

    async open(focus = null) {
        this._commitContext();
        this.place = GlobeHorizon.placeOf(focus);
        this.pull = { from: this.p };
        this._label();
        await this.settle(2);
    }

    async close() {
        await this.settle(0);
    }

    _onOverlayClosed() {
        super._onOverlayClosed();
        this.globeMap?.setActive(this.stage > 0);
    }

    async _applyCurrentFilters(...range) {
        this._dropPrints();
        if (this.modal.isOpen) void this.modal.close();
        await super._applyCurrentFilters(...range);
    }

    // ── gallery or photo ──

    /** @param {'gallery' | 'photo'} context */
    enter(context) {
        window.clearTimeout(this.contextTimer);
        this.nextContext = context;
        if (context === 'photo') this.warm(700);
        if (this.stage === 1 && this.modal.isVerticalModal()) {
            this._carryOver();
            return;
        }
        if (this.p > 0.001) {
            void this.settle(0).then((arrived) => {
                if (arrived) this._commitContext();
            });
            return;
        }
        this.root.classList.add('is-tucked');
        this.contextTimer = window.setTimeout(() => this._commitContext(), 200);
    }

    /** In portrait the raised globe sits in the same spot under both, so it stays up. */
    _carryOver() {
        this.spring?.stop();
        this.p = 1;
        this.context = this.nextContext;
        this.nextContext = null;
        this.root.classList.remove('is-tucked');
        this.measure();
        if (this.context === 'gallery') this._follow();
    }

    _commitContext() {
        if (!this.nextContext || this.p > 0.001) return;
        window.clearTimeout(this.contextTimer);
        this.context = this.nextContext;
        this.nextContext = null;
        this.measure();
        void this.root.offsetWidth;
        this.root.classList.remove('is-tucked');
        if (this.context === 'photo') this._hint();
        else this._nameLip();
    }

    /** Once a session, the globe leans in and out under a photo to show where it is. */
    _hint() {
        window.clearTimeout(this.hintTimer);
        this.hintTimer = window.setTimeout(() => {
            if (!this.root.classList.contains('is-ready') || GlobeHorizon.hinted()) return;
            void this._nod().then((shown) => {
                if (shown) GlobeHorizon.markHinted();
            });
        }, 800);
    }

    static hinted() {
        try {
            return window.sessionStorage.getItem(GlobeHorizon.HINT_KEY) === '1';
        } catch {
            return true;
        }
    }

    static markHinted() {
        try {
            window.sessionStorage.setItem(GlobeHorizon.HINT_KEY, '1');
        } catch {
            // Private modes can refuse storage. The hint then never plays.
        }
    }

    async _nod() {
        if (this.context !== 'photo' || this.p > 0 || this.nextContext || this.modal.transit || this.modal.prefersReducedMotion()) return false;
        if (!await this._lean(0.34, 6)) return true;
        await new Promise((resolve) => { window.setTimeout(resolve, 260); });
        if (this.stage === 0 && !this.pull) await this._lean(0, 6);
        return true;
    }

    /** Move a little without leaving rest. Resolves false when a finger or a stage takes over. */
    async _lean(to, speed = 12) {
        if (this.stage > 0 || this.pull) return false;
        if (this.p === 0 && to > 0) this._wake();
        this.spring?.stop();
        this.globeMap?.setActive(true);
        const spring = window.Spring.run({ from: this.p, to, speed, onFrame: (p) => this._paint(Math.max(0, p)) });
        this.spring = spring;
        const arrived = await spring.done;
        if (arrived && to === 0) this.globeMap?.setActive(false);
        return arrived;
    }

    /** The viewer moved to another photo. @param {object} image */
    show(image) {
        this.place = GlobeHorizon.placeOf(image, this.modal.formatLocationWithState(image));
        this._label();
        this.modal.modal.classList.toggle('has-place', Boolean(this.place));
        if (this.stage === 0) return;
        this._paint(this.p);
        void this._aim(GlobeHorizon.TURN_MS);
    }

    _label() {
        this.placeLabel.textContent = this.place?.label || '';
    }

    /** @returns {{ lat: number, lng: number, label: string } | null} */
    static placeOf(source, label = '') {
        const read = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
        const lat = read(source?.latitude);
        const lng = read(source?.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, label } : null;
    }

    /** Gallery photos with a known place, nearest the middle of the open screen first. */
    _tilesByCentre() {
        if (this.locationsIndexed !== this.locations) {
            this.locationsIndexed = this.locations;
            this.locationById = new Map(this.locations.map((loc) => [String(loc.id), loc]));
        }
        const { width, height } = this.view;
        const middle = height * (this.direct ? 0.5 : this.domeTop / 2);
        return Array.from(document.querySelectorAll('.gallery-item'), (tile) => {
            const box = tile.getBoundingClientRect();
            const gap = Math.hypot(box.left + box.width / 2 - width / 2, box.top + box.height / 2 - middle);
            return { tile, box, gap, loc: this.locationById.get(tile.dataset.imageId) };
        }).filter(({ loc }) => GlobeHorizon.placeOf(loc)).sort((a, b) => a.gap - b.gap);
    }

    _galleryPlace() {
        const [nearest] = this._tilesByCentre();
        return nearest ? GlobeHorizon.placeOf(nearest.loc, this._formatLocationWithRegion(nearest.loc)) : null;
    }

    /** At rest over the gallery, the handle says where the photos on screen are from. */
    _nameLip() {
        if (this.context === 'gallery' && this.stage === 0) {
            this.lipLabel.textContent = this._galleryPlace()?.label.split(',')[0] || 'Globe';
        }
    }

    async _fetchLocations() {
        await super._fetchLocations();
        this._nameLip();
    }

    // ── globe ──

    /** Turn to the current place before the globe shows. */
    _wake() {
        if (this.context === 'gallery') {
            this.place = this._galleryPlace();
            this._label();
        }
        if (this.globeMap) void this._aim(0);
        else void this._load();
    }

    _ensureGlobe() {
        this.loading = this.loading || this._fetchLocations()
            .then(() => super._ensureGlobe())
            .then(() => this.globeMap.map.on('move', () => this._placePrints()))
            .catch((error) => {
                this.loading = null;
                throw error;
            });
        return this.loading;
    }

    async _load() {
        try {
            this.prefetch();
            await this._ensureGlobe();
            if (this.context === 'gallery' && this.stage === 1 && !this.place) {
                this.place = this._galleryPlace();
                this._label();
            }
            await this._aim(0);
            this.globeMap.setActive(this.p > 0 || this.stage > 0);
            this._paint(this.p);
            this.root.classList.add('is-ready');
            this._hint();
        } catch (error) {
            console.error('[GlobeHorizon] failed to load the globe', error);
        }
    }

    /** Load the globe before it is asked for, once the photographs have had the network. */
    warm(delay) {
        if (this.globeMap || this.warming || navigator.connection?.saveData) return;
        this.warming = true;
        const idle = window.requestIdleCallback || ((run) => window.setTimeout(run, 200));
        window.setTimeout(() => idle(() => void this._load(), { timeout: 2500 }), delay);
    }

    async _aim(duration) {
        const globe = this.globeMap;
        const ms = this.modal.prefersReducedMotion() ? 0 : duration;
        const center = this.place ? this._aimAt(this.place) : globe.map.getCenter();
        globe.setSpin(false);
        if (ms === 0) globe.fit(center);
        this.root.classList.toggle('is-turning', ms > 0);
        const arrived = await globe.turnTo(center, ms);
        if (!arrived) return;
        this.root.classList.remove('is-turning');
        if (!this.place) globe.setSpin(true);
    }

    // ── input ──

    /** Pulls that start on the globe's own handles, or on the space around the full globe. */
    _bindPulls() {
        this._bindPull(this.lip);
        this._bindPull(this.grip);
        this.lip.addEventListener('click', () => {
            if (this.stage < 2) this.advance();
        });
        this.lip.addEventListener('pointerenter', () => this.warm(0));

        const beside = (event) => {
            if (this.stage !== 2 || !this.globeMap) return false;
            const point = event.touches?.[0] || event;
            const box = this.sceneContainer.getBoundingClientRect();
            return !this.globeMap.surfaceAt(point.clientX - box.left, point.clientY - box.top);
        };
        for (const type of ['mousedown', 'touchstart']) {
            this.sceneContainer.addEventListener(type, (event) => {
                if ((event.touches?.length || 1) === 1 && beside(event)) event.stopPropagation();
            }, { capture: true, passive: true });
        }
        this.sceneContainer.addEventListener('pointerdown', (event) => {
            if (!event.isPrimary) {
                this._dropPull();
                return;
            }
            if (!beside(event)) {
                this.root.classList.add('is-exploring');
                return;
            }
            event.stopPropagation();
            this._startPull(event);
        }, { capture: true });
        this.sceneContainer.addEventListener('wheel', () => this.root.classList.add('is-exploring'), { passive: true });
    }

    _bindPull(handle) {
        handle.addEventListener('pointerdown', (event) => {
            if (event.isPrimary && event.button === 0) this._startPull(event);
        });
    }

    _startPull(start) {
        this._dropPull();
        let axis = this.context === 'photo' ? 'y' : null;
        const along = (event) => {
            const up = start.clientY - event.clientY;
            const left = start.clientX - event.clientX;
            if (!axis && Math.hypot(up, left) >= 6) axis = Math.abs(up) > Math.abs(left) ? 'y' : 'x';
            return axis === 'x' ? left : up;
        };
        const listening = new AbortController();
        let last = { at: start.timeStamp, px: 0 };
        let pace = 0;
        let moved = false;

        const move = (event) => {
            if (event.pointerId !== start.pointerId) return;
            const px = along(event);
            if (!moved && Math.abs(px) < 6) return;
            moved = true;
            pace = pace * 0.35 + ((px - last.px) / Math.max(6, event.timeStamp - last.at)) * 0.65;
            last = { at: event.timeStamp, px };
            this.drag(px);
        };
        const end = (event) => {
            if (event.pointerId !== start.pointerId) return;
            listening.abort();
            if (moved) this.release(event.timeStamp - last.at < 90 ? pace : 0);
        };
        const { signal } = listening;
        window.addEventListener('pointermove', move, { signal });
        window.addEventListener('pointerup', end, { signal });
        window.addEventListener('pointercancel', end, { signal });
        this.pulling = listening;
    }

    /** A second finger means a pinch, so the pull it interrupted goes back. */
    _dropPull() {
        this.pulling?.abort();
        this.pulling = null;
        if (this.pull) this.release(0);
    }

    _bindTaps() {
        document.addEventListener('click', (event) => {
            if (this.stage !== 1 || event.target.closest('#style-picker, #control-menu, #globe-lip')) return;
            const { cx, cy, r } = this._pose(this.p);
            const onDisc = Math.hypot(event.clientX - cx, event.clientY - cy) <= r;
            const toPhoto = !onDisc && this.context === 'gallery' && event.target.closest('.gallery-item');
            if (!toPhoto) {
                event.preventDefault();
                event.stopPropagation();
            }
            if (toPhoto && this.modal.isVerticalModal()) return;
            void this.settle(onDisc ? 2 : 0);
        }, true);

        document.addEventListener('keydown', (event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === 'Escape' && this.stage === 1) {
                event.stopImmediatePropagation();
                void this.settle(0);
            } else if (event.key === 'g' && this.stage < 2) {
                this.advance();
            }
        }, true);
    }

    /** Swiping the gallery sideways brings the globe in. Scrolling tucks away what shows at rest. */
    _bindGallery() {
        let gesture = null;
        document.addEventListener('touchstart', (event) => {
            const [touch] = event.touches;
            const ready = this.context === 'gallery' && !this.nextContext && this.stage < 2 && event.touches.length === 1;
            gesture = ready && event.target.closest('.main-content, .header')
                ? { startX: touch.clientX, startY: touch.clientY, startTime: performance.now(), axis: null }
                : null;
        }, { passive: true });
        document.addEventListener('touchmove', (event) => {
            if (!gesture) return;
            const [touch] = event.touches;
            if (event.touches.length > 1 || Modal.isPageZoomed()) {
                gesture = null;
                if (this.pull) this.release(0);
                return;
            }
            FrameModal.trackVelocity(gesture, touch.clientX, touch.clientY);
            if (!gesture.axis) {
                const dx = Math.abs(touch.clientX - gesture.startX);
                const dy = Math.abs(touch.clientY - gesture.startY);
                if (Math.hypot(dx, dy) < 10) return;
                gesture.axis = dx > dy * 1.2 ? 'x' : 'y';
                gesture.originX = touch.clientX;
                return;
            }
            if (gesture.axis === 'x') this.drag(gesture.originX - touch.clientX);
        }, { passive: true });
        const end = () => {
            if (gesture?.axis === 'x') this.release(-FrameModal.releasePace(gesture).vx);
            gesture = null;
        };
        document.addEventListener('touchend', end, { passive: true });
        document.addEventListener('touchcancel', end, { passive: true });

        document.addEventListener('galleryUpdated', () => this._nameLip());

        let untuck = 0;
        let follow = 0;
        window.addEventListener('scroll', () => {
            if (this.context !== 'gallery') return;
            if (this.stage === 0) {
                this.root.classList.add('is-tucked');
                window.clearTimeout(untuck);
                untuck = window.setTimeout(() => {
                    if (this.nextContext) return;
                    this._nameLip();
                    this.root.classList.remove('is-tucked');
                }, 420);
                return;
            }
            follow = follow || window.setTimeout(() => {
                follow = 0;
                if (this.stage === 1 && this.context === 'gallery') this._follow();
            }, 140);
        }, { passive: true });
    }

    _follow() {
        const place = this._galleryPlace();
        if (!place || (this.place && place.lat === this.place.lat && place.lng === this.place.lng)) return;
        this.place = place;
        this._label();
        if (this.globeMap) void this._aim(GlobeHorizon.TURN_MS);
    }
}

/** The first of each is the default. */
GlobeHorizon.OPTIONS = { globe: ['under', 'pin'], rest: ['hidden', 'horizon'] };
GlobeHorizon.TURN_MS = 620;
GlobeHorizon.MOST_PRINTS = 14;
GlobeHorizon.HINT_KEY = 'mirror-globe-hint';

window.GlobeHorizon = GlobeHorizon;
