/**
 * CONTROL — a quarter-circle radial menu anchored to the bottom-right corner.
 *
 * Geometry: every layer is a circle centred exactly on the viewport corner, so
 * only its top-left quadrant is visible and concentric radii read as
 * interlocking arcs. Node placement is polar: an angle of 0° runs left along
 * the bottom edge and 90° runs up the right edge.
 *
 *   hub  → open/close
 *   ring A → sections (filter, layout, order, exposure)
 *   ring B → that section's options
 *   ring C → leaf values, rotatable when the list is longer than the arc
 */

const CM_BASE = {
    hub: 78,
    ringA: 180,
    ringB: 268,
    ringC: 350,
    outer: 410,
    // One chip size for every section and option on rings A/B so FILTER
    // and +1 occupy the same circle. Leaf place names stay larger.
    nodeA: 50,
    nodeB: 50,
    nodeC: 78
};

/* Leaf arc limits. The paging handles live just outside them at each end. */
const LEAF_TOP = 76;
const LEAF_BOTTOM = 14;

const SECTIONS = [
    { id: 'filter', label: 'FILTER' },
    { id: 'layout', label: 'LAYOUT' },
    { id: 'order', label: 'ORDER' },
    { id: 'exposure', label: 'EXPOSE' }
];

// Painted right-to-left on the quarter-circle (index 0 nearest 90°),
// so +1 sits on the right and -1 on the left.
const EXPOSURE_OPTIONS = [
    { id: 1, label: '+1' },
    { id: 0, label: '0' },
    { id: -1, label: '-1' }
];

const FILTER_TYPES = [
    { id: 'country', label: 'COUNTRY' },
    { id: 'state', label: 'REGION' },
    { id: 'location', label: 'PLACE' },
    { id: 'color', label: 'COLOR' },
    { id: 'camera', label: 'CAMERA' }
];

function hasGalleryFilter(filters) {
    if (!filters) return false;
    return Boolean(
        filters.country || filters.state || filters.location || filters.color || filters.camera
    );
}

class ControlMenu {
    constructor({ gallery, viewMode, globeExplorer, imageService }) {
        this.gallery = gallery;
        this.viewMode = viewMode;
        this.globeExplorer = globeExplorer;
        this.imageService = imageService;

        this.root = document.getElementById('control-menu');
        if (!this.root) return;

        this.hub = document.getElementById('cm-hub');
        this.hubCatch = document.getElementById('cm-hub-catch');
        this.sectorLayer = document.getElementById('cm-sectors');
        this.optionLayer = document.getElementById('cm-options');
        this.leafLayer = document.getElementById('cm-leaf');

        this.isOpen = false;
        this.isAnimating = false;
        this.phaseTimer = null;
        this.section = null;
        this.filterType = 'country';
        this.leafOffset = 0;
        this.leafStep = 13;
        this.leafSpring = null;
        this._leafTarget = null;
        this._leafDrag = null;
        this._leafNodeMap = new Map();
        this._leafPrevBtn = null;
        this._leafNextBtn = null;
        this._clearLeafClick = null;
        this.scale = 1;
        this.geometry = { ...CM_BASE };

        this.slideMs = this.cssDuration('--dur-mid', 220);
        this.expandMs = this.cssDuration('--dur-slow', 320);
        // Filter applies rebuild the nodes and reload the gallery. Ignore
        // leftover outside pointerdowns so the menu stays in the user's hands.
        this.dismissLockedUntil = 0;

        this.applyGeometry();
        this.bindEvents();
        this.render();
    }

    cssDuration(token, fallback) {
        const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
        if (raw.endsWith('ms')) return parseFloat(raw) || fallback;
        if (raw.endsWith('s')) return (parseFloat(raw) || 0) * 1000 || fallback;
        return fallback;
    }

    // ── geometry ──

    /**
     * The menu is sized to the smaller viewport dimension so the outermost
     * ring always stays on screen; every radius and node scales together.
     */
    applyGeometry() {
        const limit = Math.min(
            window.innerWidth * 0.92,
            window.innerHeight * 0.84,
            CM_BASE.outer
        );
        this.scale = Math.max(0.55, limit / CM_BASE.outer);

        const g = {};
        for (const [key, value] of Object.entries(CM_BASE)) {
            g[key] = value * this.scale;
        }
        this.geometry = g;

        this.root.style.setProperty('--cm-r-hub', `${g.hub}px`);
        this.root.style.setProperty('--cm-r-a', `${g.ringA}px`);
        this.root.style.setProperty('--cm-r-b', `${g.ringB}px`);
        this.root.style.setProperty('--cm-r-c', `${g.ringC}px`);
        this.root.style.setProperty('--cm-radius', `${g.outer}px`);
    }

