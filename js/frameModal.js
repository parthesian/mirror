/**
 * The photo viewer for the globe prototype.
 *
 * Swiping moves two frames that sit over the real photo. Both are laid out at
 * their own resting box, so a tall photo and a wide one trade places without
 * the page reflowing under the finger. The next photo becomes current the
 * moment the finger lets go, and the frames only finish the movement.
 *
 * Left and right change photos. Up raises the globe. Down puts the photo back.
 */
class FrameModal extends Modal {
    constructor(...services) {
        super(...services);
        this.info = this.modal.querySelector('.modal-info');
        this.facts = this.modal.querySelector('.modal-facts');
        this.captionFields = [
            this.modalLocation,
            this.modalCountryRow,
            this.modalDateRow,
            this.modalCameraRow,
            this.modalFilmRow
        ];
        this.deck = document.createElement('div');
        this.deck.className = 'frame-deck';
        this.deck.setAttribute('aria-hidden', 'true');
        this.modalContent.appendChild(this.deck);
        /** @type {GlobeHorizon | null} */
        this.horizon = null;
        this.transit = null;
        this.pull = 0;
        this.raise = 0;
        this.lift = FrameModal.LEVEL;
        this.modalLocation.addEventListener('click', (event) => {
            if (this.horizon.stage > 0) return;
            event.stopPropagation();
            this.horizon.advance();
        });
        this.setStyle(window.PhotoStyles.fromSearch(window.location.search));
    }

    get style() {
        return window.PhotoStyles.STYLES[this.styleName];
    }

    setStyle(name) {
        this.land();
        this.styleName = name;
        this.modal.dataset.photoStyle = name;
    }

    // ── layout ──

    /** The caption's reserved height is what keeps a tall photo from pushing it off a short screen. */
    verticalPhotoMetrics() {
        const metrics = super.verticalPhotoMetrics();
        const room = this._captionTop() - metrics.minOffset;
        return { ...metrics, maxHeight: Math.max(120, Math.min(metrics.maxHeight, room)) };
    }

    /** Photo and caption are placed as one block, like a print in a mat. */
    computePhotoOffset(photoHeight) {
        const { minOffset } = this.verticalPhotoMetrics();
        return Math.max(minOffset, Math.round((this._captionTop() - photoHeight) * 0.54));
    }

    /** Lowest place the caption can start and still fit. */
    _captionTop() {
        const foot = parseFloat(getComputedStyle(this.modalContent).paddingBottom) || 0;
        const caption = parseFloat(getComputedStyle(this.info).minHeight) || 0;
        return this.modalContent.clientHeight - foot - caption;
    }

    _frameBox() {
        const { offsetLeft, offsetTop } = this.modalImageContainer;
        const photo = this.modalImage;
        return {
            left: offsetLeft + photo.offsetLeft,
            top: offsetTop + photo.offsetTop,
            width: photo.offsetWidth,
            height: photo.offsetHeight
        };
    }

    /** Where the current photo rests, and how it moves when the globe comes up under it. */
    _seat() {
        const box = this._frameBox();
        return { box, lift: this.isVerticalModal() ? this._liftOf(box) : FrameModal.LEVEL };
    }

    /** The same for another photo, measured by the layout itself and put back before paint. */
    _seatFor(image) {
        const title = this.modalLocation.textContent;
        this.applyPhotoPlacement(image);
        this.modalLocation.textContent = this.formatLocationWithState(image) || title;
        const seat = this._seat();
        this.modalLocation.textContent = title;
        this.applyPhotoPlacement(this.imageService.getImageById(this.currentImageId));
        return seat;
    }

    /**
     * Photo and place name slide up to the middle of the room above the globe.
     * The photo only shrinks where a small screen cannot hold it.
     */
    _liftOf(box) {
        const head = this.getSafeAreaTop() + 12;
        const foot = window.innerHeight * this.horizon.domeTop - 18;
        const caption = (parseFloat(getComputedStyle(this.info).paddingTop) || 0) + this.modalLocation.offsetHeight;
        const scale = Math.min(1, (foot - head - caption) / box.height);
        const height = box.height * scale;
        const top = Math.min(box.top, head + (foot - head - height - caption) / 2);
        const y = top + height / 2 - (box.top + box.height / 2);
        return { y, scale, caption: top + height - (box.top + box.height) };
    }

