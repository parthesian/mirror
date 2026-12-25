/**
 * Globe type study: a prototype for comparing how the globe names a photo.
 *
 *   ?label=today|sans|serif       type of the place name on the globe
 *   ?mark=brackets|pointer        corner brackets, or only the map's own ring
 *   ?panels=today|sans|paired     type of the globe's panels and map labels
 *   ?swipe=today|globe            where the place name goes on a swipe up
 *
 * With no parameters the page looks like production. StudyModal and
 * StudyHorizon extend the live viewer and globe, so gestures are the real ones.
 *
 * Classic script. Sets window.StudyModal, StudyHorizon and GlobeStudyBar.
 */
(function attachGlobeStudy(root) {
    const OPTIONS = [
        { id: 'label', title: 'Label', values: [['today', 'Today'], ['sans', 'Sans'], ['serif', 'Serif']] },
        { id: 'mark', title: 'Mark', values: [['brackets', 'Brackets'], ['pointer', 'Pointer']] },
        { id: 'panels', title: 'Panels', values: [['today', 'Today'], ['sans', 'Sans'], ['paired', 'Paired']] },
        { id: 'swipe', title: 'Swipe up', values: [['today', 'Today'], ['globe', 'Onto globe']] }
    ];
    const TODAY = Object.fromEntries(OPTIONS.map(({ id, values }) => [id, values[0][0]]));
    const SUGGESTED = { label: 'serif', mark: 'pointer', panels: 'paired', swipe: 'globe' };
    const MAP_FONT = 'Jost';

    const query = new URLSearchParams(root.location.search);
    const study = Object.fromEntries(OPTIONS.map(({ id, values }) => {
        const asked = query.get(id);
        return [id, values.some(([value]) => value === asked) ? asked : TODAY[id]];
    }));

    const mix = (a, b, t) => a + (b - a) * t;

    /** The photo viewer, able to hand its place name to the globe. */
    class StudyModal extends FrameModal {
        get handsOver() {
            return study.swipe === 'globe' && Boolean(this.horizon?.place);
        }

        /** With the name on the globe, the photo has the whole space above it. */
        _liftOf(box) {
            if (!this.handsOver) return super._liftOf(box);
            const head = this.getSafeAreaTop() + 20;
            const foot = root.innerHeight * this.horizon.domeTop - 28;
            const scale = box.height > 0 ? Math.min(1, (foot - head) / box.height) : 1;
            const height = box.height * scale;
            const top = Math.min(box.top, head + (foot - head - height) / 2);
            return {
                y: top + height / 2 - (box.top + box.height / 2),
                scale,
                caption: top + height - (box.top + box.height)
            };
        }

        _placeSheet() {
            super._placeSheet();
            const handing = this.raise > 0 && this.handsOver;
            this.modalLocation.style.opacity = handing ? String(1 - StudyHorizon.nameOnGlobe(this.raise)) : '';
            if (handing) this.facts.style.opacity = String(1 - root.Spring.ramp(0, 0.24, this.raise));
        }

        _settleLift() {
            super._settleLift();
            this.horizon?.forgetTitle();
        }

        /** A sideways swipe fades the name wherever it is. */
        _paint(t) {
            super._paint(t);
            if (!this.transit.committed) {
                this.horizon.fadeName(this.transit.enter ? 1 - root.Spring.ramp(0, 0.45, t) : 1);
            }
        }

        land() {
            super.land();
            this.horizon?.fadeName(1);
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
    }

    class StudyHorizon extends GlobeHorizon {
        constructor(...services) {
            super(...services);
            this.focusMark = this.reticle.querySelector('.globe-focus');
            this.title = null;
            this.rolling = false;
            this._glyphs = null;
            this._mapType = 'today';
            this.restyle();
        }

        /** Share of the place name shown by the globe rather than the viewer. */
        static nameOnGlobe(raise) {
            return study.label === 'serif'
                ? root.Spring.ramp(0, 0.12, raise)
                : root.Spring.ramp(0.12, 0.5, raise);
        }

        restyle() {
            for (const { id } of OPTIONS) document.documentElement.dataset[`study${id}`] = study[id];
            this.forgetTitle();
            this._syncFocus();
            this._syncMapType();
            if (this.modal.isOpen) this.modal._settleLift();
            this._paint(this.p);
        }

        // ── the mark ──

        async _ensureGlobe() {
            const globe = await super._ensureGlobe();
            if (!this._bound) {
                this._bound = true;
                globe.map.on('render', () => {
                    if (this.p > 0.001) this._placeMark();
                });
                this._syncFocus();
                this._syncMapType();
            }
            return globe;
        }

        _label() {
            super._label();
            this.forgetTitle();
            this._syncFocus();
        }

        _syncFocus() {
            const { place } = this;
            const image = place && this.imageService.getImageById(this.modal.currentImageId);
            this.globeMap?.markers.setFocus(place && study.mark === 'pointer'
                ? { lng: place.lng, lat: place.lat, key: image ? this._locationKeyFor(image) : '' }
                : null);
        }

        show(image) {
            const before = this.place;
            const raised = this.stage > 0;
            super.show(image);
            const moved = this.place && before && (this.place.lat !== before.lat || this.place.lng !== before.lng);
            if (!raised) return;
            this.fadeName(1);
            this.rolling = Boolean(moved && this.globeMap && !this.modal.prefersReducedMotion());
            this.placeLabel.animate([{ opacity: 0 }, {}], {
                duration: 360,
                delay: this.rolling ? 380 : 0,
                easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
                fill: 'backwards'
            });
        }

        async _aim(duration) {
            await super._aim(duration);
            if (this.root.classList.contains('is-turning')) return;
            this.rolling = false;
            if (this.p > 0.001) this._placeMark();
        }

        /** The screen point of the photo's coordinates, or null behind the limb. */
        _placeOnScreen() {
            const { map } = this.globeMap;
            const at = new root.maplibregl.LngLat(this.place.lng, this.place.lat);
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
            if (study.swipe !== 'globe' || raise >= 1) {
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
            const t = root.Spring.ramp(0.1, 0.96, raise);
            const from = { x: title.x, y: title.y + (this.modal.lift?.caption || 0) * raise };
            const to = { x: mark.x, y: mark.y + title.labelTop + title.labelHeight / 2 };
            const x = mix(from.x, to.x, t);
            const y = mix(from.y, to.y, t);
            const scale = mix(title.width / Math.max(1, title.labelWidth), 1, t);
            style.transform = `translate(-50%, 0) translate(${x - to.x}px, ${y - to.y}px) scale(${scale})`;

            const across = Math.min(disc.r, Math.abs(x - disc.cx));
            const limb = disc.cy - Math.sqrt(disc.r ** 2 - across ** 2);
            style.setProperty('--on-globe', String(root.Spring.ramp(-14, 18, y - limb)));
            style.setProperty('--title-ink', title.color);
        }

        forgetTitle() {
            this.title = null;
        }

        fadeName(opacity) {
            this.placeLabel.style.setProperty('--name-fade', String(opacity));
        }

        measure() {
            this.forgetTitle();
            super.measure();
        }

        _paint(p) {
            super._paint(p);
            // The base constructor paints before this class has its fields.
            if (!this.focusMark || p <= 0.001) return;
            const { ramp } = root.Spring;
            const raise = Math.min(1, p);
            const beyond = Math.max(0, p - 1);
            this.globeMap?.markers.setHush(this.context === 'photo' ? mix(0.4, 1, beyond) : 1);
            if (this.context !== 'photo') return;
            if (this.place && study.swipe === 'globe') {
                this.reticle.style.opacity = '1';
                this.focusMark.style.opacity = raise < 1 ? String(ramp(0.45, 0.95, raise)) : '';
                this.placeLabel.style.opacity = String(StudyHorizon.nameOnGlobe(raise) * (1 - ramp(0, 0.5, beyond)));
            } else {
                this.focusMark.style.opacity = '';
            }
            this._placeMark();
        }

        // ── the turn between the two stages ──

        /** The globe rolls with the finger, so the place never leaves its mark. */
        drag(px) {
            super.drag(px);
            const { globeMap, place, view } = this;
            const steady = place && globeMap && this.context === 'photo' && this.p >= 1
                && !this.rolling && !this.root.classList.contains('is-exploring');
            if (!steady) return;
            const lat = Math.max(-80, place.lat - this.lead * (2 - this.p));
            globeMap._stopTurn();
            globeMap.map.jumpTo({
                center: [place.lng, lat],
                zoom: root.GlobeMap.zoomForDistance(view.distance, view.height, lat)
            });
        }

        /** The live version pauses the globe here, which cuts its turn back short. */
        _onOverlayClosed() {
            if (this.stage === 0) {
                super._onOverlayClosed();
                return;
            }
            this._setMarkerHover([]);
            this._setCountryHover(null);
            this._hideIntersectPicker();
            this._hidePickConfirm();
        }

        // ── map labels ──

        /** MapLibre draws labels from page fonts when the style has no glyph URL. */
        _syncMapType() {
            const map = this.globeMap?.map;
            const type = study.panels === 'today' ? 'today' : 'matched';
            if (!map || type === this._mapType) return;
            this._mapType = type;
            this._glyphs = this._glyphs || {
                url: map.getGlyphs(),
                fonts: map.getStyle().layers
                    .filter((layer) => layer.type === 'symbol')
                    .map((layer) => [layer.id, layer.layout['text-font']])
            };
            map.setGlyphs(type === 'today' ? this._glyphs.url : null);
            for (const [id, font] of this._glyphs.fonts) {
                map.setLayoutProperty(id, 'text-font', type === 'today' ? font : [MAP_FONT]);
            }
        }
    }

    /** A small button that opens the four comparisons. */
    class GlobeStudyBar {
        constructor(horizon) {
            this.horizon = horizon;
            this.element = document.createElement('div');
            this.element.id = 'globe-study';
            this.element.className = 'globe-study';
            this.element.innerHTML = `
                <button type="button" class="globe-study-toggle" aria-expanded="false" aria-controls="globe-study-panel" aria-label="Compare globe styles">Aa</button>
                <div id="globe-study-panel" class="globe-study-panel" hidden>
                    <div class="globe-study-row globe-study-presets">
                        <button type="button" data-preset="today">All today</button>
                        <button type="button" data-preset="suggested">Suggested</button>
                    </div>
                    ${OPTIONS.map(({ id, title, values }) => `
                        <div class="globe-study-row" role="group" aria-label="${title}">
                            <span>${title}</span>
                            <div>${values.map(([value, name]) => `<button type="button" data-option="${id}" data-value="${value}">${name}</button>`).join('')}</div>
                        </div>`).join('')}
                </div>`;
            this.toggle = this.element.querySelector('.globe-study-toggle');
            this.panel = this.element.querySelector('.globe-study-panel');
            this.element.addEventListener('click', (event) => this._onClick(event));
            document.addEventListener('pointerdown', (event) => {
                if (!this.element.contains(event.target)) this._expand(false);
            }, true);
            document.body.appendChild(this.element);
            this._sync();
        }

        _onClick(event) {
            event.stopPropagation();
            const button = event.target.closest('button');
            if (!button) return;
            if (button === this.toggle) {
                this._expand(this.panel.hidden);
                return;
            }
            const { preset, option, value } = button.dataset;
            Object.assign(study, preset ? { today: TODAY, suggested: SUGGESTED }[preset] : { [option]: value });
            this.horizon.restyle();
            this._sync();
        }

        _expand(open) {
            this.panel.hidden = !open;
            this.toggle.setAttribute('aria-expanded', String(open));
        }

        _sync() {
            const url = new URL(root.location.href);
            for (const { id } of OPTIONS) {
                if (study[id] === TODAY[id]) url.searchParams.delete(id);
                else url.searchParams.set(id, study[id]);
            }
            if (url.href !== root.location.href) root.history.replaceState(root.history.state, '', url);
            const matches = (set) => OPTIONS.every(({ id }) => study[id] === set[id]);
            for (const button of this.panel.querySelectorAll('button')) {
                const { preset, option, value } = button.dataset;
                const on = preset ? matches(preset === 'today' ? TODAY : SUGGESTED) : study[option] === value;
                button.setAttribute('aria-pressed', String(on));
            }
        }
    }

    Object.assign(root, { StudyModal, StudyHorizon, GlobeStudyBar });
})(window);