    /**
     * Place a node at polar (radius, angle) measured from the corner.
     */
    place(el, radius, angleDeg, size) {
        const rad = (angleDeg * Math.PI) / 180;
        el.style.right = `${radius * Math.cos(rad) - size / 2}px`;
        el.style.bottom = `${radius * Math.sin(rad) - size / 2}px`;
        el.style.width = `${size}px`;
        el.style.height = `${size}px`;
    }

    /**
     * Angles that keep `count` chips of `size` from overlapping on `radius`.
     * Pad is at least half a chip so the first and last stay on screen.
     */
    packAngles(count, radius, size) {
        const nodeDeg = (size / Math.max(1, radius)) * (180 / Math.PI);
        const pitch = nodeDeg * 1.16;
        const span = Math.max(0, count - 1) * pitch;
        const edge = nodeDeg / 2 + 2;
        // Keep the pitch. Extra room goes to the ends so chips do not
        // get squeezed into each other.
        const pad = span + 2 * edge <= 90 ? (90 - span) / 2 : edge;
        return this.anglesFor(count, pad);
    }

    controlSize() {
        return this.geometry.nodeA;
    }

    anglesFor(count, pad = 14) {
        if (count <= 0) return [];
        if (count === 1) return [45];
        const lo = pad;
        const hi = 90 - pad;
        const step = (hi - lo) / (count - 1);
        return Array.from({ length: count }, (_, i) => hi - i * step);
    }

    // ── events ──

