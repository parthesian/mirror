/**
 * GlobeHorizon - Gesture-driven globe hidden off-screen at rest.
 *
 * Over a photo, swiping up reveals the globe beneath the photo (stage 1) and
 * swiping up again or tapping enters full-screen exploration (stage 2).
 * Over the gallery, it stays completely hidden until swiped left, sweeping
 * straight to full-screen exploration (stage 2) with no halfway stop.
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
        this.grip = document.getElementById('globe-grip');
        this.context = 'gallery';
        this.nextContext = null;
        this.stage = 0;
        this.p = 0;
        /** @type {{ lat: number, lng: number, label: string } | null} */
        this.place = null;
        this.pull = null;
        this.pulling = null;
        this.spring = null;
        this.loading = null;
        this._warmTimer = 0;
        this.view = null;
        this.poses = null;
        this.span = 1;
        this.lead = 38;
        this.title = null;
        this.rolling = false;
        this._bound = false;
        this._draggedBeyond = false;
        this._nameFade = 1;
        this._labelAnimation = null;
        this._dirtyMeasure = true;
        this._resizeFrame = 0;
        modal.horizon = this;
        this.measure();
        this._bindPulls();
        this._bindTaps();
        this._bindGallery();
        window.addEventListener('resize', () => {
            if (this.stage === 0 && this.p <= 0.001) {
                this._dirtyMeasure = true;
                return;
            }
            if (this._resizeFrame) return;
            this._resizeFrame = requestAnimationFrame(() => {
                this._resizeFrame = 0;
                this.measure();
            });
        }, { passive: true });
    }

    /** Gallery sweeps directly between hidden (0) and full-screen (2). */
    get isDirect() {
        return this.context === 'gallery';
    }

    /** Top edge of the lower globe dome in photo context, as a share of viewport height. */
    get domeTop() {
        return this.modal.isVerticalModal() ? 0.72 : 0.67;
    }

    // ── geometry ──

    _ensureMeasured() {
        if (this._dirtyMeasure || !this.view) this.measure();
    }

    measure() {
        this.forgetTitle();
        const width = this.root.clientWidth;
        const height = this.root.clientHeight;
        if (!width || !height) return;
        const distance = window.GlobeMap.fitDistance(width, height);
        const focal = height / 2 / Math.tan(Math.PI / 8);
        const full = { cx: width / 2, cy: height / 2, r: focal / Math.sqrt(distance ** 2 - 1), lead: 0 };
        const photo = this.context === 'photo';
        this.view = { width, height, distance, radius: full.r };
        this._dirtyMeasure = false;
        this.root.dataset.context = this.context;
        this.room.classList.toggle('pop-surface', photo);
        this.root.style.setProperty('--disc', `${full.r * 2}px`);

        if (photo) {
            const peek = this._photoPeek();
            const restR = peek.r * 0.86;
            const rest = { ...peek, r: restR, cy: height + restR + 8 };
            this.poses = [rest, peek, full];
            this.span = height * 0.34;
        } else {
            const restR = full.r * 0.92;
            const rest = { cx: width + restR + 12, cy: height / 2, r: restR, lead: 0 };
            this.poses = [rest, GlobeHorizon.mix(rest, full, 0.5), full];
            this.span = Math.min(width * 0.65, 420) / 2;
        }
        this._paint(this.p);
        if (this.stage > 0 && this.globeMap) void this._aim(0);
    }

    _photoPeek() {
        const { width, height } = this.view;
        const { info } = this.modal;
        const vertical = this.modal.isVerticalModal();
        const infoWidth = info.offsetWidth || Math.min(380, width * 0.25);
        const infoCenter = info.offsetWidth
            ? info.offsetLeft + info.offsetWidth / 2
            : width - infoWidth / 2 - 32;
        const r = vertical ? width * 0.72 : Math.min(infoWidth * 0.62, height * 0.38);
        this.lead = vertical ? 38 : 26;
        return {
            cx: vertical ? width / 2 : infoCenter,
            cy: height * this.domeTop + r,
            r,
            lead: this._leadRatio()
        };
    }

    _leadRatio() {
        const { distance } = this.view;
        const angle = (this.lead * Math.PI) / 180;
        return (Math.sin(angle) * Math.sqrt(distance ** 2 - 1)) / (distance - Math.cos(angle));
    }

    _aimAt({ lat, lng }) {
        if (this.stage === 2 || this.isDirect) return { lat, lng };
        return { lat: Math.max(-80, lat - this.lead), lng };
    }

    static mix(from, to, t) {
        return {
            cx: from.cx + (to.cx - from.cx) * t,
            cy: from.cy + (to.cy - from.cy) * t,
            r: from.r + (to.r - from.r) * t,
            lead: from.lead + (to.lead - from.lead) * t
        };
    }

    _pose(p) {
        this._ensureMeasured();
        return p < 1
            ? GlobeHorizon.mix(this.poses[0], this.poses[1], p)
            : GlobeHorizon.mix(this.poses[1], this.poses[2], p - 1);
    }

    /** Share of the place name shown by the globe rather than the viewer. */
    static nameOnGlobe(raise) {
        return window.Spring.ramp(0.12, 0.5, raise);
    }

    _paint(p) {
        this._ensureMeasured();
        this.p = p;
        const raised = p > 0.001;
        this.root.classList.toggle('is-raised', raised);
        if (!raised) {
            this.globe.style.transform = '';
            this.globe.style.opacity = '';
            this.room.style.opacity = '';
            this.reticle.style.opacity = '0';
            this.reticle.style.visibility = '';
            this.placeLabel.style.opacity = '0';
            this.placeLabel.style.transform = '';
            this.placeLabel.style.removeProperty('--on-globe');
            this.placeLabel.style.removeProperty('--title-ink');
            this.globeMap?.markers.setHush(1);
            if (this.modal.raise > 0) this.modal.recede(0);
            return;
        }

        const { width, height, radius } = this.view;
        const { ramp } = window.Spring;
        const { cx, cy, r } = this._pose(p);
        const photo = this.context === 'photo';

        this.globe.style.transform = p === 2
            ? 'none'
            : `translate3d(${cx - width / 2}px, ${cy - height / 2}px, 0) scale(${r / radius})`;
        this.root.style.setProperty('--haze', String(Math.min(1, 2 - p)));

        if (photo) {
            const raise = Math.min(1, p);
            const beyond = Math.max(0, p - 1);
            this.globe.style.opacity = String(ramp(0, 0.3, p));
            this.room.style.opacity = String(beyond);
            this.globeMap?.markers.setHush(0.4 + 0.6 * beyond);
            this.modal.recede(raise);
            if (this.place) {
                this.reticle.style.opacity = '1';
                this.placeLabel.style.opacity = String(
                    GlobeHorizon.nameOnGlobe(raise) * (1 - ramp(0, 0.5, beyond))
                );
                this._placeMark();
            } else {
                this.reticle.style.opacity = '0';
                this.placeLabel.style.opacity = '0';
            }
        } else {
            const t = p / 2;
            this.globe.style.opacity = String(ramp(0, 0.25, t));
            this.room.style.opacity = String(ramp(0.05, 0.85, t));
            this.globeMap?.markers.setHush(1);
            if (this.modal.raise > 0) this.modal.recede(0);
        }
    }

    /** The screen point of the photo's coordinates, or null behind the limb. */
    _placeOnScreen() {
        const { map } = this.globeMap;
        const at = new window.maplibregl.LngLat(this.place.lng, this.place.lat);
        if (map.transform.isLocationOccluded(at)) return null;
        const { x, y } = map.project(at);
        const { cx, cy, r } = this._pose(this.p);
        const { width, height, radius } = this.view;
        return { x: cx + ((x - width / 2) * r) / radius, y: cy + ((y - height / 2) * r) / radius };
    }

    /** Pins the mark and name to the photo's coordinates on every frame. */
    _placeMark() {
        if (!this.place || this.context !== 'photo') return;
        const { cx, cy, r, lead } = this._pose(this.p);
        const rest = { x: cx, y: cy - lead * r };
        const at = this.globeMap && !this.rolling ? this._placeOnScreen() : rest;
        this.reticle.style.visibility = at ? '' : 'hidden';
        if (!at) return;
        this.reticle.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
        this._placeName(at, { cx, cy, r });
    }

    /** Carries the name from under the photo to the mark while the globe rises. */
    _placeName(mark, disc) {
        const { style } = this.placeLabel;
        const raise = Math.min(1, this.p);
        if (raise >= 1) {
            style.transform = '';
            style.removeProperty('--on-globe');
            style.removeProperty('--title-ink');
            return;
        }
        this.title = this.title || {
            ...this.modal.titleBox(),
            labelWidth: this.placeLabel.offsetWidth,
            labelTop: this.placeLabel.offsetTop,
            labelHeight: this.placeLabel.offsetHeight
        };
        const { title } = this;
        const t = window.Spring.ramp(0.1, 0.96, raise);
        const from = { x: title.x, y: title.y + (this.modal.lift?.caption || 0) * raise };
        const to = { x: mark.x, y: mark.y + title.labelTop + title.labelHeight / 2 };
        const x = from.x + (to.x - from.x) * t;
        const y = from.y + (to.y - from.y) * t;
        const scale = (title.width / Math.max(1, title.labelWidth)) * (1 - t) + t;
        style.transform = `translate(-50%, 0) translate(${x - to.x}px, ${y - to.y}px) scale(${scale})`;

        const across = Math.min(disc.r, Math.abs(x - disc.cx));
        const limb = disc.cy - Math.sqrt(disc.r ** 2 - across ** 2);
        style.setProperty('--on-globe', String(window.Spring.ramp(-14, 18, y - limb)));
        style.setProperty('--title-ink', title.color);
    }

    forgetTitle() {
        this.title = null;
    }

    fadeName(opacity) {
        if (opacity === this._nameFade) return;
        this._nameFade = opacity;
        this.placeLabel.style.setProperty('--name-fade', String(opacity));
    }

    // ── movement ──

    /** @param {number} px travel in the raising direction since the gesture began */
    drag(px) {
        if (!this.pull) {
            if (this.stage === 0 && px <= 0) return;
            this.spring?.stop();
            this._cancelLabelAnimation();
            this._commitContext();
            this._ensureMeasured();
            if (this.stage === 0 && this.context === 'gallery') {
                this.place = null;
                this._label();
            }
            if (this.stage === 0) this._wake();
            this.pull = { from: this.p };
            this._draggedBeyond = false;
        }
        const p = Math.min(2, Math.max(0, this.pull.from + px / this.span));
        this._paint(p);
        if (this.globeMap && !this.globeMap.active && p > 0) this.globeMap.setActive(true);
        const { globeMap, place, view } = this;
        const steady = place && globeMap && this.context === 'photo'
            && !this.rolling && !this.root.classList.contains('is-exploring');
        const beyond = Math.max(0, this.p - 1);
        if (steady && (beyond > 0 || this._draggedBeyond)) {
            this._draggedBeyond = beyond > 0;
            const lat = Math.max(-80, place.lat - this.lead * (1 - beyond));
            globeMap._stopTurn();
            globeMap.map.jumpTo({
                center: [place.lng, lat],
                zoom: window.GlobeMap.zoomForDistance(view.distance, view.height, lat)
            });
        }
    }

    /** @param {number} pace px per ms in the raising direction */
    release(pace) {
        if (!this.pull) return;
        const step = this.isDirect ? 2 : 1;
        const at = this.p / step;
        const lean = this.p > this.stage ? 0.18 : -0.18;
        const commitFlick = !(this.isDirect && this.stage === 0 && at < 0.08);
        const next = Math.abs(pace) < 0.35 || (pace > 0 && !commitFlick)
            ? Math.round(at + lean)
            : pace > 0 ? Math.floor(at + 0.98) : Math.ceil(at - 0.98);
        void this.settle(Math.min(2, Math.max(0, next * step)), (pace * 1000) / this.span);
    }

    advance() {
        void this.settle(this.isDirect ? 2 : Math.min(2, this.stage + 1));
    }

    /** Immediately settle a closing globe so a photo swipe can proceed cleanly. */
    land() {
        if (this.stage > 0 || this.p === 0) return;
        this.spring?.stop();
        this.spring = null;
        this.pull = null;
        this._draggedBeyond = false;
        this._cancelLabelAnimation();
        this._paint(0);
        this.globeMap?.setActive(false);
        this._commitContext();
    }

    /**
     * @param {0 | 1 | 2} target
     * @param {number} velocity stages per second at release
     */
    async settle(target, velocity = 0) {
        this._commitContext();
        this._ensureMeasured();
        const stage = this.isDirect && target === 1 ? 2 : target;
        const wasHidden = this.stage === 0 && !this.pull;
        this.pull = null;
        this._draggedBeyond = false;
        this._cancelLabelAnimation();
        this.stage = stage;
        this.root.dataset.stage = String(stage);
        this.root.classList.remove('is-exploring');

        if (stage === 2) {
            this._enterFull();
        } else {
            this._leaveFull();
            if (stage === 1) {
                this.backStack?.claim('globe', () => this.close());
            } else if (this.modal.isOpen) {
                this.backStack?.claim('photo', () => this.modal.close());
            } else {
                this.backStack?.release('globe');
            }
        }

        const turned = stage === 0
            ? Promise.resolve()
            : this.globeMap
                ? this._aim(wasHidden ? 0 : GlobeHorizon.TURN_MS)
                : this._load();
        if (stage > 0) this.globeMap?.setActive(true);
        else {
            this.globeMap?.setSpin(false);
            this.root.classList.remove('is-turning');
        }

        this.spring?.stop();
        const spring = window.Spring.run({
            from: this.p,
            to: stage,
            velocity: Math.min(9, Math.max(-9, velocity)),
            speed: this.isDirect ? 11 : 13,
            onFrame: (p) => this._paint(Math.min(2, Math.max(0, p)))
        });
        this.spring = spring;
        const [arrived] = await Promise.all([spring.done, turned]);
        if (this.spring === spring) this.spring = null;
        if (arrived && this.stage === 0) {
            this.globeMap?.setActive(false);
            if (this.context === 'gallery') {
                this.place = null;
                this._label();
            }
            this._commitContext();
        }
        return arrived;
    }

    _enterFull() {
        if (this.isOpen) return;
        this._hidePickConfirm();
        this._hideIntersectPicker();
        void this.lifecycle.open();
        this.backStack?.claim('globe', () => this.close());
        this.modal.modal.inert = this.context === 'photo';
    }

    _leaveFull() {
        if (!this.isOpen && !this.isExiting) return;
        void super.close();
        this.modal.modal.inert = false;
    }

    async open(focus = null) {
        this._commitContext();
        this.place = GlobeHorizon.placeOf(focus);
        this._label();
        await this.settle(2);
    }

    async close() {
        await this.settle(0);
    }

    _onOverlayClosed() {
        super._onOverlayClosed(this.stage === 0);
    }

    async _applyCurrentFilters(...range) {
        if (this.modal.isOpen) {
            this.nextContext = 'gallery';
            void this.modal.close();
        }
        await super._applyCurrentFilters(...range);
    }

    // ── context switching ──

    /** @param {'gallery' | 'photo'} context */
    enter(context) {
        if (context !== 'photo') this._cancelPhotoWarm();
        if (this.p > 0.001) {
            this.nextContext = context;
            if (this.stage > 0 || !this.spring) void this.settle(0);
            return;
        }
        this.nextContext = null;
        const changed = this.context !== context;
        this.context = context;
        if (context === 'gallery') {
            this.place = null;
            this._label();
        }
        if (changed || context === 'photo') this.measure();
        if (context === 'photo') this._schedulePhotoWarm();
    }

    _commitContext() {
        if (!this.nextContext || this.p > 0.001) return;
        this.context = this.nextContext;
        this.nextContext = null;
        if (this.context === 'gallery') {
            this._cancelPhotoWarm();
            this.place = null;
            this._label();
        }
        this.measure();
        if (this.context === 'photo') this._schedulePhotoWarm();
    }

    /** Photo changed in the viewer. */
    show(image) {
        const before = this.place;
        const prevLabel = before?.label || '';
        this.place = GlobeHorizon.placeOf(image, this.modal.formatLocationWithState(image));
        const nextLabel = this.place?.label || '';
        this._label();
        this.modal.modal.classList.toggle('has-place', Boolean(this.place));
        if (this.stage === 0) return;
        this.fadeName(1);
        const moved = Boolean(
            this.place && before
            && (this.place.lat !== before.lat || this.place.lng !== before.lng)
        );
        this.rolling = Boolean(moved && this.globeMap && !this.modal.prefersReducedMotion());
        this._paint(this.p);
        if (this.globeMap) void this._aim(GlobeHorizon.TURN_MS);
        if (this.stage === 1 && nextLabel && nextLabel !== prevLabel && !this.modal.prefersReducedMotion()) {
            this._animatePlaceLabel(this.rolling, Boolean(prevLabel));
        }
    }

    _animatePlaceLabel(rolling, hadLabel) {
        this._cancelLabelAnimation();
        const { duration, rollingDelay, startOpacity } = GlobeHorizon.LABEL_SWAP;
        this._labelAnimation = this.placeLabel.animate(
            [{ opacity: hadLabel ? startOpacity : 0 }, {}],
            {
                duration,
                delay: rolling ? rollingDelay : 0,
                easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
                fill: 'backwards'
            }
        );
        this._labelAnimation.onfinish = () => { this._labelAnimation = null; };
        this._labelAnimation.oncancel = () => { this._labelAnimation = null; };
    }

    _cancelLabelAnimation() {
        if (!this._labelAnimation) return;
        this._labelAnimation.cancel();
        this._labelAnimation = null;
    }

    _label() {
        this.placeLabel.textContent = this.place?.label || '';
        this.forgetTitle();
        this._syncFocus();
    }

    _syncFocus() {
        const { place } = this;
        const image = place && this.imageService.getImageById(this.modal.currentImageId);
        this.globeMap?.markers.setFocus(place
            ? { lng: place.lng, lat: place.lat, key: image ? this._locationKeyFor(image) : '' }
            : null);
    }

    /** @returns {{ lat: number, lng: number, label: string } | null} */
    static placeOf(source, label = '') {
        const read = (value) => (value === null || value === undefined || value === '' ? NaN : Number(value));
        const lat = read(source?.latitude);
        const lng = read(source?.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, label } : null;
    }

    // ── globe lifecycle ──

    _schedulePhotoWarm() {
        if (this.globeMap || this._loadingRun || this.loading) return;
        if (window.navigator?.connection?.saveData) return;
        this._cancelPhotoWarm();
        this._warmTimer = window.setTimeout(() => {
            this._warmTimer = 0;
            if (this.context !== 'photo' || !this.modal.isOpen || this.nextContext === 'gallery') return;
            if (this.globeMap || this._loadingRun || this.loading) return;
            void this._load();
        }, GlobeHorizon.PHOTO_WARM_DELAY_MS);
    }

    _cancelPhotoWarm() {
        if (!this._warmTimer) return;
        window.clearTimeout(this._warmTimer);
        this._warmTimer = 0;
    }

    _wake() {
        if (this.globeMap) void this._aim(0);
        else void this._load();
    }

    async _ensureGlobe() {
        this.loading = this.loading || super._ensureGlobe().catch((error) => {
            this.loading = null;
            throw error;
        });
        const globe = await this.loading;
        if (!this._bound) {
            this._bound = true;
            globe.map.on('render', () => {
                if (this.p > 0.001) this._placeMark();
            });
            this._syncFocus();
        }
        return globe;
    }

    _load() {
        this._cancelPhotoWarm();
        if (this._loadingRun) return this._loadingRun;
        this._loadingRun = (async () => {
            try {
                this.prefetch();
                await this._ensureGlobe();
                await this._aim(0);
                const visible = this.p > 0 || this.stage > 0;
                this.globeMap.setActive(visible);
                if (!visible) this.globeMap.map.redraw();
                this._paint(this.p);
                this.root.classList.add('is-ready');
            } catch (error) {
                console.error('[GlobeHorizon] failed to load the globe', error);
            } finally {
                this._loadingRun = null;
            }
        })();
        return this._loadingRun;
    }

    async _aim(duration) {
        const globe = this.globeMap;
        if (!globe) return;
        const ms = this.modal.prefersReducedMotion() ? 0 : duration;
        const center = this.place ? this._aimAt(this.place) : globe.map.getCenter();
        globe.setSpin(false);
        if (ms === 0) {
            globe.fit(center);
            this.root.classList.remove('is-turning');
            this.rolling = false;
            if (this.p > 0.001) this._placeMark();
            if (!this.place) globe.setSpin(true);
            return;
        }
        this.root.classList.add('is-turning');
        const arrived = await globe.turnTo(center, ms);
        if (!arrived) return;
        this.root.classList.remove('is-turning');
        this.rolling = false;
        if (this.p > 0.001) this._placeMark();
        if (!this.place) globe.setSpin(true);
    }

    // ── input ──

    _bindPulls() {
        this._bindPull(this.grip, true);

        const beside = (event) => {
            if (this.stage !== 2) return false;
            const point = event.touches?.[0] || event;
            const box = this.sceneContainer.getBoundingClientRect();
            const x = point.clientX - box.left;
            const y = point.clientY - box.top;
            if (this.globeMap) return !this.globeMap.surfaceAt(x, y);
            this._ensureMeasured();
            return Math.hypot(x - this.view.width / 2, y - this.view.height / 2) > this.view.radius;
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
            this._startPull(event, true);
        }, { capture: true });

        this.sceneContainer.addEventListener('wheel', () => {
            this.root.classList.add('is-exploring');
        }, { passive: true });
    }

    _bindPull(handle, tapToDismiss = false) {
        if (!handle) return;
        handle.addEventListener('pointerdown', (event) => {
            if (event.isPrimary && event.button === 0) {
                event.stopPropagation();
                this._startPull(event, tapToDismiss);
            }
        });
    }

    _startPull(start, tapToDismiss = false) {
        this._dropPull();
        const along = (event) => (
            this.context === 'photo'
                ? start.clientY - event.clientY
                : start.clientX - event.clientX
        );
        const listening = new AbortController();
        let last = { at: start.timeStamp, px: 0 };
        let pace = 0;
        let moved = false;
        let maxTravel = 0;

        const move = (event) => {
            if (event.pointerId !== start.pointerId) return;
            maxTravel = Math.max(maxTravel, Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY));
            const px = along(event);
            if (!moved && Math.abs(px) < 14) return;
            moved = true;
            pace = pace * 0.35 + ((px - last.px) / Math.max(6, event.timeStamp - last.at)) * 0.65;
            last = { at: event.timeStamp, px };
            this.drag(px);
        };

        const end = (event) => {
            if (event.pointerId !== start.pointerId) return;
            listening.abort();
            this.pulling = null;
            if (moved) {
                const flick = event.type === 'pointerup' && event.timeStamp - last.at < 90 ? pace : 0;
                this.release(flick);
                return;
            }
            if (!tapToDismiss || event.type !== 'pointerup' || maxTravel >= 18 || this.stage !== 2) return;
            if (this.pendingPick) {
                this._hidePickConfirm();
                return;
            }
            if (this.intersectPicker && !this.intersectPicker.classList.contains('hidden')) {
                this._hideIntersectPicker();
                return;
            }
            this._suppressBackdropClick(event.clientX, event.clientY);
            void this.close();
        };

        const { signal } = listening;
        window.addEventListener('pointermove', move, { signal });
        window.addEventListener('pointerup', end, { signal });
        window.addEventListener('pointercancel', end, { signal });
        this.pulling = listening;
    }

    _dropPull() {
        this.pulling?.abort();
        this.pulling = null;
        if (this.pull) this.release(0);
    }

    /** Block only the trailing synthetic click after a touch/pointer backdrop dismissal. */
    _suppressBackdropClick(clientX, clientY) {
        const block = (event) => {
            if (Math.hypot(event.clientX - clientX, event.clientY - clientY) > 36) return;
            event.preventDefault();
            event.stopPropagation();
            cleanup();
        };
        const cleanup = () => {
            window.clearTimeout(timer);
            document.removeEventListener('click', block, true);
            document.removeEventListener('pointerdown', cleanup, true);
            document.removeEventListener('touchstart', cleanup, true);
        };
        document.addEventListener('click', block, true);
        document.addEventListener('pointerdown', cleanup, true);
        document.addEventListener('touchstart', cleanup, true);
        const timer = window.setTimeout(cleanup, 350);
    }

    _bindTaps() {
        document.addEventListener('click', (event) => {
            if (this.stage !== 1 || event.target?.closest?.('#control-menu')) return;
            const { cx, cy, r } = this._pose(this.p);
            const onDisc = Math.hypot(event.clientX - cx, event.clientY - cy) <= r;
            event.preventDefault();
            event.stopPropagation();
            void this.settle(onDisc ? 2 : 0);
        }, true);

        document.addEventListener('keydown', (event) => {
            if (event.ctrlKey || event.metaKey || event.altKey) return;
            if (event.target?.closest?.('input, textarea, [contenteditable]')) return;
            if (event.key === 'Escape' && this.stage > 0) {
                event.stopImmediatePropagation();
                if (this.pendingPick) {
                    this._hidePickConfirm();
                    return;
                }
                if (this.intersectPicker && !this.intersectPicker.classList.contains('hidden')) {
                    this._hideIntersectPicker();
                    return;
                }
                void this.close();
            } else if (event.key === 'g' && this.stage < 2) {
                this.advance();
            }
        }, true);
    }

    /** Hidden side globe on gallery: swiping left sweeps the full-screen globe over. */
    _bindGallery() {
        let gesture = null;
        document.addEventListener('touchstart', (event) => {
            const [touch] = event.touches;
            const ready = Boolean(touch)
                && this.context === 'gallery'
                && !this.nextContext
                && this.stage === 0
                && !this.modal.isOpen
                && !window.controlMenu?.isOpen
                && event.touches.length === 1;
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
                const dx = touch.clientX - gesture.startX;
                const dy = touch.clientY - gesture.startY;
                if (Math.hypot(dx, dy) < 20) return;
                // Only engage on a deliberate leftward swipe; leave taps, vertical scroll, and back-swipe untouched.
                gesture.axis = dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.6 ? 'x' : 'y';
                gesture.originX = touch.clientX;
                return;
            }
            if (gesture.axis === 'x') this.drag(gesture.originX - touch.clientX);
        }, { passive: true });

        const finish = (cancelled) => {
            if (gesture?.axis === 'x' && this.pull) {
                this.release(cancelled ? 0 : -FrameModal.releasePace(gesture).vx);
            }
            gesture = null;
        };
        document.addEventListener('touchend', () => finish(false), { passive: true });
        document.addEventListener('touchcancel', () => finish(true), { passive: true });
    }
}

GlobeHorizon.TURN_MS = 620;
GlobeHorizon.PHOTO_WARM_DELAY_MS = 200;
GlobeHorizon.LABEL_SWAP = { duration: 180, rollingDelay: 80, startOpacity: 0.35 };

window.GlobeHorizon = GlobeHorizon;