    static setLift(node, { y, scale }, raise) {
        node.style.translate = raise > 0 ? `0 ${y * raise}px` : '';
        node.style.scale = raise > 0 && scale < 1 ? String(1 - (1 - scale) * raise) : '';
    }

    // ── frames ──

    _frame(image, box, className) {
        const loaded = (url) => (url && this.imagePreloader.isImageLoaded(url) ? url : null);
        const thumb = loaded(image.thumbnailUrl);
        const source = loaded(image.url) || thumb;
        const frame = document.createElement('div');
        frame.className = `frame ${className}`;
        frame.classList.toggle('is-blank', !source);
        for (const side of ['left', 'top', 'width', 'height']) frame.style[side] = `${box[side]}px`;
        if (source) {
            const photo = document.createElement('img');
            photo.alt = '';
            photo.src = source;
            frame.appendChild(photo);
        }
        const veil = document.createElement('span');
        veil.className = 'frame-veil';
        if (source) veil.style.setProperty('--frame-photo', `url("${thumb || source}")`);
        frame.appendChild(veil);
        this.deck.appendChild(frame);
        return { node: frame, veil };
    }

    /** @param {1 | -1} dir 1 is next. @param {object | null} image null at either end of the roll */
    _begin(dir, image) {
        const from = this._seat();
        const to = image ? this._seatFor(image) : null;
        const current = this.imageService.getImageById(this.currentImageId);
        this.transit = {
            dir,
            image,
            t: 0,
            committed: false,
            spring: null,
            scene: { dir, view: this.modalContent.clientWidth, leave: from.box, enter: to?.box || null },
            leave: { ...this._frame(current, from.box, 'is-leaving'), lift: from.lift },
            enter: to ? { ...this._frame(image, to.box, 'is-entering'), lift: to.lift } : null
        };
        this.deck.classList.toggle('is-stacked', Boolean(this.style.under));
        this.modal.classList.add('is-in-transit');
        this._placeSheet();
        this._paint(0);
    }

    _paint(t) {
        const { scene, leave, enter, committed } = this.transit;
        this.transit.t = t;
        const pose = this.style.pose(t, scene);
        FrameModal.setPose(leave, enter ? pose.leave : { x: pose.leave.x * 0.3 });
        if (enter) FrameModal.setPose(enter, pose.enter);
        if (!committed) {
            this.modalDetails.style.opacity = String(enter ? 1 - window.PhotoStyles.ramp(0, 0.45, t) : 1);
        }
    }