    bindEvents() {
        this.hub.addEventListener('click', () => this.toggle());
        this.hubCatch?.addEventListener('click', () => this.toggle());

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && this.isOpen && !this.isAnimating) {
                event.preventDefault();
                this.close({ user: true });
                this.hub.focus();
            }
        });

        document.addEventListener('pointerdown', (event) => {
            if (!this.isOpen || this.isAnimating || this.isDismissLocked()) return;
            if (this.root.contains(event.target)) return;
            const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
            if (path.includes(this.root)) return;
            this.close();
        });

        window.addEventListener('resize', () => {
            this.applyGeometry();
            this.render();
        }, { passive: true });

        // Wheel over the leaf ring rotates it through a long option list.
        this.root.addEventListener('wheel', (event) => {
            if (!this.canScrollLeaf()) return;
            const { radius } = this.polarFromCorner(event.clientX, event.clientY);
            if (!this.isLeafRingTarget(event.target, radius)) return;
            event.preventDefault();
            this.rotateLeaf(event.deltaY > 0 ? 1 : -1);
        }, { passive: false });

        this.bindLeafDrag();

        document.addEventListener('exposureChange', () => this.renderOptions());
        document.addEventListener('viewModeChange', (event) => {
            this.syncViewModeSelection(event.detail?.mode);
        });
        document.addEventListener('galleryLayoutChange', () => this.renderOptions());
        document.addEventListener('galleryFilterChange', () => {
            this.lockDismiss(900);
            this.syncFilterState();
            this.render();
        });
    }

    lockDismiss(ms = 700) {
        this.dismissLockedUntil = Math.max(this.dismissLockedUntil, Date.now() + ms);
    }

    isDismissLocked() {
        return Date.now() < this.dismissLockedUntil || Boolean(window.UIAnimation?.isRunning);
    }

    setAnimating(value) {
        this.isAnimating = Boolean(value);
        this.root.classList.toggle('is-animating', this.isAnimating);
    }

    toggle() {
        if (this.isOpen) this.close({ user: true });
        else this.open();
    }

    prefersReducedMotion() {
        return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    }

    clearPhase() {
        if (this.phaseTimer != null) {
            window.clearTimeout(this.phaseTimer);
            this.phaseTimer = null;
        }
    }

    after(ms, fn) {
        this.clearPhase();
        if (ms <= 0) {
            fn();
            return;
        }
        this.phaseTimer = window.setTimeout(() => {
            this.phaseTimer = null;
            fn();
        }, ms);
    }

    /**
     * Closed rest is a floating orb. Opening docks it down-right, then the
     * quarter-circle expands. Closing reverses that: shrink, then slide home.
     */
    open() {
        if (this.isOpen && !this.isAnimating) return;
        this.clearPhase();
        this.isOpen = true;
        this.setAnimating(true);
        this.hub.setAttribute('aria-expanded', 'true');
        this.hub.setAttribute('aria-label', 'Close control menu');

        const instant = this.prefersReducedMotion();
        const alreadyDocked = this.root.classList.contains('is-docked');
        this.root.classList.add('is-docked');

        this.after(instant || alreadyDocked ? 0 : this.slideMs, () => {
            this.root.classList.remove('collapsed');
            this.render();
            this.after(instant ? 0 : this.expandMs, () => {
                this.setAnimating(false);
            });
        });
    }

    close({ user = false } = {}) {
        if (!user && this.isDismissLocked()) return;
        if (!this.isOpen && !this.isAnimating) return;
        this.stopLeafMotion();
        this.clearPhase();
        this.isOpen = false;
        this.setAnimating(true);
        this.section = null;
        const alreadyCollapsed = this.root.classList.contains('collapsed');
        this.root.classList.add('collapsed');
        this.root.dataset.section = '';
        this.hub.setAttribute('aria-expanded', 'false');
        this.hub.setAttribute('aria-label', 'Open control menu');
        this.render();

        const instant = this.prefersReducedMotion();
        this.after(instant || alreadyCollapsed ? 0 : this.expandMs, () => {
            this.root.classList.remove('is-docked');
            this.after(instant ? 0 : this.slideMs, () => {
                this.setAnimating(false);
            });
        });
    }

    async selectSection(id) {
        this.stopLeafMotion();
        this.section = this.section === id ? null : id;
        this.root.dataset.section = this.section || '';
        this.leafOffset = 0;

        if (this.section === 'filter') {
            await this.ensureFilterData();
        }
        this.render();
    }

    async ensureFilterData() {
        if (!this.globeExplorer || this.globeExplorer.hasFilterData) return;
        try {
            await this.globeExplorer.ensureFilterData();
        } catch (error) {
            console.error('ControlMenu: failed to load filter data', error);
        }
        this.render();
    }

    syncFilterState() {
        const filters = this.globeExplorer?.getSelectedFilters?.() || {};
        this.root.classList.toggle('has-filter', hasGalleryFilter(filters));
    }

    // ── rendering ──

    render() {
        this.syncFilterState();
        this.renderSections();
        this.renderOptions();
    }

    /**
     * Type size for a node. A circle only offers its diameter at the middle,
     * so a label is sized to keep its longest *word* on one line — otherwise
     * names like COUNTRY break as "COUNT / RY".
     */
    fitFont(size, label) {
        const longest = String(label || '')
            .split(/\s+/)
            .reduce((max, word) => Math.max(max, word.length), 1);
        // Helvetica caps plus the 0.04em tracking run about 0.78em per glyph.
        const byWord = (size - 10) / (longest * 0.78);
        return Math.max(6.5, Math.min(size * 0.2, 11, byWord));
    }

    contrastOnSwatch(hex) {
        const raw = String(hex || '').replace('#', '');
        if (raw.length !== 6) {
            return '#f4f4f4';
        }
        const red = Number.parseInt(raw.slice(0, 2), 16) / 255;
        const green = Number.parseInt(raw.slice(2, 4), 16) / 255;
        const blue = Number.parseInt(raw.slice(4, 6), 16) / 255;
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        return luminance > 0.58 ? '#1a1a1a' : '#f4f4f4';
    }

    node({ label, sub, size, radius, angle, active, open, title, onClick, swatch, colorFill }) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cm-node';
        btn.style.fontSize = `${this.fitFont(size, colorFill ? (sub || '8') : label)}px`;

        if (colorFill) {
            const ink = this.contrastOnSwatch(colorFill);
            btn.classList.add('cm-node-color');
            btn.style.setProperty('--cm-color', colorFill);
            btn.style.setProperty('--cm-color-ink', ink);
            btn.style.background = colorFill;
            btn.style.color = ink;
        } else if (swatch) {
            const chip = document.createElement('span');
            chip.className = 'cm-node-swatch';
            chip.style.background = swatch;
            chip.setAttribute('aria-hidden', 'true');
            btn.appendChild(chip);
            btn.classList.add('has-swatch');
        }

        if (label && !colorFill) {
            const text = document.createElement('span');
            text.className = 'cm-sector-label';
            text.textContent = label;
            btn.appendChild(text);
        }

        if (sub) {
            const count = document.createElement('span');
            count.className = 'cm-node-count';
            count.textContent = sub;
            btn.appendChild(count);
            btn.style.flexDirection = 'column';
        }

        if (active) btn.classList.add('is-active');
        if (open) btn.classList.add('is-open');
        if (title) {
            btn.title = title;
            btn.setAttribute('aria-label', title);
        }

        this.place(btn, radius, angle, size);

        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            this.lockDismiss(900);
            onClick();
        });

        return btn;
    }

    sectionLabel(id) {
        if (id === 'order') {
            return this.currentViewMode() === 'random' ? 'SHUFFLE' : 'CHRONO';
        }
        return SECTIONS.find((section) => section.id === id)?.label || id.toUpperCase();
    }

    hasActiveFilter() {
        const filters = this.globeExplorer?.getSelectedFilters?.() || {};
        return hasGalleryFilter(filters);
    }

    renderSections() {
        this.sectorLayer.innerHTML = '';
        if (!this.isOpen) return;

        const size = this.controlSize();
        const angles = this.packAngles(SECTIONS.length, this.geometry.ringA, size);
        const filterOn = this.hasActiveFilter();
        SECTIONS.forEach((section, index) => {
            const label = this.sectionLabel(section.id);
            const node = this.node({
                label,
                size,
                radius: this.geometry.ringA,
                angle: angles[index],
                // Filter is the only section that fills: a live place
                // selection. Order shows chrono vs shuffle in its label.
                active: section.id === 'filter' && filterOn,
                open: this.section === section.id,
                title: section.id === 'order'
                    ? `${label} order`
                    : `${section.label} options`,
                onClick: () => this.selectSection(section.id)
            });
            node.dataset.section = section.id;
            node.setAttribute('role', 'tab');
            node.setAttribute('aria-selected', this.section === section.id ? 'true' : 'false');
            this.sectorLayer.appendChild(node);
        });
    }

    renderOptions() {
        if (!this.optionLayer) return;
        this.stopLeafMotion();
        this.optionLayer.innerHTML = '';
        this.leafLayer.innerHTML = '';
        this.leafItems = null;
        this._leafNodeMap.clear();
        this._leafPrevBtn = null;
        this._leafNextBtn = null;

        if (!this.isOpen || !this.section) {
            return;
        }

        switch (this.section) {
            case 'filter':
                this.renderFilterOptions();
                break;
            case 'layout':
                this.renderLayoutOptions();
                break;
            case 'order':
                this.renderOrderOptions();
                break;
            case 'exposure':
                this.renderExposureOptions();
                break;
            default:
                break;
        }
    }

    renderFilterOptions() {
        const filters = this.globeExplorer?.getSelectedFilters?.() || {};
        const entries = [...FILTER_TYPES.map((t) => ({ ...t })), { id: 'clear', label: 'CLEAR' }];
        const size = this.controlSize();
        const angles = this.packAngles(entries.length, this.geometry.ringB, size);

        entries.forEach((entry, index) => {
            if (entry.id === 'clear') {
                const hasFilter = hasGalleryFilter(filters);
                const node = this.node({
                    label: 'CLEAR',
                    size,
                    radius: this.geometry.ringB,
                    angle: angles[index],
                    title: 'Clear all filters',
                    onClick: () => this.globeExplorer?.clearFilters?.()
                });
                node.disabled = !hasFilter;
                node.style.opacity = hasFilter ? '' : '0.35';
                this.optionLayer.appendChild(node);
                return;
            }

            const selected = filters[entry.id];
            const selectedColor = entry.id === 'color' && selected
                ? (window.PhotoColors?.getColorMeta(selected) || null)
                : null;
            const selectedTitle = selectedColor
                ? `${entry.label}: ${selectedColor.label}`
                : (selected ? `${entry.label}: ${selected}` : `Filter by ${entry.label.toLowerCase()}`);
            const node = this.node({
                label: entry.label,
                sub: selected && !selectedColor ? this.shorten(selected, 12) : '',
                swatch: selectedColor?.swatch || '',
                size,
                radius: this.geometry.ringB,
                angle: angles[index],
                active: Boolean(selected),
                open: this.filterType === entry.id,
                title: selectedTitle,
                onClick: () => {
                    this.filterType = entry.id;
                    this.leafOffset = 0;
                    this.renderOptions();
                }
            });
            this.optionLayer.appendChild(node);
        });

        this.renderFilterLeaf();
    }

    leafMaxOffset() {
        return Math.max(0, (this.leafItems?.length || 0) - (this.leafCapacity || 1));
    }

    canScrollLeaf() {
        return Boolean(
            this.isOpen
            && this.section === 'filter'
            && this.leafItems
            && this.leafItems.length > (this.leafCapacity || 1)
        );
    }

    polarFromCorner(clientX, clientY) {
        const dx = Math.max(0, window.innerWidth - clientX);
        const dy = Math.max(0, window.innerHeight - clientY);
        return {
            radius: Math.hypot(dx, dy),
            angle: Math.atan2(dy, dx) * (180 / Math.PI)
        };
    }

    isLeafRingTarget(target, radius) {
        if (target?.closest?.('.cm-node-rotate')) return false;
        if (this.leafLayer?.contains(target)) return true;
        if (target?.classList?.contains('cm-backdrop')) {
            const inner = (this.geometry.ringB + this.geometry.ringC) / 2;
            return radius >= inner && radius <= this.geometry.outer + 16;
        }
        return false;
    }

    stopLeafMotion() {
        this.leafSpring?.stop();
        this.leafSpring = null;
        this._leafTarget = null;
        this._leafDrag?.abort();
        this._leafDrag = null;
        this.root?.classList.remove('is-leaf-dragging', 'is-leaf-moving');
    }

    suppressLeafClick() {
        this._clearLeafClick?.();
        const block = (event) => {
            event.preventDefault();
            event.stopPropagation();
            cleanup();
        };
        const cleanup = () => {
            window.clearTimeout(timer);
            this.root?.removeEventListener('click', block, true);
            document.removeEventListener('pointerdown', cleanup, true);
            document.removeEventListener('touchstart', cleanup, true);
            if (this._clearLeafClick === cleanup) {
                this._clearLeafClick = null;
            }
        };
        this._clearLeafClick = cleanup;
        this.root?.addEventListener('click', block, true);
        document.addEventListener('pointerdown', cleanup, true);
        document.addEventListener('touchstart', cleanup, true);
        const timer = window.setTimeout(cleanup, 350);
    }

    bindLeafDrag() {
        this.root.addEventListener('touchmove', (event) => {
            if (this._leafDrag && event.cancelable) {
                event.preventDefault();
            }
        }, { passive: false });

        this.root.addEventListener('pointerdown', (event) => {
            if (!event.isPrimary || event.button !== 0 || !this.canScrollLeaf()) return;
            const { radius, angle: initialAngle } = this.polarFromCorner(event.clientX, event.clientY);
            if (!this.isLeafRingTarget(event.target, radius)) return;

            this.leafSpring?.stop();
            this.leafSpring = null;
            this._leafTarget = null;
            this.root.classList.remove('is-leaf-moving');
            this._leafDrag?.abort();

            const listening = new AbortController();
            const drag = {
                id: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                startAngle: initialAngle,
                lastAngle: initialAngle,
                lastTime: performance.now(),
                startOffset: this.leafOffset,
                velocity: 0,
                dragging: false,
                abort: () => listening.abort()
            };
            this._leafDrag = drag;

            const move = (moveEvent) => {
                if (moveEvent.pointerId !== drag.id || this._leafDrag !== drag) return;
                const { angle } = this.polarFromCorner(moveEvent.clientX, moveEvent.clientY);
                if (!drag.dragging) {
                    if (Math.hypot(moveEvent.clientX - drag.startX, moveEvent.clientY - drag.startY) < 8) {
                        return;
                    }
                    drag.dragging = true;
                    drag.startAngle = angle;
                    drag.lastAngle = angle;
                    drag.lastTime = performance.now();
                    drag.startOffset = this.leafOffset;
                    this.root.classList.add('is-leaf-dragging', 'is-leaf-moving');
                    this.lockDismiss(900);
                    this.layoutFilterLeaf();
                    return;
                }

                const now = performance.now();
                const dt = Math.max(8, now - drag.lastTime) / 1000;
                const stepVel = ((angle - drag.lastAngle) / this.leafStep) / dt;
                drag.velocity = drag.velocity * 0.35 + stepVel * 0.65;
                drag.lastAngle = angle;
                drag.lastTime = now;

                const max = this.leafMaxOffset();
                const raw = drag.startOffset + (angle - drag.startAngle) / this.leafStep;
                this.leafOffset = raw < 0
                    ? raw * 0.25
                    : raw > max
                        ? max + (raw - max) * 0.25
                        : raw;
                this.layoutFilterLeaf();
            };

            const end = (endEvent) => {
                if (endEvent.pointerId !== drag.id || this._leafDrag !== drag) return;
                listening.abort();
                this._leafDrag = null;
                this.root.classList.remove('is-leaf-dragging');

                if (!drag.dragging) {
                    const rounded = Math.max(0, Math.min(this.leafMaxOffset(), Math.round(this.leafOffset)));
                    if (Math.abs(this.leafOffset - rounded) > 0.001) {
                        this.animateLeafTo(rounded, 0);
                    } else {
                        this.root.classList.remove('is-leaf-moving');
                    }
                    return;
                }

                this.suppressLeafClick();
                this.lockDismiss(400);
                const fresh = endEvent.type === 'pointerup' && performance.now() - drag.lastTime < 90;
                const velocity = fresh ? Math.max(-18, Math.min(18, drag.velocity)) : 0;
                const target = Math.max(
                    0,
                    Math.min(this.leafMaxOffset(), Math.round(this.leafOffset + velocity * 0.14))
                );
                this.animateLeafTo(target, velocity);
            };

            const { signal } = listening;
            window.addEventListener('pointermove', move, { signal, passive: true });
            window.addEventListener('pointerup', end, { signal });
            window.addEventListener('pointercancel', end, { signal });
        });
    }

    animateLeafTo(target, velocity = 0) {
        const clamped = Math.max(0, Math.min(this.leafMaxOffset(), target));
        this.leafSpring?.stop();
        this.leafSpring = null;
        this._leafTarget = clamped;

        if (!window.Spring || this.prefersReducedMotion()) {
            this._leafTarget = null;
            this.root?.classList.remove('is-leaf-moving');
            this.leafOffset = clamped;
            this.layoutFilterLeaf();
            return;
        }

        this.root?.classList.add('is-leaf-moving');
        const spring = window.Spring.run({
            from: this.leafOffset,
            to: clamped,
            velocity: Math.max(-18, Math.min(18, velocity)),
            speed: 18,
            onFrame: (value) => {
                this.leafOffset = value;
                this.layoutFilterLeaf();
            }
        });
        this.leafSpring = spring;
        void spring.done.then((arrived) => {
            if (this.leafSpring !== spring) return;
            this.leafSpring = null;
            this._leafTarget = null;
            this.root?.classList.remove('is-leaf-moving');
            if (arrived) {
                this.leafOffset = clamped;
                this.layoutFilterLeaf();
            }
        });
    }

    createFilterLeafNode(item, filters, size, radius, angle) {
        const isActive = this.globeExplorer?._isFilterOptionActive?.(this.filterType, item)
            ?? (filters[this.filterType] === item.value);
        const isColorLeaf = this.filterType === 'color' && item.swatch;
        return this.node({
            label: isColorLeaf ? '' : this.shorten(item.label, 16),
            sub: String(item.count),
            size,
            radius,
            angle,
            active: isActive,
            colorFill: isColorLeaf ? item.swatch : '',
            title: `${item.label} — ${item.count} photo${item.count === 1 ? '' : 's'}`,
            onClick: () => {
                if (isActive) {
                    this.globeExplorer?.clearFilterType?.(this.filterType);
                    return;
                }
                this.globeExplorer?.applyFilterOption?.(this.filterType, item);
            }
        });
    }

    renderFilterLeaf() {
        const options = this.globeExplorer?.getFilterOptions?.(this.filterType) || [];
        this.leafItems = options;
        this._leafNodeMap.clear();
        this._leafPrevBtn = null;
        this._leafNextBtn = null;

        if (!options.length) {
            this.leafLayer.appendChild(this.emptyLeafHint());
            return;
        }

        const size = this.geometry.nodeC;
        const radius = this.geometry.ringC;
        // Angular pitch that keeps neighbouring nodes from touching.
        this.leafStep = Math.max(10, ((size * 1.12) / radius) * (180 / Math.PI));
        // The arc stops short of both edges so the paging handles have room
        // at the ends without clipping against the viewport.
        this.leafCapacity = Math.max(1, Math.floor((LEAF_TOP - LEAF_BOTTOM) / this.leafStep) + 1);
        this.leafOffset = Math.max(0, Math.min(this.leafOffset, this.leafMaxOffset()));

        if (options.length > this.leafCapacity) {
            const page = Math.max(1, this.leafCapacity - 1);
            this._leafPrevBtn = this.rotateHandle(-page, 87.5, this.leafOffset > 0);
            this._leafNextBtn = this.rotateHandle(page, 4.5, this.leafOffset < this.leafMaxOffset());
            this.leafLayer.appendChild(this._leafPrevBtn);
            this.leafLayer.appendChild(this._leafNextBtn);
        }

        this.layoutFilterLeaf();
    }

    layoutFilterLeaf() {
        const options = this.leafItems;
        if (!options || !options.length) return;

        const size = this.geometry.nodeC;
        const radius = this.geometry.ringC;
        const moving = Boolean(this._leafDrag?.dragging || this.leafSpring);
        const fade = this.leafStep * 0.75;
        const minAngle = moving ? LEAF_BOTTOM - fade : LEAF_BOTTOM - 1;
        const maxAngle = moving ? LEAF_TOP + fade : LEAF_TOP + 1;
        const filters = this.globeExplorer?.getSelectedFilters?.() || {};

        const wanted = new Set();
        options.forEach((item, index) => {
            const angle = LEAF_TOP - (index - this.leafOffset) * this.leafStep;
            if (angle < minAngle || angle > maxAngle) return;

            wanted.add(index);
            let node = this._leafNodeMap.get(index);
            if (!node) {
                node = this.createFilterLeafNode(item, filters, size, radius, angle);
                this._leafNodeMap.set(index, node);
                this.leafLayer.insertBefore(node, this._leafPrevBtn || null);
            } else {
                this.place(node, radius, angle, size);
            }

            if (moving) {
                const overTop = Math.max(0, angle - LEAF_TOP);
                const overBottom = Math.max(0, LEAF_BOTTOM - angle);
                const over = Math.max(overTop, overBottom);
                const vis = over > 0 ? Math.max(0, 1 - over / fade) : 1;
                node.style.opacity = vis < 0.999 ? String(vis) : '';
                node.style.transform = vis < 0.999 ? `scale(${(0.78 + 0.22 * vis).toFixed(3)})` : '';
                node.style.pointerEvents = vis < 0.5 ? 'none' : '';
            } else {
                node.style.opacity = '';
                node.style.transform = '';
                node.style.pointerEvents = '';
            }
        });

        for (const [index, node] of this._leafNodeMap.entries()) {
            if (!wanted.has(index)) {
                node.remove();
                this._leafNodeMap.delete(index);
            }
        }

        const max = this.leafMaxOffset();
        if (this._leafPrevBtn) {
            const canPrev = this.leafOffset > 0.01;
            this._leafPrevBtn.disabled = !canPrev;
            this._leafPrevBtn.style.opacity = canPrev ? '' : '0.25';
        }
        if (this._leafNextBtn) {
            const canNext = this.leafOffset < max - 0.01;
            this._leafNextBtn.disabled = !canNext;
            this._leafNextBtn.style.opacity = canNext ? '' : '0.25';
        }
    }

    /**
     * Handles page by a screenful; the wheel still steps one at a time.
     */
    rotateHandle(delta, angle, enabled) {
        const size = Math.max(20, 24 * this.scale);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cm-node cm-node-rotate';
        btn.textContent = delta < 0 ? '\u2192' : '\u2193';
        btn.style.fontSize = `${Math.max(9, 12 * this.scale)}px`;
        btn.title = delta < 0 ? 'Previous options' : 'More options';
        btn.setAttribute('aria-label', btn.title);
        btn.disabled = !enabled;
        if (!enabled) btn.style.opacity = '0.25';
        this.place(btn, this.geometry.ringC, angle, size);
        btn.addEventListener('click', (event) => {
            event.stopPropagation();
            this.lockDismiss(900);
            this.rotateLeaf(delta);
        });
        return btn;
    }

    rotateLeaf(delta) {
        const max = this.leafMaxOffset();
        const base = this.leafSpring && this._leafTarget !== null
            ? this._leafTarget
            : Math.round(this.leafOffset);
        const next = Math.max(0, Math.min(max, base + delta));
        if (next === base && !this.leafSpring && Math.abs(this.leafOffset - base) < 0.001) return;
        this.animateLeafTo(next, 0);
    }

    renderFilterLeafOnly() {
        this.stopLeafMotion();
        this.leafLayer.innerHTML = '';
        this.renderFilterLeaf();
    }

    emptyLeafHint() {
        const hint = document.createElement('div');
        hint.className = 'cm-leaf-hint';
        let ready = this.globeExplorer?.hasPlaceFilterData;
        if (this.filterType === 'color') {
            ready = this.globeExplorer?.hasColorFilterData;
        } else if (this.filterType === 'camera') {
            ready = this.globeExplorer?.hasCameraFilterData;
        }
        hint.textContent = ready ? 'NO OPTIONS' : 'LOADING';
        this.place(hint, this.geometry.ringC, 45, this.geometry.nodeC * 1.6);
        return hint;
    }

    renderLayoutOptions() {
        const mode = this.gallery?.layoutMode || (typeof Gallery !== 'undefined'
            ? Gallery.defaultLayoutMode()
            : 'grid');
        const modes = [
            { id: 'grid', label: 'GRID' },
            { id: 'masonry', label: 'MASONRY' }
        ];
        const size = this.controlSize();
        const angles = this.packAngles(modes.length, this.geometry.ringB, size);

        modes.forEach((entry, index) => {
            this.optionLayer.appendChild(this.node({
                label: entry.label,
                size,
                radius: this.geometry.ringB,
                angle: angles[index],
                active: mode === entry.id,
                title: entry.id === 'masonry'
                    ? 'Masonry: keep each photo\u2019s true proportions'
                    : 'Grid: uniform 4:3 tiles',
                onClick: () => this.gallery?.setLayoutMode(entry.id)
            }));
        });

        this.renderColumnLeaf();
    }

    renderColumnLeaf() {
        const compact = window.GalleryLayout?.isCompact?.(window) || window.innerWidth <= 768;
        if (compact) {
            const hint = document.createElement('div');
            hint.className = 'cm-leaf-hint';
            hint.textContent = 'COLUMNS AUTO';
            this.place(hint, this.geometry.ringC, 45, this.geometry.nodeC * 1.8);
            this.leafLayer.appendChild(hint);
            return;
        }

        const width = this.gallery?.galleryContainer?.clientWidth || window.innerWidth;
        const counts = window.GalleryLayout?.fittingColumnCounts?.(width) || [2, 3, 4, 5, 6];
        const size = this.controlSize();
        const angles = this.packAngles(counts.length, this.geometry.ringC, size);
        const current = this.gallery?.columns;

        counts.forEach((count, index) => {
            this.leafLayer.appendChild(this.node({
                label: String(count),
                size,
                radius: this.geometry.ringC,
                angle: angles[index],
                active: current === count,
                title: `${count} columns`,
                onClick: () => this.gallery?.setColumns(count)
            }));
        });
    }

    currentViewMode() {
        return this.viewMode?.displayMode || this.viewMode?.mode || 'chrono';
    }

    syncViewModeSelection(mode) {
        const current = mode || this.currentViewMode();
        this.root.querySelectorAll('.cm-node[data-kind="view"]').forEach((node) => {
            node.classList.toggle('is-active', node.dataset.value === current);
        });
        const order = this.root.querySelector('.cm-node[data-section="order"]');
        if (order) {
            const label = current === 'random' ? 'SHUFFLE' : 'CHRONO';
            const text = order.querySelector('.cm-sector-label');
            if (text) text.textContent = label;
            order.title = `${label} order`;
            order.setAttribute('aria-label', `${label} order`);
        }
    }

    renderOrderOptions() {
        const mode = this.currentViewMode();
        const modes = [
            { id: 'chrono', label: 'CHRONO' },
            { id: 'random', label: 'SHUFFLE' }
        ];
        const size = this.controlSize();
        const angles = this.packAngles(modes.length, this.geometry.ringB, size);

        modes.forEach((entry, index) => {
            const node = this.node({
                label: entry.label,
                size,
                radius: this.geometry.ringB,
                angle: angles[index],
                active: mode === entry.id,
                title: entry.id === 'random' ? 'Shuffle the gallery' : 'Newest first',
                onClick: () => this.viewMode?.setMode(entry.id, { forceRefresh: entry.id === 'random' })
            });
            node.dataset.kind = 'view';
            node.dataset.value = entry.id;
            this.optionLayer.appendChild(node);
        });
    }

    renderExposureOptions() {
        const size = this.controlSize();
        const angles = this.packAngles(EXPOSURE_OPTIONS.length, this.geometry.ringB, size);
        const current = window.exposureDial?.getExposure?.();

        EXPOSURE_OPTIONS.forEach((entry, index) => {
            this.optionLayer.appendChild(this.node({
                label: entry.label,
                size,
                radius: this.geometry.ringB,
                angle: angles[index],
                active: current === entry.id,
                title: `Exposure ${entry.label}`,
                onClick: () => window.exposureDial?.setExposure(entry.id)
            }));
        });
    }

    shorten(value, max) {
        const text = String(value || '').toUpperCase();
        return text.length > max ? `${text.slice(0, max - 1)}…` : text;
    }
}

window.ControlMenu = ControlMenu;
