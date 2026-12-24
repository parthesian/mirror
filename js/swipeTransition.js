/**
 * Prototype photo-to-photo transitions for the photo modal, picked with
 * ?swipe=. `current` is the shipped behaviour and goes straight to Modal.
 * Every other variant keeps the globe at one size, so its canvas is never
 * reallocated by a swipe.
 *
 *   geometry  stage  fixed photo stage, fixed caption column
 *             plate  photo above a fixed caption band
 *             flow   caption follows the photo, as it does today
 *   glide     ms spent moving anything whose resting place changed
 *   follow    the caption block travels with the glide
 *   morph     the photo frame eases between the two aspect ratios
 *   slide     px the incoming photo still has to travel when it lands
 *   text      metadata timing; shift is the px the new text arrives from. New
 *             text waits for the old to clear, so two names never overprint
 */
const SWIPE_VARIANTS = {
    current: null,
    anchor: {
        geometry: 'stage',
        glide: 0,
        follow: false,
        morph: false,
        slide: 28,
        text: { out: 60, in: 90, delay: 45, stagger: 0, shiftX: 0, shiftY: 0 }
    },
    reflow: {
        geometry: 'flow',
        glide: 220,
        follow: true,
        morph: true,
        slide: 16,
        text: { out: 65, in: 175, delay: 45, stagger: 0, shiftX: 0, shiftY: 5 }
    },
    unveil: {
        geometry: 'flow',
        glide: 240,
        follow: false,
        morph: false,
        slide: 28,
        text: { out: 80, in: 160, delay: 80, stagger: 22, shiftX: 0, shiftY: 6 }
    },
    footer: {
        geometry: 'plate',
        glide: 0,
        follow: false,
        morph: false,
        slide: 28,
        text: { out: 70, in: 150, delay: 50, stagger: 0, shiftX: 8, shiftY: 0 }
    }
};

const SWIPE_DEFAULT = 'anchor';
const SWIPE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const SWIPE_PHOTO_MS = 200;

/**
 * Moves the modal from the frame on screen to a layout that has already been
 * applied. Each play() starts from the measured frame, so a swipe that lands
 * mid-motion retargets it and nothing queues.
 */
class SwipeMotion {
    constructor(modal) {
        this.modal = modal;
        this.info = modal.modalContent.querySelector('.modal-info');
        this.fields = [
            modal.modalLocation,
            modal.modalCountryRow,
            modal.modalDateRow,
            modal.modalCameraRow,
            modal.modalFilmRow
        ];
        this.running = new Set();
        this.photoRunning = new Set();
        this.ghosts = [];
    }

    snapshot() {
        const photo = this.modal.modalImage;
        const box = photo.getBoundingClientRect();
        return {
            info: this.info.getBoundingClientRect(),
            globe: this.modal.modalGlobeFrame.getBoundingClientRect(),
            photo: {
                x: box.left + box.width / 2,
                y: box.top + box.height / 2,
                width: photo.offsetWidth,
                height: photo.offsetHeight
            },
            fields: this.fields.map((node) => {
                const style = getComputedStyle(node);
                const text = node.textContent;
                return {
                    node,
                    text,
                    box: node.getBoundingClientRect(),
                    opacity: Number(style.opacity),
                    visible: Boolean(text) && style.visibility === 'visible' && node.getClientRects().length > 0,
                    clone: node.cloneNode(true)
                };
            })
        };
    }

    /**
     * @param {ReturnType<SwipeMotion['snapshot']>} before Frame on screen before the layout changed
     * @param {{ direction: number, photoChanged: boolean }} change
     */
    play(before, { direction, photoChanged }) {
        const variant = this.modal.swipe;
        this.cancel();
        const after = this.snapshot();
        const caption = SwipeMotion.delta(before.info, after.info);
        const carried = variant.follow ? caption : { x: 0, y: 0 };

        this.playText(before, after, carried, direction);

        if (variant.follow) {
            this.glide(this.info, carried, variant.glide);
        }
        if (variant.glide && before.globe.width) {
            const globe = SwipeMotion.delta(before.globe, after.globe);
            this.glide(
                this.modal.modalGlobeFrame,
                { x: globe.x - carried.x, y: globe.y - carried.y },
                variant.glide
            );
        }
        this.playPhoto(before.photo, after.photo, direction, photoChanged);
    }