    static setPose({ node, veil }, { x = 0, y = 0, scale = 1, rotate = 0, opacity = 1, veil: cover = 0 }) {
        node.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${rotate}deg) scale(${scale})`;
        node.style.opacity = String(opacity);
        veil.style.opacity = String(cover);
    }

    /** End the movement now and show the real photo. */
    land() {
        const { transit } = this;
        if (!transit) return;
        this.transit = null;
        transit.spring?.stop();
        this.deck.replaceChildren();
        this.modal.classList.remove('is-in-transit');
        this.modalDetails.style.opacity = '';
    }

    async _run(to, velocity) {
        const { transit } = this;
        const speed = to ? this.style.speed : 22;
        transit.spring?.stop();
        transit.spring = window.Spring.run({
            from: transit.t,
            to,
            velocity,
            speed,
            onFrame: (t) => this._paint(Math.min(1, Math.max(0, t)))
        });
        const settled = await transit.spring.done;
        if (!settled || this.transit !== transit) return;
        // The frame stays up until the photo beneath it can paint.
        await Promise.race([
            this.modalImage.decode().catch(() => {}),
            new Promise((resolve) => { window.setTimeout(resolve, 260); })
        ]);
        if (this.transit === transit) this.land();
    }

    // ── changing photos ──

    showNextImage() {
        return this.step(1);
    }

    showPreviousImage() {
        return this.step(-1);
    }

    /** @param {1 | -1} dir @param {number} velocity progress per second at release */
    async step(dir, velocity = 0) {
        if (!this.currentImageId || this.isNavigating) return;
        this.isNavigating = true;
        try {
            const found = await this.getAdjacentImage(this.currentImageId, dir > 0 ? 'next' : 'previous');
            if (!this.isOpen) return;
            if (!found) {
                this._revert();
                return;
            }
            const image = this.imageService.getImageById(found.id) || found;
            const dragged = this.transit && !this.transit.committed && this.transit.image?.id === image.id;
            if (!dragged) this.land();
            super.clearPhotoMotion();
            if (!dragged && !this.prefersReducedMotion()) this._begin(dir, image);
            if (this.transit) this.transit.committed = true;
            this.modalDetails.style.opacity = '';
            this._captionDue = !this.prefersReducedMotion();
            this.currentImageId = image.id;
            this.loadImageContent(image);
            if (this.transit) void this._run(1, velocity);
        } finally {
            this.isNavigating = false;
        }
    }

    _revert() {
        if (this.transit && !this.transit.committed) void this._run(0, 0);
    }

    prefetchAdjacentImages(imageId) {
        super.prefetchAdjacentImages(imageId);
        for (const direction of ['previous', 'next']) {
            const url = this.peekAdjacentImage(imageId, direction)?.url;
            if (!url) continue;
            this.imagePreloader.preloadImage(url).then(() => {
                this.imagePreloader.getLoadedImage(url)?.decode().catch(() => {});
            });
        }
    }

    loadImageContent(image) {
        super.loadImageContent(image);
        this._settleLift();
    }

    _settleLift() {
        this.lift = this._seat().lift;
        this._placeSheet();
    }

    renderDetails(image) {
        super.renderDetails(image);
        this.horizon.show(image);
        this._settleLift();
        if (!this._captionDue) return;
        this._captionDue = false;
        const { from, duration, delay, stagger } = this.style.caption;
        this.captionFields
            .filter((field) => !field.classList.contains('hidden'))
            .forEach((field, index) => {
                field.animate([{ opacity: 0, ...from }, {}], {
                    duration,
                    delay: delay + index * stagger,
                    easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
                    fill: 'backwards'
                });
            });
    }

    // ── open and close ──

    open(imageId) {
        this.land();
        this._captionDue = false;
        const shown = super.open(imageId);
        this.horizon?.enter('photo');
        return shown;
    }

    close() {
        const { isOpen } = this;
        const closed = super.close();
        if (isOpen) {
            this.modal.classList.remove('is-pulled');
            this.modal.style.opacity = '';
            this.horizon.enter('gallery');
        }
        return closed;
    }

    _onOverlayClosed() {
        this.land();
        this.raise = 0;
        this._setPull(0);
        super._onOverlayClosed();
    }

    onViewportChange() {
        this.land();
        super.onViewportChange();
        this.horizon?.measure();
        if (this.isOpen) this._settleLift();
    }

    // ── gestures ──

    /** The whole screen, because the sheet shrinks while the globe is up. */
    get gestureSurface() {
        return this.modal;
    }

    trackPhotoDrag(gesture, x, y) {
        if (this.isPhotoZoomed()) {
            super.trackPhotoDrag(gesture, x, y);
            return;
        }
        if (gesture.multiTouch || gesture.zoomed || gesture.axis === 'cancelled') return;
        FrameModal.trackVelocity(gesture, x, y);
        if (!gesture.axis) {
            const dx = x - gesture.startX;
            const dy = y - gesture.startY;
            if (Math.hypot(dx, dy) < 9) return;
            gesture.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
            gesture.originX = x;
            gesture.originY = y;
            if (gesture.axis === 'x') {
                this.horizon.land();
                this.land();
            }
            return;
        }
        if (gesture.axis === 'x') this._scrub(x - gesture.originX);
        else this._dragVertically(gesture.originY - y);
    }

    static trackVelocity(gesture, x, y) {
        const now = performance.now();
        const { x: px, y: py, at, vx, vy } = gesture.pace
            || { x: gesture.startX, y: gesture.startY, at: gesture.startTime, vx: 0, vy: 0 };
        const dt = Math.max(6, now - at);
        gesture.pace = {
            x,
            y,
            at: now,
            vx: vx * 0.35 + ((x - px) / dt) * 0.65,
            vy: vy * 0.35 + ((y - py) / dt) * 0.65
        };
    }

    /** Release speed in px per ms. A finger that stopped before lifting has none. */
    static releasePace(gesture) {
        const { pace } = gesture;
        return pace && performance.now() - pace.at < 90 ? pace : { vx: 0, vy: 0 };
    }

    _scrub(dx) {
        const dir = dx < 0 ? 1 : -1;
        if (!this.transit || (dx && this.transit.dir !== dir)) {
            this.land();
            const next = this.peekAdjacentImage(this.currentImageId, dir > 0 ? 'next' : 'previous');
            this._begin(dir, next ? this.imageService.getImageById(next.id) || next : null);
        }
        this._paint(Math.min(1, Math.abs(dx) / this.style.span(this.transit.scene)));
    }

    _dragVertically(up) {
        const raising = up > 0 || this.horizon.stage > 0;
        this.horizon.drag(raising ? up : 0);
        this._setPull(raising ? 0 : -up);
    }

    _setPull(px) {
        this.pull = px;
        this._placeSheet();
    }

    /** The globe is coming up, and the photo makes room for it. @param {number} raise 0 to 1 */
    recede(raise) {
        // A photo that is fading out keeps its place.
        if (raise === this.raise || !this.isOpen) return;
        if (this.raise === 0) this.lift = this._seat().lift;
        this.raise = raise;
        this._placeSheet();
    }

    _placeSheet() {
        const { raise, pull, lift, transit } = this;
        const pinned = raise > 0 && Boolean(this.horizon?.pins);
        const vertical = this.isVerticalModal();
        const slide = pinned ? 0 : raise;
        this.modal.classList.toggle('is-raised', raise > 0);
        this.modal.classList.toggle('is-pinned', pinned);
        this.modal.classList.toggle('is-pulled', pull > 0);
        this.modal.style.opacity = pull > 0 ? String(1 - Math.min(0.55, pull / 520)) : '';
        this.modalContent.style.transform = pull > 0
            ? `translate3d(0, ${pull * 0.7}px, 0) scale(${1 - Math.min(pull, 400) / 2600})`
            : '';
        FrameModal.setLift(this.modalImageContainer, lift, slide);
        if (transit) FrameModal.setLift(transit.leave.node, transit.leave.lift, slide);
        if (transit?.enter) FrameModal.setLift(transit.enter.node, transit.enter.lift, slide);
        const caption = vertical ? lift.caption : -window.innerHeight * 0.12;
        this.info.style.translate = slide > 0 ? `0 ${caption * slide}px` : '';
        this.info.style.opacity = pinned ? String(1 - window.PhotoStyles.ramp(0, 0.4, raise)) : '';
        this.facts.style.opacity = slide > 0 && vertical ? String(1 - Math.min(1, slide * 1.5)) : '';
    }

    settleGesture(gesture) {
        const { vx, vy } = FrameModal.releasePace(gesture);
        if (gesture.axis === 'x' && this.transit && !this.transit.committed) {
            const { dir, t, image, scene } = this.transit;
            const pace = -dir * vx;
            if (image && (pace > 0.3 || (t > 0.3 && pace > -0.2))) {
                void this.step(dir, (pace * 1000) / this.style.span(scene));
            } else {
                this._revert();
            }
            return;
        }
        if (gesture.axis !== 'y') return;
        if (this.pull > 80 || (this.pull > 24 && vy > 0.5)) {
            this.close();
            return;
        }
        if (this.pull > 0) {
            window.Spring.run({ from: this.pull, to: 0, speed: 20, onFrame: (px) => this._setPull(px) });
        }
        this.horizon.release(-vy);
    }

    releasePhotoDrag() {
        this._revert();
        this._setPull(0);
        this.horizon.release(0);
    }

    clearPhotoMotion() {
        if (this.transit && !this.transit.committed) this.land();
        super.clearPhotoMotion();
    }

    takePhotoDoubleTap(gesture, dx, dy) {
        return this.horizon.stage === 0 && super.takePhotoDoubleTap(gesture, dx, dy);
    }

    /** Scrolling down raises the globe, scrolling up lowers it and then leaves the photo. */
    addDismissGesture() {
        let pulled = 0;
        let quietAfter = 0;
        this.modal.addEventListener('wheel', (event) => {
            if (!this.isOpen || Modal.isBrowserZoomWheel(event)) return;
            const now = performance.now();
            if (now < quietAfter) {
                quietAfter = Math.max(quietAfter, now + 120);
                return;
            }
            pulled = Math.sign(event.deltaY) === Math.sign(pulled) ? pulled + event.deltaY : event.deltaY;
            if (Math.abs(pulled) < 140) return;
            const down = pulled > 0;
            pulled = 0;
            quietAfter = now + 420;
            if (down) this.horizon.advance();
            else if (this.horizon.stage > 0) void this.horizon.settle(0);
            else this.close();
        }, { passive: true });
    }
}

/** A photo the globe leaves where it is. */
FrameModal.LEVEL = { y: 0, scale: 1, caption: 0 };

window.FrameModal = FrameModal;
