/**
 * FrameModal - Photo viewer with the develop swipe transition and vertical
 * photo-to-globe gestures.
 *
 * Swiping moves two frames laid out at their own resting boxes so photos of
 * different aspect ratios trade places without reflow. Left/right develops
 * between photos, up raises the globe under the photo, down closes the viewer.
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
        this._pullSpring = null;
        this.raise = 0;
        this.lift = FrameModal.LEVEL;
        this._captionDue = false;
        this.modalLocation.addEventListener('click', (event) => {
            if (!this.horizon?.place || this.horizon.stage > 0) return;
            event.stopPropagation();
            this.horizon.advance();
        });
    }

    // ── layout ──

    /** Reserve caption room so tall photos never push metadata off short screens. */
    verticalPhotoMetrics() {
        const metrics = super.verticalPhotoMetrics();
        const room = this._captionTop() - metrics.minOffset;
        return { ...metrics, maxHeight: Math.max(120, Math.min(metrics.maxHeight, room)) };
    }

    /** Place photo and caption together as one balanced mat block. */
    computePhotoOffset(photoHeight) {
        const { minOffset } = this.verticalPhotoMetrics();
        return Math.max(minOffset, Math.round((this._captionTop() - photoHeight) * 0.54));
    }

    /** Lowest vertical coordinate where the caption can start without overflowing. */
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

    /** True when the open photo hands its place name onto the raised globe. */
    get handsOver() {
        return Boolean(this.horizon?.place);
    }

    /** Current photo resting box and how it lifts when the globe rises beneath it. */
    _seat(handsOver = this.handsOver) {
        const box = this._frameBox();
        return { box, lift: this.isVerticalModal() ? this._liftOf(box, handsOver) : FrameModal.LEVEL };
    }

    /** Measure another photo's exact resting seat and restore before paint. */
    _seatFor(image) {
        this.adoptThumbAspect(image);
        const title = this.modalLocation.textContent;
        this.applyPhotoPlacement(image);
        this.modalLocation.textContent = this.formatLocationWithState(image) || title;
        const handsOver = Boolean(window.GlobeHorizon?.placeOf(image));
        const seat = this._seat(handsOver);
        this.modalLocation.textContent = title;
        const current = this.imageService.getImageById(this.currentImageId);
        if (current) this.applyPhotoPlacement(current);
        return seat;
    }

    /**
     * Slide the photo into the space above the lower globe.
     * With the place name on the globe, the photo gets the full space above it.
     */
    _liftOf(box, handsOver = this.handsOver) {
        if (handsOver) {
            const head = this.getSafeAreaTop() + 20;
            const foot = window.innerHeight * this.horizon.domeTop - 28;
            const scale = box.height > 0 ? Math.min(1, (foot - head) / box.height) : 1;
            const height = box.height * scale;
            const top = Math.min(box.top, head + (foot - head - height) / 2);
            return {
                y: top + height / 2 - (box.top + box.height / 2),
                scale,
                caption: top + height - (box.top + box.height)
            };
        }
        const head = this.getSafeAreaTop() + 12;
        const foot = window.innerHeight * this.horizon.domeTop - 18;
        const caption = (parseFloat(getComputedStyle(this.info).paddingTop) || 0) + this.modalLocation.offsetHeight;
        const scale = box.height > 0 ? Math.min(1, (foot - head - caption) / box.height) : 1;
        const height = box.height * scale;
        const top = Math.min(box.top, head + (foot - head - height - caption) / 2);
        const y = top + height / 2 - (box.top + box.height / 2);
        return { y, scale, caption: top + height - (box.top + box.height) };
    }

    /** Where the place name's text rests in the viewer, before any lift. */
    titleBox() {
        let left = 0;
        let top = 0;
        for (let node = this.modalLocation; node; node = node.offsetParent) {
            left += node.offsetLeft;
            top += node.offsetTop;
        }
        const text = document.createRange();
        text.selectNodeContents(this.modalLocation);
        const { width } = text.getBoundingClientRect();
        const height = this.modalLocation.offsetHeight;
        return {
            x: left + width / 2,
            y: top + height / 2,
            width,
            color: getComputedStyle(this.modalLocation).color
        };
    }

    static setLift(node, { y, scale }, raise) {
        node.style.translate = raise > 0 ? `0 ${y * raise}px` : '';
        node.style.scale = raise > 0 && scale < 1 ? String(1 - (1 - scale) * raise) : '';
    }

    // ── develop transition frames ──

    _frame(image, box, className, withVeil) {
        const loaded = (url) => (url && this.imagePreloader.isImageLoaded(url) ? url : null);
        const source = loaded(image.url) || loaded(image.thumbnailUrl);
        const frame = document.createElement('div');
        frame.className = `frame ${className}`;
        frame.classList.toggle('is-blank', !source || !this.photoAspectResolved(image));
        frame.style.left = `${box.left}px`;
        frame.style.top = `${box.top}px`;
        frame.style.width = `${box.width}px`;
        frame.style.height = `${box.height}px`;
        if (source) {
            const photo = document.createElement('img');
            photo.alt = '';
            photo.src = source;
            frame.appendChild(photo);
        }
        let veil = null;
        if (withVeil) {
            veil = document.createElement('span');
            veil.className = 'frame-veil';
            frame.appendChild(veil);
        }
        this.deck.appendChild(frame);
        return { node: frame, veil };
    }

    /** @param {1 | -1} dir 1 is next. @param {object | null} image null at either end of the roll */
    _begin(dir, image) {
        const from = this._seat();
        const to = image ? this._seatFor(image) : null;
        const current = this.imageService.getImageById(this.currentImageId);
        const nextLabel = image
            ? window.GlobeHorizon?.placeOf(image, this.formatLocationWithState(image))?.label || ''
            : '';
        const samePlace = Boolean(
            image && this.horizon?.stage > 0 && nextLabel && nextLabel === (this.horizon.place?.label || '')
        );
        this.transit = {
            dir,
            image,
            samePlace,
            t: 0,
            committed: false,
            spring: null,
            span: Math.max(1, this.modalContent.clientWidth * FrameModal.DEVELOP_SPAN),
            leave: { ...this._frame(current, from.box, 'is-leaving', false), lift: from.lift },
            enter: to ? { ...this._frame(image, to.box, 'is-entering', true), lift: to.lift } : null
        };
        this.modal.classList.add('is-in-transit');
        this._placeSheet();
        this._paint(0);
    }

    _paint(t) {
        const { dir, leave, enter, committed, samePlace } = this.transit;
        const { ramp } = window.Spring;
        this.transit.t = t;
        if (enter) {
            FrameModal.setPose(leave, -dir * 26 * t, 1 - ramp(0, 0.4, t), 0);
            FrameModal.setPose(enter, 0, ramp(0.16, 0.46, t), 1 - ramp(0.24, 1, t));
        } else {
            FrameModal.setPose(leave, -dir * 26 * t * 0.3, 1, 0);
        }
        if (!committed) {
            this.modalDetails.style.opacity = String(enter ? 1 - ramp(0, 0.45, t) : 1);
            if (!samePlace) {
                this.horizon?.fadeName(enter ? 1 - ramp(0, 0.55, t) * 0.65 : 1);
            }
        }
    }

    static setPose({ node, veil }, x, opacity, veilOpacity) {
        node.style.transform = `translate3d(${x}px, 0, 0)`;
        node.style.opacity = String(opacity);
        if (veil) veil.style.opacity = String(veilOpacity);
    }

    /** End the movement immediately and reveal the underlying photo element. */
    land() {
        const { transit } = this;
        if (!transit) return;
        this.transit = null;
        transit.spring?.stop();
        this.deck.replaceChildren();
        this.modal.classList.remove('is-in-transit');
        this.modalDetails.style.opacity = '';
        this.horizon?.fadeName(1);
    }

    async _run(to, velocity) {
        const { transit } = this;
        transit.spring?.stop();
        transit.spring = window.Spring.run({
            from: transit.t,
            to,
            velocity,
            speed: to ? FrameModal.DEVELOP_SPEED : 22,
            onFrame: (t) => this._paint(Math.min(1, Math.max(0, t)))
        });
        const settled = await transit.spring.done;
        if (!settled || this.transit !== transit) return;
        if (to > 0) {
            await Promise.race([
                this.modalImage.decode().catch(() => {}),
                new Promise((resolve) => { window.setTimeout(resolve, 260); })
            ]);
        }
        if (this.transit === transit) this.land();
    }

    // ── photo navigation ──

    showNextImage() {
        return this.step(1);
    }

    showPreviousImage() {
        return this.step(-1);
    }

    /** @param {1 | -1} dir @param {number} velocity progress per second at release */
    async step(dir, velocity = 0) {
        if (!this.currentImageId) return;
        const originId = this.currentImageId;
        if (this._pendingStep && this._pendingStep.dir === dir && this._pendingStep.originId === originId) {
            this._revert();
            return;
        }

        const direction = dir > 0 ? 'next' : 'previous';
        const token = ++this._navToken;
        this._pendingStep = { token, dir, originId };
        this.isNavigating = true;

        // Avoid freezing an edge rubber-band drag off-center while waiting on the next page.
        if (this.transit && !this.transit.committed && !this.transit.image
            && !this.peekAdjacentImage(originId, direction)) {
            this._revert();
        }

        try {
            const found = await this.getAdjacentImage(originId, direction);
            if (!this.isOpen || this._navToken !== token || this.currentImageId !== originId) return;
            if (!found) {
                this._revert();
                return;
            }
            const image = this.imageService.getImageById(found.id) || found;
            const dragged = Boolean(
                this.transit && !this.transit.committed && this.transit.image?.id === image.id
            );
            if (!dragged) this.land();
            super.clearPhotoMotion();
            if (!dragged && !this.prefersReducedMotion()) this._begin(dir, image);
            if (this.transit) this.transit.committed = true;
            this.modalDetails.style.opacity = '';
            this._captionDue = !this.prefersReducedMotion();
            this.currentImageId = image.id;
            this.loadImageContent(image);
            if (this.transit) void this._run(1, dragged ? velocity : 0);
        } catch (error) {
            console.error('FrameModal: failed to load adjacent image', error);
            if (this._navToken === token) this._revert();
        } finally {
            if (this._pendingStep?.token === token) {
                this._pendingStep = null;
                this.isNavigating = false;
            }
        }
    }

    _revert() {
        if (this.transit && !this.transit.committed) void this._run(0, 0);
    }

    _prefetchAdjacentMedia(imageId) {
        super._prefetchAdjacentMedia(imageId);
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
        this.horizon?.forgetTitle();
    }

    renderDetails(image) {
        super.renderDetails(image);
        this.horizon.show(image);
        this._settleLift();
        if (!this._captionDue) return;
        this._captionDue = false;
        const { duration, delay, stagger } = FrameModal.CAPTION;
        this.captionFields
            .filter((field) => !field.classList.contains('hidden'))
            .forEach((field, index) => {
                field.animate([{ opacity: 0 }, {}], {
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
        this._stopPullSpring();
        this._captionDue = false;
        const shown = super.open(imageId);
        this.horizon?.enter('photo');
        return shown;
    }

    close() {
        const wasOpen = this.isOpen;
        const closing = super.close();
        if (wasOpen) {
            this._stopPullSpring();
            this.horizon.enter('gallery');
            this.modal.classList.remove('is-pulled');
            this.modal.style.opacity = '';
        }
        return closing;
    }

    _onOverlayClosed() {
        this._stopPullSpring();
        this.land();
        this.raise = 0;
        this.pull = 0;
        this._placeSheet();
        super._onOverlayClosed();
    }

    onViewportChange() {
        this.land();
        super.onViewportChange();
        this.horizon?.measure();
        if (this.isOpen) this._settleLift();
    }

    // ── gestures ──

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
            } else {
                this._stopPullSpring();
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

    /** Release speed in px per ms; a stopped finger before lifting reports 0. */
    static releasePace(gesture) {
        const { pace } = gesture;
        return pace && performance.now() - pace.at < 90 ? pace : { vx: 0, vy: 0 };
    }

    _scrub(dx) {
        const dir = dx < 0 ? 1 : -1;
        if (!this.transit || (dx && this.transit.dir !== dir)) {
            this.land();
            const direction = dir > 0 ? 'next' : 'previous';
            const next = this.peekAdjacentImage(this.currentImageId, direction);
            if (!next && dir > 0) {
                this.ensurePaginationAhead(this.currentImageId);
            }
            this._begin(dir, next ? this.imageService.getImageById(next.id) || next : null);
        }
        this._paint(Math.min(1, Math.abs(dx) / this.transit.span));
    }

    _dragVertically(up) {
        const raising = up > 0 || this.horizon.stage > 0;
        if (raising) {
            if (this.pull > 0) this._setPull(0);
            this.horizon.drag(up);
        } else {
            if (this.horizon.pull) this.horizon.drag(0);
            this._setPull(-up);
        }
    }

    _stopPullSpring() {
        this._pullSpring?.stop();
        this._pullSpring = null;
    }

    _setPull(px) {
        this.pull = px;
        this._placeSheet();
    }

    /** Called by GlobeHorizon as the lower globe rises or hides. @param {number} raise 0..1 */
    recede(raise) {
        if (raise === this.raise) return;
        if (this.raise === 0) this.lift = this._seat().lift;
        this.raise = raise;
        this._placeSheet();
    }

    _placeSheet() {
        const { raise, pull, lift, transit } = this;
        const vertical = this.isVerticalModal();
        const fade = Math.max(0, 1 - raise * 1.5);
        this.modal.classList.toggle('is-raised', raise > 0);
        this.modal.classList.toggle('is-pulled', pull > 0);
        this.modal.style.opacity = pull > 0 ? String(1 - Math.min(0.55, pull / 520)) : '';
        this.modalContent.style.transform = pull > 0
            ? `translate3d(0, ${pull * 0.7}px, 0) scale(${1 - Math.min(pull, 400) / 2600})`
            : '';
        FrameModal.setLift(this.modalImageContainer, lift, raise);
        if (transit) FrameModal.setLift(transit.leave.node, transit.leave.lift, raise);
        if (transit?.enter) FrameModal.setLift(transit.enter.node, transit.enter.lift, raise);
        const handing = raise > 0 && this.handsOver;
        const caption = vertical ? lift.caption : (handing ? 0 : -window.innerHeight * 0.12);
        this.info.style.translate = raise > 0 ? `0 ${caption * raise}px` : '';
        this.modalLocation.style.opacity = handing
            ? String(1 - window.GlobeHorizon.nameOnGlobe(raise))
            : '';
        this.facts.style.opacity = handing
            ? String(1 - window.Spring.ramp(0, 0.24, raise))
            : raise > 0 && vertical ? String(fade) : '';
        if (raise > 0) this.modal.style.setProperty('--place-cue', String(fade));
        else this.modal.style.removeProperty('--place-cue');
    }

    settleGesture(gesture) {
        const { vx, vy } = FrameModal.releasePace(gesture);
        if (gesture.axis === 'x' && this.transit && !this.transit.committed) {
            const { dir, t, image, span } = this.transit;
            const pace = -dir * vx;
            const direction = dir > 0 ? 'next' : 'previous';
            const canStep = Boolean(
                image
                || this.peekAdjacentImage(this.currentImageId, direction)
                || this.imageService?.hasMore
            );
            if (canStep && (pace > 0.3 || (t > 0.3 && pace > -0.2))) {
                void this.step(dir, image ? (pace * 1000) / span : 0);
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
            this._stopPullSpring();
            this._pullSpring = window.Spring.run({
                from: this.pull,
                to: 0,
                speed: 20,
                onFrame: (px) => this._setPull(px)
            });
        }
        if (this.horizon.pull) this.horizon.release(-vy);
    }

    releasePhotoDrag() {
        this._revert();
        this._stopPullSpring();
        this._setPull(0);
        if (this.horizon.pull) this.horizon.release(0);
    }

    clearPhotoMotion() {
        if (this.transit && !this.transit.committed) this.land();
        super.clearPhotoMotion();
    }

    takePhotoDoubleTap(gesture, dx, dy) {
        return this.horizon.stage === 0 && super.takePhotoDoubleTap(gesture, dx, dy);
    }

    /** Wheel down raises the globe; wheel up lowers it, then closes the viewer. */
    addDismissGesture() {
        let pulled = 0;
        let quietAfter = 0;
        this.modal.addEventListener('wheel', (event) => {
            if (!this.isOpen || this.modal.inert || Modal.isBrowserZoomWheel(event)) return;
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

FrameModal.LEVEL = { y: 0, scale: 1, caption: 0 };
FrameModal.DEVELOP_SPAN = 0.85;
FrameModal.DEVELOP_SPEED = 11;
FrameModal.CAPTION = { duration: 420, delay: 140, stagger: 60 };

window.FrameModal = FrameModal;