    playPhoto(from, to, direction, photoChanged) {
        const variant = this.modal.swipe;
        const photo = this.modal.modalImage;
        const duration = variant.glide || SWIPE_PHOTO_MS;
        const carries = variant.morph || !photoChanged;
        const x = (carries ? from.x - to.x : 0) + (photoChanged ? direction * variant.slide : 0);
        const y = carries ? from.y - to.y : 0;

        // `translate` adds to the inline `transform` that drag and zoom own,
        // so a finger can pick the photo up before it has settled.
        this.glide(photo, { x, y }, duration, this.photoRunning);
        if (variant.morph && (from.width !== to.width || from.height !== to.height)) {
            this.run(photo, [
                { width: `${from.width}px`, height: `${from.height}px` },
                { width: `${to.width}px`, height: `${to.height}px` }
            ], { duration, easing: SWIPE_EASE }, this.photoRunning);
        }
    }

    playText(before, after, carried, direction) {
        const { text } = this.modal.swipe;
        const shift = { x: text.shiftX * direction, y: text.shiftY };
        const outgoing = [];
        const incoming = [];

        after.fields.forEach((next, index) => {
            const prev = before.fields[index];
            const moved = SwipeMotion.delta(prev.box, next.box);
            const rest = { x: moved.x - carried.x, y: moved.y - carried.y };
            // Text that stays put (same country, same camera) holds still. The
            // slack covers a lift that a quick second swipe interrupted.
            const holds = prev.visible && next.visible && prev.text === next.text
                && Math.abs(rest.x) < 10 && Math.abs(rest.y) < 10;
            if (holds) {
                if (prev.opacity < 0.99 || Math.hypot(rest.x, rest.y) > 0.5) {
                    this.run(next.node, [
                        { opacity: prev.opacity, translate: `${rest.x}px ${rest.y}px` },
                        { opacity: 1, translate: '0px 0px' }
                    ], { duration: text.in, easing: SWIPE_EASE });
                }
                return;
            }
            if (prev.visible && prev.opacity > 0.05) outgoing.push(prev);
            if (next.visible) incoming.push(next.node);
        });

        this.fadeOut(outgoing, carried, shift);
        incoming.forEach((node, index) => {
            this.run(node, [
                { opacity: 0, translate: `${shift.x}px ${shift.y}px` },
                { opacity: 1, translate: '0px 0px' }
            ], {
                duration: text.in,
                delay: (outgoing.length ? text.delay : 0) + index * text.stagger,
                easing: text.shiftX || text.shiftY ? SWIPE_EASE : 'ease-out',
                fill: 'backwards'
            });
        });
    }

    /** The replaced text stays where it was, as an inert copy, while it fades. */
    fadeOut(fields, carried, shift) {
        const { text } = this.modal.swipe;
        const ghosts = fields.map((field) => {
            const ghost = field.clone;
            ghost.removeAttribute('id');
            for (const child of ghost.querySelectorAll('[id]')) child.removeAttribute('id');
            ghost.setAttribute('aria-hidden', 'true');
            ghost.classList.add('swipe-ghost');
            ghost.style.width = `${field.box.width}px`;
            ghost.style.height = `${field.box.height}px`;
            field.node.parentNode.appendChild(ghost);
            return { ghost, field };
        });
        const origins = ghosts.map(({ ghost }) => ghost.getBoundingClientRect());
        ghosts.forEach(({ ghost, field }, index) => {
            const origin = origins[index];
            ghost.style.left = `${field.box.left - carried.x - origin.left}px`;
            ghost.style.top = `${field.box.top - carried.y - origin.top}px`;
            this.ghosts.push(ghost);
            const fade = this.run(ghost, [
                { opacity: field.opacity, translate: '0px 0px' },
                { opacity: 0, translate: `${-shift.x}px 0px` }
            ], { duration: text.out, easing: 'ease-out', fill: 'forwards' });
            fade.addEventListener('finish', () => ghost.remove());
        });
    }

