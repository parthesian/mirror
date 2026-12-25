/**
 * One globe that is always just out of view.
 *
 * At rest its edge shows as a sliver. A pull brings it to a peek beside the
 * photographs, turned to where the current one was taken. Another pull, or a
 * tap, fills the screen, and only then can the globe be turned by hand. The
 * same movement in reverse sends it away.
 *
 * Over a photo it rises from below. Over the gallery it comes from the right.
 * `p` is the continuous position: 0 rest, 1 peek, 2 full. A finger or a spring
 * moves it, and everything on screen is a function of it.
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
        this.main = document.querySelector('.main-content');
        this.context = 'gallery';
        this.stage = 0;
        this.p = 0;
        /** @type {{ lat: number, lng: number, label: string } | null} */
        this.place = null;
        this.pull = null;
        this.spring = null;
        this.contextTimer = 0;
        this.measure();
        this._bindPulls();
        this._bindTaps();
        this._bindGallery();
        window.addEventListener('resize', () => this.measure(), { passive: true });
        if (window.matchMedia('(pointer: coarse)').matches) {
            window.addEventListener('load', () => this.warm(2200), { once: true });
        }
        modal.horizon = this;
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
        this.view = { width, height, distance, radius: full.r };
        this.poses = [...(this.context === 'photo' ? this._photoPoses() : this._galleryPoses()), full];
        this.span = this.context === 'photo' ? height * 0.34 : Math.min(width * 0.55, 420);
        this._placeLip();
        this._paint(this.p);
        if (this.stage > 0) void this._aim(0);
    }

    _photoPoses() {
        const { width, height } = this.view;
        const { info } = this.modal;
        const vertical = this.modal.isVerticalModal();
        const cx = vertical ? width / 2 : info.offsetLeft + info.offsetWidth / 2;
        const r = vertical ? Math.min(width * 0.62, height * 0.4) : Math.min(info.offsetWidth * 0.62, height * 0.38);
        const lead = GlobeHorizon.leadRatio(this.view.distance);
        return [
            { cx, cy: height - GlobeHorizon.LIP + r, r, lead },
            { cx, cy: height * this.domeTop + r, r, lead }
        ];
    }

    _galleryPoses() {
        const { width, height } = this.view;
        const r = Math.min(width * 0.6, height * 0.38);
        const lead = GlobeHorizon.leadRatio(this.view.distance);
        return [
            { cx: width - GlobeHorizon.LIP * 0.75 + r, cy: height / 2, r, lead },
            { cx: width - r * 0.02, cy: height / 2, r, lead }
        ];
    }

    /** Where the raised globe starts in the viewer, as a share of the screen height. */
    get domeTop() {
        return this.modal.isVerticalModal() ? 0.63 : 0.67;
    }

    /** On-screen offset of a point LEAD degrees from the centre, as a share of the disc's radius. */
    static leadRatio(distance) {
        const angle = (GlobeHorizon.LEAD * Math.PI) / 180;
        return (Math.sin(angle) * Math.sqrt(distance ** 2 - 1)) / (distance - Math.cos(angle));
    }

    /** The view centre that puts the place in the part of the disc that shows. */
    _aimAt({ lat, lng }) {
        if (this.stage === 2) return { lat, lng };
        if (this.context === 'photo') return { lat: Math.max(-80, lat - GlobeHorizon.LEAD), lng };
        const rad = Math.PI / 180;
        const lead = GlobeHorizon.LEAD * rad;
        const reach = (value) => Math.asin(Math.min(1, Math.max(-1, value))) / rad;
        return {
            lat: Math.max(-80, Math.min(80, reach(Math.sin(lat * rad) / Math.cos(lead)))),
            lng: lng + reach(Math.sin(lead) / Math.cos(lat * rad))
        };
    }

    _pose(p) {
        const from = this.poses[p < 1 ? 0 : 1];
        const to = this.poses[p < 1 ? 1 : 2];
        const t = p < 1 ? p : p - 1;
        const mix = (key) => from[key] + (to[key] - from[key]) * t;
        return { cx: mix('cx'), cy: mix('cy'), r: mix('r'), lead: mix('lead') };
    }

    _paint(p) {
        this.p = p;
        const { width, height, radius } = this.view;
        const { cx, cy, r, lead } = this._pose(p);
        const photo = this.context === 'photo';
        const raise = Math.min(1, Math.max(0, p));
        const beyond = Math.min(1, Math.max(0, p - 1));

        this.globe.style.transform = p === 2
            ? 'none'
            : `translate3d(${cx - width / 2}px, ${cy - height / 2}px, 0) scale(${r / radius})`;
        this.root.style.setProperty('--disc', `${radius * 2}px`);
        this.root.classList.toggle('is-raised', p > 0.001);
        this.room.style.opacity = String(photo ? beyond : raise * 0.5 + beyond * 0.5);
        this.reticle.style.transform = photo
            ? `translate3d(${cx}px, ${cy - lead * r}px, 0)`
            : `translate3d(${cx - lead * r}px, ${cy}px, 0)`;
        this.reticle.style.opacity = String(this.place ? window.PhotoStyles.ramp(0.45, 0.95, p) : 0);
        this.placeLabel.style.opacity = String(photo ? beyond : raise);

        this.modal.recede(photo ? raise : 0);
        this.main.style.transform = photo || raise === 0 ? '' : `translate3d(${-raise * 26}px, 0, 0)`;
    }

    _placeLip() {
        const { cx, cy } = this.poses[0];
        const { width, height } = this.view;
        const photo = this.context === 'photo';
        this.root.dataset.context = this.context;
        this.room.classList.toggle('pop-surface', photo);
        this.lip.style.left = `${photo ? cx : width}px`;
        this.lip.style.top = `${photo ? height : cy}px`;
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
        const { p, stage } = this;
        const lean = p > stage ? 0.18 : -0.18;
        const next = Math.abs(pace) < 0.35
            ? Math.round(p + lean)
            : pace > 0 ? Math.floor(p + 0.98) : Math.ceil(p - 0.98);
        void this.settle(Math.min(2, Math.max(0, next)), (pace * 1000) / this.span);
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
            speed: 13,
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
        if (this.modal.isOpen) void this.modal.close();
        await super._applyCurrentFilters(...range);
    }

    // ── gallery or photo ──

    /** @param {'gallery' | 'photo'} context */
    enter(context) {
        window.clearTimeout(this.contextTimer);
        this.nextContext = context;
        if (context === 'photo') this.warm(700);
        if (this.p > 0.001) {
            void this.settle(0).then((arrived) => {
                if (arrived) this._commitContext();
            });
            return;
        }
        this.root.classList.add('is-tucked');
        this.contextTimer = window.setTimeout(() => this._commitContext(), 200);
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
    }

    /** Once a session, the sliver lifts a little to show that it moves. */
    _hint() {
        try {
            if (window.sessionStorage.getItem(GlobeHorizon.HINT_KEY)) return;
            window.sessionStorage.setItem(GlobeHorizon.HINT_KEY, '1');
        } catch {
            return;
        }
        this.globe.parentElement.animate(
            [{ translate: '0 0' }, { translate: '0 -22px', offset: 0.4 }, { translate: '0 0' }],
            { duration: this.modal.prefersReducedMotion() ? 0 : 1100, delay: 900, easing: 'cubic-bezier(0.4, 0, 0.3, 1)' }
        );
    }

    /** The viewer moved to another photo. @param {object} image */
    show(image) {
        this.place = GlobeHorizon.placeOf(image, this.modal.formatLocationWithState(image));
        this._label();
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

    /** The place of the gallery photo nearest the middle of the screen. */
    _galleryPlace() {
        if (this.locationsIndexed !== this.locations) {
            this.locationsIndexed = this.locations;
            this.locationById = new Map(this.locations.map((loc) => [String(loc.id), loc]));
        }
        const { width, height } = this.view;
        const nearest = Array.from(document.querySelectorAll('.gallery-item'), (tile) => {
            const box = tile.getBoundingClientRect();
            const gap = Math.hypot(box.left + box.width / 2 - width * 0.35, box.top + box.height / 2 - height / 2);
            return { gap, loc: this.locationById.get(tile.dataset.imageId) };
        }).filter(({ loc }) => loc).sort((a, b) => a.gap - b.gap)[0];
        return nearest ? GlobeHorizon.placeOf(nearest.loc, this._formatLocationWithRegion(nearest.loc)) : null;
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
            if (this.stage === 0) void this.settle(1);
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
        const along = (event) => (this.context === 'photo' ? start.clientY - event.clientY : start.clientX - event.clientX);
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
            void this.settle(onDisc ? 2 : 0);
        }, true);

        document.addEventListener('keydown', (event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.key === 'Escape' && this.stage === 1) {
                event.stopImmediatePropagation();
                void this.settle(0);
            } else if (event.key === 'g' && this.stage < 2) {
                void this.settle(this.stage + 1);
            }
        }, true);
    }

    /** Swiping the gallery sideways brings the globe in. Scrolling tucks the sliver away. */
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

        let untuck = 0;
        let follow = 0;
        window.addEventListener('scroll', () => {
            if (this.context !== 'gallery') return;
            if (this.stage === 0) {
                this.root.classList.add('is-tucked');
                window.clearTimeout(untuck);
                untuck = window.setTimeout(() => {
                    if (!this.nextContext) this.root.classList.remove('is-tucked');
                }, 320);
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

/** How much of the globe shows at rest, in px. */
GlobeHorizon.LIP = 15;
/** Degrees between the view centre and the place while the globe is only partly in view. */
GlobeHorizon.LEAD = 26;
GlobeHorizon.TURN_MS = 620;
GlobeHorizon.HINT_KEY = 'mirror-globe-hint';

window.GlobeHorizon = GlobeHorizon;