    glide(node, from, duration, group = this.running) {
        if (Math.hypot(from.x, from.y) < 0.5) return;
        this.run(node, [
            { translate: `${from.x}px ${from.y}px` },
            { translate: '0px 0px' }
        ], { duration, easing: SWIPE_EASE }, group);
    }

    run(node, keyframes, options, group = this.running) {
        const animation = node.animate(keyframes, options);
        group.add(animation);
        animation.addEventListener('finish', () => group.delete(animation));
        return animation;
    }

    settlePhoto() {
        for (const animation of this.photoRunning) animation.cancel();
        this.photoRunning.clear();
    }

    cancel() {
        this.settlePhoto();
        for (const animation of this.running) animation.cancel();
        this.running.clear();
        for (const ghost of this.ghosts) ghost.remove();
        this.ghosts = [];
    }

    static delta(from, to) {
        return { x: from.left - to.left, y: from.top - to.top };
    }
}

/**
 * Modal with a selectable transition. It overrides where the photo and the
 * caption sit and what happens when they change. Gestures, loading, and zoom
 * are inherited untouched.
 */
class SwipeTransitionModal extends Modal {
    constructor(...services) {
        super(...services);
        this.motion = new SwipeMotion(this);
        this._direction = 0;
        this._still = false;
        this.setSwipeVariant(SwipeTransitionModal.variantFrom(window.location.search));
    }

    static variantFrom(search) {
        const asked = new URLSearchParams(search).get('swipe');
        return asked && Object.hasOwn(SWIPE_VARIANTS, asked) ? asked : SWIPE_DEFAULT;
    }

    /** @returns {typeof SWIPE_VARIANTS['anchor'] | null} null while the shipped behaviour is selected */
    get swipe() {
        return SWIPE_VARIANTS[this.swipeVariant];
    }

    setSwipeVariant(name) {
        this.motion.cancel();
        this.clearPhotoMotion();
        this.clearPhotoPlacement();
        this.swipeVariant = name;
        this.modal.dataset.swipe = name;
        this.syncSwipeGeometry();
        if (this.isOpen) this.onViewportChange();
    }

    syncSwipeGeometry() {
        const variant = this.swipe;
        if (!variant) {
            delete this.modal.dataset.swipeGeometry;
            this.modal.style.removeProperty('--swipe-globe');
            return;
        }
        // A phone on its side has no height to spare for a band under the photo.
        const short = window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches;
        this.modal.dataset.swipeGeometry = variant.geometry === 'plate' && short ? 'stage' : variant.geometry;
        if (this.isVerticalModal()) {
            const room = Math.min(window.innerWidth * 0.27, window.innerHeight * 0.16);
            this.modal.style.setProperty('--swipe-globe', `${Math.round(Math.min(116, Math.max(84, room)))}px`);
        } else {
            this.modal.style.removeProperty('--swipe-globe');
        }
    }

    /** Apply a change with no transition, along with any change nested in it. */
    still(change) {
        const was = this._still;
        this._still = true;
        try {
            return change();
        } finally {
            this._still = was;
        }
    }

    withMotion(change, photoChanged = false) {
        if (!this.swipe || this._still || !this.isOpen || this.prefersReducedMotion()) {
            change();
            return;
        }
        const before = this.motion.snapshot();
        this.still(change);
        this.motion.play(before, { direction: this._direction, photoChanged });
    }

    open(imageId) {
        this.motion.cancel();
        this._direction = 0;
        this.syncSwipeGeometry();
        return this.still(() => super.open(imageId));
    }

    _onOverlayClosed() {
        this.motion.cancel();
        super._onOverlayClosed();
    }

    onViewportChange() {
        this.motion.cancel();
        this.syncSwipeGeometry();
        this.still(() => super.onViewportChange());
    }

    async showPreviousImage() {
        if (this.isNavigating) return;
        this._direction = -1;
        await super.showPreviousImage();
    }

    async showNextImage() {
        if (this.isNavigating) return;
        this._direction = 1;
        await super.showNextImage();
    }

    loadImageContent(image) {
        this.withMotion(() => super.loadImageContent(image), true);
    }

    renderDetails(image) {
        this.withMotion(() => super.renderDetails(image));
    }

    applyPhotoPlacement(image) {
        if (!this.swipe) {
            super.applyPhotoPlacement(image);
            return;
        }
        this.withMotion(() => {
            if (this.modal.dataset.swipeGeometry === 'flow') {
                this.placeInFlow(image);
            } else {
                this.placeInStage(image);
            }
        });
    }

    placeInFlow(image) {
        super.applyPhotoPlacement(image);
        const vertical = this.isVerticalModal();
        // The container keeps its final width while the frame inside it morphs.
        this.modalImageContainer.style.width = vertical ? '' : this.modalImage.style.width;
        if (vertical) {
            const { maxHeight, minOffset } = this.verticalPhotoMetrics();
            this.modal.style.setProperty('--swipe-photo-floor', `${Math.round(maxHeight + minOffset)}px`);
        }
    }

    placeInStage(image) {
        const stage = this.modalImageContainer;
        const aspect = this.getPhotoAspect(image);
        const stored = Number(image?.width);
        const height = Math.min(stage.clientHeight, window.innerHeight * 0.9);
        let width = Math.min(stage.clientWidth, height * aspect);
        if (!this.isVerticalModal() && stored > 0) width = Math.min(width, stored);
        this.sizePhotoFrame({ width, height: width / aspect, aspect });
        this.syncPhotoShadow(image);
    }

    clearPhotoPlacement() {
        super.clearPhotoPlacement();
        this.modalImageContainer.style.width = '';
    }

    /** Leaves room for the reserved caption, so a tall photo never adds a scrollbar. */
    verticalPhotoMetrics() {
        const metrics = super.verticalPhotoMetrics();
        if (!this.swipe) return metrics;
        const caption = parseFloat(getComputedStyle(this.motion.info).minHeight) || 0;
        const padding = parseFloat(getComputedStyle(this.modalContent).paddingBottom) || 0;
        const room = Math.floor(this.modalContent.clientHeight - padding - caption - metrics.minOffset);
        return { ...metrics, maxHeight: Math.max(120, Math.min(metrics.maxHeight, room)) };
    }

    /** CSS owns the size here, so the renderer only resizes when the box really did. */
    syncModalGlobeSize() {
        if (!this.swipe) {
            super.syncModalGlobeSize();
            return;
        }
        this.modalGlobeFrame.style.removeProperty('--pop-globe-size');
        this.modalGlobeFrame.style.marginBlock = '';
        const globe = this.globeContainer;
        if (globe.classList.contains('hidden')) return;
        globe.style.width = '100%';
        globe.style.height = '100%';
        const instance = this.globeService.instances.get(globe);
        const pixels = Math.floor(globe.clientWidth * this.globeService._pixelRatio());
        if (instance && instance.renderer.domElement.width !== pixels) instance.onResize();
    }

    async updateGlobe(place) {
        // GlobeService drops the renderer when a photo has no coordinates.
        // Hiding it keeps the canvas ready for the next photo that has some.
        if (this.swipe && !this.globeService._resolveCoords(place)) {
            this.hideModalGlobe();
            return;
        }
        await super.updateGlobe(place);
    }

    commitPhotoZoom(next, animate) {
        this.motion.settlePhoto();
        super.commitPhotoZoom(next, animate);
    }
}

SwipeTransitionModal.VARIANTS = Object.keys(SWIPE_VARIANTS);

window.SwipeTransitionModal = SwipeTransitionModal;
