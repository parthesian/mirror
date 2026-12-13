/**
 * Mock camera-inspired metadata strips for the mobile portrait photo popup.
 *
 * Calm, ephemeral variants (shown first in the picker):
 *   - focus:      each fact racks into optical focus, holds, then defocuses
 *   - develop:    each fact slowly emerges from paper tone like a darkroom print
 *   - edge:       borderless film-edge drift fading softly at both ends
 *   - ticks:      hairline scale ticks gliding beneath a floating centered fact
 *   - frames:     single hairline frame label (01A…) + fact stepping left-to-right
 *   - orbit:      circular arc around the mini globe; drag/swipe with inertia + snap
 *
 * Earlier stylized variants (still reachable via ?strip= or the second picker row):
 *   - rail:       film-edge negative rebate with sprockets / 120 markings
 *   - viewfinder: SLR segmented-LCD readout with blinking active setting
 *   - dateback:   quartz point-and-shoot orange 7-segment imprint
 *   - contact:    darkroom contact-sheet row with moving grease-pencil mark
 *   - lens:       knurled lens-barrel ring scrolling past a fixed index mark
 *
 * Classic script. Sets window.CameraStrip.
 */
(function attachCameraStrip(root) {
    const CALM_VARIANTS = ['focus', 'develop', 'edge', 'ticks', 'frames', 'orbit'];
    const HARDWARE_VARIANTS = ['rail', 'viewfinder', 'dateback', 'contact', 'lens'];
    const VARIANTS = [...CALM_VARIANTS, ...HARDWARE_VARIANTS];
    const LABELS = {
        focus: 'Focus',
        develop: 'Develop',
        edge: 'Edge',
        ticks: 'Ticks',
        frames: 'Frames',
        orbit: 'Orbit',
        rail: 'Rail',
        viewfinder: 'LCD',
        dateback: 'Date',
        contact: 'Sheet',
        lens: 'Lens'
    };
    const MONTHS_SHORT = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const MEDIUM_FORMAT_RE = /\b(rolleicord|rolleiflex|hasselblad|mamiya|pentax\s*6[47]|bronica|yashica\s*mat|holga|makina|fuji\s*g[wsx]|6x6|6x7|645|120)\b/i;
    const FILM_35_RE = /\b(sure\s*shot|ae-?1|fm2|fe2|f3|leica\s*m|contax|olympus\s*(om|mju|xa)|pentax\s*k1000|minolta|nikomat|yashica\s*t|35mm|135)\b/i;
    const BOX_ISO_RE = /\b(25|50|64|80|100|125|160|200|250|320|400|500|800|1600|3200)\b/;

    const exifCache = new Map();

    function parseExifFromBuffer(arrayBuffer) {
        const view = new DataView(arrayBuffer);
        const len = view.byteLength;
        if (len < 12 || view.getUint16(0, false) !== 0xffd8) return null;

        let off = 2;
        while (off + 4 <= len && view.getUint8(off) === 0xff) {
            const marker = view.getUint8(off + 1);
            if (marker === 0xda || marker === 0xd9) break;
            const segLen = view.getUint16(off + 2, false);
            if (marker === 0xe1 && off + 10 <= len) {
                const sig =
                    String.fromCharCode(
                        view.getUint8(off + 4),
                        view.getUint8(off + 5),
                        view.getUint8(off + 6),
                        view.getUint8(off + 7)
                    );
                if (sig === 'Exif') {
                    return readTiffExif(view, off + 10, Math.min(len, off + 2 + segLen));
                }
            }
            if (segLen < 2) break;
            off += 2 + segLen;
        }
        return null;
    }

    function readTiffExif(view, tiffStart, limit) {
        if (tiffStart + 8 > limit) return null;
        const byteOrder = view.getUint16(tiffStart, false);
        const le = byteOrder === 0x4949;
        if (!le && byteOrder !== 0x4d4d) return null;

        const u16 = (p) => (p + 2 <= limit ? view.getUint16(p, le) : 0);
        const u32 = (p) => (p + 4 <= limit ? view.getUint32(p, le) : 0);
        const rat = (p) => {
            if (p + 8 > limit) return null;
            const num = view.getUint32(p, le);
            const den = view.getUint32(p + 4, le);
            return den ? num / den : null;
        };
        const readStr = (p, count) => {
            const end = Math.min(limit, p + count);
            let out = '';
            for (let i = p; i < end; i++) {
                const code = view.getUint8(i);
                if (code === 0) break;
                out += String.fromCharCode(code);
            }
            return out.trim();
        };

        const out = {};
        const typeSize = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

        function readIfd(relOff, depth) {
            if (!relOff || depth > 2) return;
            const abs = tiffStart + relOff;
            if (abs + 2 > limit) return;
            const count = u16(abs);
            for (let i = 0; i < count; i++) {
                const entry = abs + 2 + i * 12;
                if (entry + 12 > limit) break;
                const tag = u16(entry);
                const type = u16(entry + 2);
                const cnt = u32(entry + 4);
                const byteCount = (typeSize[type] || 1) * cnt;
                const valPos = byteCount > 4 ? tiffStart + u32(entry + 8) : entry + 8;

                if (tag === 0x8769) {
                    readIfd(u32(entry + 8), depth + 1);
                } else if (tag === 0x829a) {
                    out.exposureTime = rat(valPos);
                } else if (tag === 0x829d) {
                    out.fNumber = rat(valPos);
                } else if (tag === 0x8827) {
                    out.iso = u16(valPos);
                } else if (tag === 0x920a) {
                    out.focalLength = rat(valPos);
                } else if (tag === 0xa434) {
                    out.lensModel = readStr(valPos, cnt);
                }
            }
        }

        readIfd(u32(tiffStart + 4), 0);
        if (!out.fNumber && !out.exposureTime && !out.iso && !out.focalLength) {
            return null;
        }
        return out;
    }

    async function fetchJpegExif(image) {
        if (!image || image.film) return null;
        if (image.exif && typeof image.exif === 'object') return image.exif;
        const url = image.url || '';
        if (!url || url.startsWith('data:image/svg')) return null;

        const cacheKey = image.id || url;
        if (exifCache.has(cacheKey)) {
            return exifCache.get(cacheKey);
        }

        const promise = (async () => {
            try {
                if (url.startsWith('data:image/jpeg;base64,')) {
                    const b64 = url.slice('data:image/jpeg;base64,'.length);
                    const bin = atob(b64.slice(0, 96000));
                    const bytes = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
                    return parseExifFromBuffer(bytes.buffer);
                }
                const res = await fetch(url, { headers: { Range: 'bytes=0-65535' } });
                if (!res.ok) return null;
                const buf = await res.arrayBuffer();
                return parseExifFromBuffer(buf);
            } catch {
                return null;
            }
        })();

        exifCache.set(cacheKey, promise);
        return promise;
    }

    function formatShutter(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) return '';
        if (seconds >= 0.5) {
            const rounded = seconds >= 10 ? Math.round(seconds) : Math.round(seconds * 10) / 10;
            return `${rounded}S`;
        }
        const denom = Math.round(1 / seconds);
        return denom > 0 ? `1/${denom}` : '';
    }

    function formatAperture(fNumber) {
        if (!Number.isFinite(fNumber) || fNumber <= 0) return '';
        const rounded = Math.round(fNumber * 10) / 10;
        const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
        return `f/${text}`;
    }

    function formatFocal(mm) {
        if (!Number.isFinite(mm) || mm <= 0) return '';
        const rounded = mm < 10 ? Math.round(mm * 10) / 10 : Math.round(mm);
        return `${rounded}MM`;
    }

    function parseDateParts(raw) {
        const str = String(raw || '').trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
        if (m) {
            return {
                year: Number(m[1]),
                month: Number(m[2]),
                day: Number(m[3])
            };
        }
        const d = new Date(str);
        if (Number.isNaN(d.getTime())) return null;
        return {
            year: d.getUTCFullYear(),
            month: d.getUTCMonth() + 1,
            day: d.getUTCDate()
        };
    }

    function buildFacts(image, exif, frameNumber) {
        const location = String(image?.location || '').trim();
        const state = String(image?.state || '').trim();
        const country = String(image?.country || '').trim();
        const camera = String(image?.camera || '').trim();
        const film = String(image?.film || '').trim();
        const isFilm = Boolean(film);

        const placeShort = [location, country].filter(Boolean).join(', ');
        const statePart = state && state.toLowerCase() !== location.toLowerCase() ? state : '';
        const placeFull = [location, statePart, country].filter(Boolean).join(', ');

        const parts = parseDateParts(image?.timestamp || image?.takenAt);
        const dateShort = parts ? `${MONTHS_SHORT[parts.month - 1]} ${parts.day} ${parts.year}` : '';
        const dateCompact = parts ? `${MONTHS_SHORT[parts.month - 1]} ${parts.day}` : '';
        const dateYear = parts ? String(parts.year) : '';
        const dateQuartz = parts
            ? `'${String(parts.year).slice(-2)} ${String(parts.month).padStart(2, ' ')} ${String(parts.day).padStart(2, ' ')}`
            : '';

        const boxIsoMatch = isFilm ? BOX_ISO_RE.exec(film) : null;
        const boxIso = boxIsoMatch ? Number(boxIsoMatch[1]) : null;

        let format = '';
        if (isFilm) {
            const combined = `${camera} ${film}`;
            if (MEDIUM_FORMAT_RE.test(combined)) format = '120';
            else if (FILM_35_RE.test(combined)) format = '35MM';
        }

        const digitalExif = !isFilm && exif ? {
            aperture: formatAperture(exif.fNumber),
            shutter: formatShutter(exif.exposureTime),
            iso: Number.isFinite(exif.iso) && exif.iso > 0 ? `ISO ${exif.iso}` : '',
            focal: formatFocal(exif.focalLength),
            lens: String(exif.lensModel || '').trim()
        } : null;

        const exposureLine = digitalExif
            ? [digitalExif.aperture, digitalExif.shutter, digitalExif.iso].filter(Boolean).join('  ')
            : '';

        const frame = Number.isFinite(frameNumber) && frameNumber > 0
            ? String(frameNumber).padStart(2, '0')
            : '01';

        return {
            location: location.toUpperCase(),
            state: statePart.toUpperCase(),
            country: country.toUpperCase(),
            placeShort: placeShort.toUpperCase(),
            placeFull: placeFull.toUpperCase(),
            dateShort,
            dateCompact,
            dateYear,
            dateQuartz,
            camera: camera.toUpperCase(),
            film: film.toUpperCase(),
            isFilm,
            boxIso: boxIso ? `ISO ${boxIso}` : '',
            format,
            exif: digitalExif,
            exposureLine,
            frame
        };
    }

    function readInitialVariant() {
        try {
            const params = new URLSearchParams(root.location?.search || '');
            const q = String(params.get('strip') || '').trim().toLowerCase();
            if (VARIANTS.includes(q)) return q;
        } catch {
            /* Ignore malformed location search. */
        }
        return 'focus';
    }

    function shouldHidePicker() {
        try {
            const params = new URLSearchParams(root.location?.search || '');
            return params.get('picker') === '0';
        } catch {
            return false;
        }
    }

    class CameraStrip {
        constructor(containerEl, pickerEl) {
            this.el = containerEl;
            this.pickerEl = pickerEl;
            this.modalEl = containerEl?.closest?.('#modal') || document.getElementById('modal');
            this.globeFrameEl = this.modalEl?.querySelector?.('.modal-globe-frame') || null;
            this.variant = readInitialVariant();
            this.active = false;
            this.image = null;
            this.frameNumber = 1;
            this.facts = null;
            this._runId = 0;
            this._timers = [];
            this._rafId = 0;
            this._orbitEl = null;
            this._orbitCleanups = [];
            this._renderToken = 0;

            this._initPicker();
        }

        prefersReducedMotion() {
            return Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        }

        _initPicker() {
            if (!this.pickerEl || shouldHidePicker()) {
                this.pickerEl?.classList.add('hidden');
                return;
            }
            this.pickerEl.innerHTML = '';

            const buildRow = (keys, modifier) => {
                const row = document.createElement('div');
                row.className = `cs-pick-row cs-pick-row--${modifier}`;
                for (const key of keys) {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'cs-pick-btn';
                    btn.dataset.stripVariant = key;
                    btn.textContent = LABELS[key];
                    btn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.setVariant(key);
                    });
                    row.appendChild(btn);
                }
                return row;
            };

            this.pickerEl.append(
                buildRow(CALM_VARIANTS, 'calm'),
                buildRow(HARDWARE_VARIANTS, 'hardware')
            );
            this._syncPickerState();
        }

        _syncPickerState() {
            if (!this.pickerEl) return;
            for (const btn of this.pickerEl.querySelectorAll('.cs-pick-btn')) {
                const on = btn.dataset.stripVariant === this.variant;
                btn.classList.toggle('is-active', on);
                btn.setAttribute('aria-pressed', String(on));
            }
        }

        setVariant(nextVariant) {
            const normalized = String(nextVariant || '').toLowerCase();
            if (!VARIANTS.includes(normalized)) return;
            this.variant = normalized;
            this._syncPickerState();

            try {
                const url = new URL(root.location.href);
                url.searchParams.set('strip', normalized);
                root.history?.replaceState?.(null, '', url.toString());
            } catch {
                /* History update optional. */
            }

            if (this.facts && this.el) {
                this._renderCurrent();
            }
        }

        render(image, { active = true, frameNumber = 1 } = {}) {
            this.stop();
            this.image = image;
            this.active = Boolean(active);
            this.frameNumber = frameNumber;

            if (!this.el || !image) {
                this.el?.classList.add('hidden');
                return;
            }

            const token = ++this._renderToken;
            this.facts = buildFacts(image, image.exif || null, frameNumber);
            this.el.classList.remove('hidden');
            this._renderCurrent();

            if (!image.film && !image.exif) {
                fetchJpegExif(image).then((exif) => {
                    if (token !== this._renderToken || !exif) return;
                    this.facts = buildFacts(image, exif, frameNumber);
                    this._renderCurrent();
                });
            }
        }

        setActive(active) {
            const next = Boolean(active);
            if (next === this.active) return;
            this.active = next;
            if (!this.active) {
                this.stop();
            } else if (this.facts) {
                this._renderCurrent();
            }
        }

        stop() {
            this._runId += 1;
            for (const id of this._timers) {
                root.clearTimeout(id);
                root.clearInterval(id);
            }
            this._timers = [];
            if (this._rafId) {
                root.cancelAnimationFrame?.(this._rafId);
                this._rafId = 0;
            }
            this._teardownOrbit();
        }

        _teardownOrbit() {
            for (const fn of this._orbitCleanups) {
                try { fn(); } catch { /* ignore */ }
            }
            this._orbitCleanups = [];
            if (this._orbitEl) {
                this._orbitEl.remove();
                this._orbitEl = null;
            }
            this.modalEl?.classList.remove('is-orbit-strip');
            root.modal?.syncModalGlobeSize?.();
        }

        _setTimeout(fn, ms) {
            const id = root.setTimeout(fn, ms);
            this._timers.push(id);
            return id;
        }

        _setInterval(fn, ms) {
            const id = root.setInterval(fn, ms);
            this._timers.push(id);
            return id;
        }

        _renderCurrent() {
            this.stop();
            if (!this.el || !this.facts) return;

            this.el.dataset.variant = this.variant;
            this.el.innerHTML = '';

            const reduced = this.prefersReducedMotion();
            switch (this.variant) {
                case 'focus':
                    this._renderFocus(this.facts, reduced);
                    break;
                case 'develop':
                    this._renderDevelop(this.facts, reduced);
                    break;
                case 'edge':
                    this._renderEdge(this.facts, reduced);
                    break;
                case 'ticks':
                    this._renderTicks(this.facts, reduced);
                    break;
                case 'frames':
                    this._renderFrames(this.facts, reduced);
                    break;
                case 'orbit':
                    this._renderOrbit(this.facts, reduced);
                    break;
                case 'rail':
                    this._renderRail(this.facts, reduced);
                    break;
                case 'viewfinder':
                    this._renderViewfinder(this.facts, reduced);
                    break;
                case 'dateback':
                    this._renderDateback(this.facts, reduced);
                    break;
                case 'contact':
                    this._renderContact(this.facts, reduced);
                    break;
                case 'lens':
                    this._renderLens(this.facts, reduced);
                    break;
            }
        }

        _renderCalmStatic(items) {
            const list = document.createElement('ul');
            list.className = 'cs-calm-static';
            for (const text of items) {
                const li = document.createElement('li');
                li.className = 'cs-calm-text';
                li.textContent = text;
                list.appendChild(li);
            }
            this.el.appendChild(list);
        }

        // Calm 1. Focus rack: each fact pulls into sharp optical focus, holds, then defocuses
        _renderFocus(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;
            if (reduced || !this.active) {
                this._renderCalmStatic(items);
                return;
            }

            const stage = document.createElement('div');
            stage.className = 'cs-calm-stage cs-focus';
            this.el.appendChild(stage);

            const BEAT_MS = 3300;
            const runId = this._runId;
            let idx = 0;

            const showBeat = () => {
                if (runId !== this._runId || !this.active) return;
                stage.innerHTML = '';
                const span = document.createElement('span');
                span.className = 'cs-calm-text cs-focus-line';
                span.style.setProperty('--cs-beat', `${BEAT_MS}ms`);
                span.textContent = items[idx];
                stage.appendChild(span);

                if (items.length > 1) {
                    this._setTimeout(() => {
                        if (runId !== this._runId || !this.active) return;
                        idx = (idx + 1) % items.length;
                        showBeat();
                    }, BEAT_MS);
                }
            };

            showBeat();
        }

        // Calm 2. Develop: latent silver print emerging slowly from paper tone, then receding
        _renderDevelop(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;
            if (reduced || !this.active) {
                this._renderCalmStatic(items);
                return;
            }

            const stage = document.createElement('div');
            stage.className = 'cs-calm-stage cs-develop';
            this.el.appendChild(stage);

            const BEAT_MS = 3500;
            const runId = this._runId;
            let idx = 0;

            const showBeat = () => {
                if (runId !== this._runId || !this.active) return;
                stage.innerHTML = '';
                const span = document.createElement('span');
                span.className = 'cs-calm-text cs-develop-line';
                span.style.setProperty('--cs-beat', `${BEAT_MS}ms`);
                span.textContent = items[idx];
                stage.appendChild(span);

                if (items.length > 1) {
                    this._setTimeout(() => {
                        if (runId !== this._runId || !this.active) return;
                        idx = (idx + 1) % items.length;
                        showBeat();
                    }, BEAT_MS);
                }
            };

            showBeat();
        }

        // Calm 3. Edge: borderless film-edge drift fading softly at both ends
        _renderEdge(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;
            if (reduced || !this.active) {
                this._renderCalmStatic(items);
                return;
            }

            const wrap = document.createElement('div');
            wrap.className = 'cs-edge';

            const tokens = [];
            tokens.push({ text: `▸ ${f.frame}`, dim: true });
            items.forEach((text) => {
                tokens.push({ text, dim: false });
            });

            const buildRun = () => {
                const run = document.createElement('span');
                run.className = 'cs-edge-run';
                tokens.forEach((tok) => {
                    const item = document.createElement('span');
                    item.className = `cs-edge-tok${tok.dim ? ' is-dim' : ''}`;
                    item.textContent = tok.text;
                    run.appendChild(item);

                    const sep = document.createElement('span');
                    sep.className = 'cs-edge-sep';
                    sep.textContent = '·';
                    sep.setAttribute('aria-hidden', 'true');
                    run.appendChild(sep);
                });
                return run;
            };

            const track = document.createElement('div');
            track.className = 'cs-edge-track';
            track.append(buildRun(), buildRun());

            wrap.appendChild(track);
            this.el.appendChild(wrap);
        }

        // Calm 4. Ticks: hairline scale ticks gliding softly beneath a floating centered fact
        _renderTicks(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;
            if (reduced || !this.active) {
                this._renderCalmStatic(items);
                return;
            }

            const BEAT_MS = 3200;
            const wrap = document.createElement('div');
            wrap.className = 'cs-ticks';
            wrap.style.setProperty('--cs-beat', `${BEAT_MS}ms`);

            const readout = document.createElement('div');
            readout.className = 'cs-ticks-readout';

            const ruler = document.createElement('div');
            ruler.className = 'cs-ticks-ruler';
            ruler.setAttribute('aria-hidden', 'true');

            const scale = document.createElement('div');
            scale.className = 'cs-ticks-scale';

            const indexMark = document.createElement('span');
            indexMark.className = 'cs-ticks-index';

            ruler.append(scale, indexMark);
            wrap.append(readout, ruler);
            this.el.appendChild(wrap);

            const runId = this._runId;
            let idx = 0;

            const showBeat = () => {
                if (runId !== this._runId || !this.active) return;
                readout.innerHTML = '';
                const span = document.createElement('span');
                span.className = 'cs-calm-text cs-ticks-line';
                span.style.setProperty('--cs-beat', `${BEAT_MS}ms`);
                span.textContent = items[idx];
                readout.appendChild(span);

                // Retrigger one subtle notch glide on the hairline tick strip
                scale.classList.remove('is-gliding');
                void scale.offsetWidth;
                scale.classList.add('is-gliding');

                if (items.length > 1) {
                    this._setTimeout(() => {
                        if (runId !== this._runId || !this.active) return;
                        idx = (idx + 1) % items.length;
                        showBeat();
                    }, BEAT_MS);
                }
            };

            showBeat();
        }

        // Calm 5. Frames: hairline frame label (01A…) + fact beneath, stepping softly left to right
        _renderFrames(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;
            if (reduced || !this.active) {
                this._renderCalmStatic(items);
                return;
            }

            const BEAT_MS = 3200;
            const stage = document.createElement('div');
            stage.className = 'cs-calm-stage cs-frames';
            this.el.appendChild(stage);

            const baseNum = Number(f.frame) || 1;
            const count = items.length;
            const runId = this._runId;
            let idx = 0;

            const showBeat = () => {
                if (runId !== this._runId || !this.active) return;
                stage.innerHTML = '';

                // Step gently left-to-right across the sheet without leaving visual balance
                const shiftPx = count > 1
                    ? Math.round(((idx / (count - 1)) - 0.5) * 48)
                    : 0;

                const frame = document.createElement('div');
                frame.className = 'cs-frames-item';
                frame.style.setProperty('--cs-beat', `${BEAT_MS}ms`);
                frame.style.setProperty('--cs-shift', `${shiftPx}px`);

                const label = document.createElement('span');
                label.className = 'cs-frames-num';
                label.textContent = `${padFrame(baseNum + idx)}A`;

                const value = document.createElement('span');
                value.className = 'cs-calm-text cs-frames-val';
                value.textContent = items[idx];

                frame.append(label, value);
                stage.appendChild(frame);

                if (count > 1) {
                    this._setTimeout(() => {
                        if (runId !== this._runId || !this.active) return;
                        idx = (idx + 1) % count;
                        showBeat();
                    }, BEAT_MS);
                }
            };

            showBeat();
        }

        // Calm 6. Orbit: circular SVG arc wrapping the centered mini globe with drag + inertia + snap
        _renderOrbit(f, reduced) {
            const items = buildCalmFacts(f);
            if (!items.length) return;

            const lat = Number(this.image?.latitude);
            const lng = Number(this.image?.longitude);
            const hasCoords = this.image?.latitude != null && this.image?.longitude != null &&
                Number.isFinite(lat) && Number.isFinite(lng);
            const hasGlobe = Boolean(this.globeFrameEl && (hasCoords || this.image?.country || this.image?.location));
            if (!hasGlobe) {
                this._renderFocus(f, reduced);
                return;
            }

            this.modalEl?.classList.add('is-orbit-strip');
            root.modal?.syncModalGlobeSize?.();

            const SVG_NS = 'http://www.w3.org/2000/svg';
            const SIZE = 256;
            const CX = 128;
            const CY = 128;
            const R = 102;

            // Distribute facts proportionally around 360° with equal breathing gaps so
            // long stock/camera names never collide while Fact 0 starts dead-center at 12 o'clock.
            const weights = items.map((t) => Math.max(8, t.length) + 5);
            const totalW = weights.reduce((sum, w) => sum + w, 0);
            const slotAngles = [];
            let cursorDeg = -((weights[0] / totalW) * 360) / 2;
            for (let i = 0; i < items.length; i++) {
                const spanDeg = (weights[i] / totalW) * 360;
                slotAngles.push(cursorDeg + spanDeg / 2);
                cursorDeg += spanDeg;
            }

            const dotAngles = [];
            if (items.length > 1) {
                let boundary = -((weights[0] / totalW) * 360) / 2;
                for (let i = 0; i < items.length; i++) {
                    dotAngles.push(boundary);
                    boundary += (weights[i] / totalW) * 360;
                }
            }

            const wrap = document.createElement('div');
            wrap.className = 'cs-orbit-ring';
            wrap.setAttribute('aria-label', 'Photo details orbit');

            const svg = document.createElementNS(SVG_NS, 'svg');
            svg.setAttribute('class', 'cs-orbit-svg');
            svg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);

            const defs = document.createElementNS(SVG_NS, 'defs');
            const pathId = `cs-orbit-arc-${this._runId}`;
            const arcPath = document.createElementNS(SVG_NS, 'path');
            arcPath.setAttribute('id', pathId);
            arcPath.setAttribute(
                'd',
                `M ${CX},${CY + R} A ${R},${R} 0 1,1 ${CX},${CY - R} A ${R},${R} 0 1,1 ${CX},${CY + R}`
            );
            defs.appendChild(arcPath);
            svg.appendChild(defs);

            // Subtle hairline index tick at 12 o'clock
            const pip = document.createElementNS(SVG_NS, 'line');
            pip.setAttribute('class', 'cs-orbit-pip');
            pip.setAttribute('x1', String(CX));
            pip.setAttribute('y1', String(CY - R - 13));
            pip.setAttribute('x2', String(CX));
            pip.setAttribute('y2', String(CY - R - 8));
            pip.setAttribute('aria-hidden', 'true');
            svg.appendChild(pip);

            const wheel = document.createElementNS(SVG_NS, 'g');
            wheel.setAttribute('class', 'cs-orbit-wheel');

            const slotEls = items.map((text, i) => {
                const g = document.createElementNS(SVG_NS, 'g');
                g.setAttribute('class', 'cs-orbit-slot');
                g.setAttribute('transform', `rotate(${slotAngles[i].toFixed(2)} ${CX} ${CY})`);

                const textEl = document.createElementNS(SVG_NS, 'text');
                textEl.setAttribute('class', 'cs-orbit-text');
                const tp = document.createElementNS(SVG_NS, 'textPath');
                tp.setAttribute('href', `#${pathId}`);
                tp.setAttribute('startOffset', '50%');
                tp.setAttribute('text-anchor', 'middle');
                tp.textContent = text;
                textEl.appendChild(tp);
                g.appendChild(textEl);
                wheel.appendChild(g);
                return { g, textEl, angle: slotAngles[i] };
            });

            const dotEls = dotAngles.map((ang) => {
                const rad = ((ang - 90) * Math.PI) / 180;
                const dot = document.createElementNS(SVG_NS, 'circle');
                dot.setAttribute('class', 'cs-orbit-dot');
                dot.setAttribute('cx', (CX + R * Math.cos(rad)).toFixed(2));
                dot.setAttribute('cy', (CY + R * Math.sin(rad)).toFixed(2));
                dot.setAttribute('r', '1.15');
                dot.setAttribute('aria-hidden', 'true');
                wheel.appendChild(dot);
                return { dot, angle: ang };
            });

            svg.appendChild(wheel);

            // Annular hit band strictly around the globe (center hole passes clicks to #modal-globe)
            const hit = document.createElementNS(SVG_NS, 'circle');
            hit.setAttribute('class', 'cs-orbit-hit');
            hit.setAttribute('cx', String(CX));
            hit.setAttribute('cy', String(CY));
            hit.setAttribute('r', '98');
            hit.setAttribute('fill', 'none');
            hit.setAttribute('stroke', 'transparent');
            hit.setAttribute('stroke-width', '58');
            svg.appendChild(hit);

            wrap.appendChild(svg);
            this.globeFrameEl.appendChild(wrap);
            this._orbitEl = wrap;

            let wheelDeg = 0;
            let activeIndex = 0;
            let dragging = false;
            let idleEnabled = !reduced && this.active && items.length > 1;
            let idleStartsAt = performance.now() + 1200;
            let lastFrameTime = performance.now();
            let snapAnim = null;

            const wrap180 = (deg) => {
                let d = ((deg + 180) % 360 + 360) % 360 - 180;
                if (d === -180) d = 180;
                return d;
            };

            const paint = () => {
                wheel.setAttribute('transform', `rotate(${wheelDeg.toFixed(2)} ${CX} ${CY})`);
                for (const s of slotEls) {
                    const rel = wrap180(s.angle + wheelDeg);
                    const c = Math.max(0, Math.cos((rel * Math.PI) / 180));
                    const op = 0.14 + 0.78 * Math.pow(c, 2.3);
                    s.textEl.style.opacity = op.toFixed(3);
                }
                for (const d of dotEls) {
                    const rel = wrap180(d.angle + wheelDeg);
                    const c = Math.max(0, Math.cos((rel * Math.PI) / 180));
                    d.dot.style.opacity = (0.1 + 0.34 * Math.pow(c, 1.8)).toFixed(3);
                }
            };

            const snapToIndex = (index, durationMs = 540) => {
                activeIndex = ((index % items.length) + items.length) % items.length;
                const desired = -slotAngles[activeIndex];
                const delta = wrap180(desired - wheelDeg);
                snapAnim = {
                    from: wheelDeg,
                    to: wheelDeg + delta,
                    start: performance.now(),
                    duration: durationMs
                };
            };

            const nearestIndexFor = (deg) => {
                let bestIdx = 0;
                let bestDist = Infinity;
                for (let i = 0; i < slotAngles.length; i++) {
                    const dist = Math.abs(wrap180(slotAngles[i] + deg));
                    if (dist < bestDist) {
                        bestDist = dist;
                        bestIdx = i;
                    }
                }
                return bestIdx;
            };

            paint();

            const runId = this._runId;
            const tick = (now) => {
                if (runId !== this._runId) return;
                const dt = Math.min(48, Math.max(0, now - lastFrameTime));
                lastFrameTime = now;

                if (!dragging) {
                    if (snapAnim) {
                        const t = Math.min(1, (now - snapAnim.start) / snapAnim.duration);
                        const eased = 1 - Math.pow(1 - t, 3);
                        wheelDeg = snapAnim.from + (snapAnim.to - snapAnim.from) * eased;
                        if (t >= 1) {
                            wheelDeg = snapAnim.to;
                            snapAnim = null;
                        }
                        paint();
                    } else if (idleEnabled && now >= idleStartsAt && this.active) {
                        // Gentle planetary drift (~11 deg/sec) bringing next fact up to 12 o'clock
                        wheelDeg -= (11 * dt) / 1000;
                        activeIndex = nearestIndexFor(wheelDeg);
                        paint();
                    }
                }

                if (this.active && (!reduced || snapAnim || dragging)) {
                    this._rafId = root.requestAnimationFrame(tick);
                } else {
                    this._rafId = 0;
                }
            };

            const ensureLoop = () => {
                if (!this._rafId && this.active) {
                    lastFrameTime = performance.now();
                    this._rafId = root.requestAnimationFrame(tick);
                }
            };

            if (!reduced && this.active) {
                ensureLoop();
            }

            const pointerAngleDeg = (clientX, clientY) => {
                const rect = svg.getBoundingClientRect();
                const cx = rect.left + rect.width / 2;
                const cy = rect.top + rect.height / 2;
                return (Math.atan2(clientY - cy, clientX - cx) * 180) / Math.PI;
            };

            let activePointerId = null;
            let lastAngle = 0;
            let lastMoveTs = 0;
            let velDegPerMs = 0;
            let totalMovedDeg = 0;
            let dragStartIdx = 0;

            const onPointerDown = (e) => {
                if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
                e.stopPropagation();
                e.preventDefault();
                idleEnabled = false;
                snapAnim = null;
                dragging = true;
                activePointerId = e.pointerId;
                lastAngle = pointerAngleDeg(e.clientX, e.clientY);
                lastMoveTs = performance.now();
                velDegPerMs = 0;
                totalMovedDeg = 0;
                dragStartIdx = nearestIndexFor(wheelDeg);
                wrap.classList.add('is-dragging');
                try { hit.setPointerCapture?.(e.pointerId); } catch { /* synthetic events */ }
                ensureLoop();
            };

            const onPointerMove = (e) => {
                if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
                e.stopPropagation();
                e.preventDefault();
                const now = performance.now();
                const ang = pointerAngleDeg(e.clientX, e.clientY);
                const dAng = wrap180(ang - lastAngle);
                const dt = Math.max(4, now - lastMoveTs);
                wheelDeg += dAng;
                totalMovedDeg += Math.abs(dAng);
                velDegPerMs = velDegPerMs * 0.55 + (dAng / dt) * 0.45;
                lastAngle = ang;
                lastMoveTs = now;
                paint();
            };

            const onPointerEnd = (e) => {
                if (!dragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
                e.stopPropagation();
                dragging = false;
                activePointerId = null;
                wrap.classList.remove('is-dragging');

                if (totalMovedDeg < 4 && items.length > 1) {
                    const tapClockDeg = wrap180(pointerAngleDeg(e.clientX, e.clientY) + 90);
                    let tappedIdx = nearestIndexFor(wheelDeg - tapClockDeg);
                    if (tappedIdx === dragStartIdx) {
                        tappedIdx = (dragStartIdx + 1) % items.length;
                    }
                    snapToIndex(tappedIdx, 520);
                    ensureLoop();
                    return;
                }

                const coast = Math.max(-145, Math.min(145, velDegPerMs * 250));
                const projected = wheelDeg + coast;
                let targetIdx = nearestIndexFor(projected);

                if (targetIdx === dragStartIdx && Math.abs(velDegPerMs) > 0.08 && items.length > 1) {
                    targetIdx = velDegPerMs < 0
                        ? (dragStartIdx + 1) % items.length
                        : (dragStartIdx - 1 + items.length) % items.length;
                }

                snapToIndex(targetIdx, 560);
                ensureLoop();
            };

            const stopTouchBubble = (e) => {
                e.stopPropagation();
            };

            hit.addEventListener('pointerdown', onPointerDown);
            hit.addEventListener('pointermove', onPointerMove);
            hit.addEventListener('pointerup', onPointerEnd);
            hit.addEventListener('pointercancel', onPointerEnd);
            hit.addEventListener('touchstart', stopTouchBubble, { passive: true });
            hit.addEventListener('touchmove', stopTouchBubble, { passive: true });
            hit.addEventListener('touchend', stopTouchBubble, { passive: true });

            this._orbitCleanups.push(() => {
                hit.removeEventListener('pointerdown', onPointerDown);
                hit.removeEventListener('pointermove', onPointerMove);
                hit.removeEventListener('pointerup', onPointerEnd);
                hit.removeEventListener('pointercancel', onPointerEnd);
                hit.removeEventListener('touchstart', stopTouchBubble);
                hit.removeEventListener('touchmove', stopTouchBubble);
                hit.removeEventListener('touchend', stopTouchBubble);
            });
        }

        // 1. Film-edge rebate rail (35mm sprockets + DX printing, or 120 backing markings)
        _renderRail(f, reduced) {
            const is120 = f.format === '120';
            const wrap = document.createElement('div');
            wrap.className = `cs-rail${is120 ? ' is-120' : ''}${reduced ? ' is-static' : ''}`;

            const topTrack = document.createElement('div');
            topTrack.className = 'cs-rail-sprockets cs-rail-sprockets--top';
            topTrack.setAttribute('aria-hidden', 'true');

            const botTrack = document.createElement('div');
            botTrack.className = 'cs-rail-sprockets cs-rail-sprockets--bot';
            botTrack.setAttribute('aria-hidden', 'true');

            const viewport = document.createElement('div');
            viewport.className = 'cs-rail-viewport';

            const tokens = [];
            if (f.film) tokens.push({ text: f.film, strong: true });
            else if (f.camera) tokens.push({ text: f.camera, strong: true });

            if (is120) {
                tokens.push({ text: `120`, badge: true });
                tokens.push({ text: `◂ ${f.frame} ▸`, frame: true });
            } else {
                if (f.format) tokens.push({ text: f.format, badge: true });
                tokens.push({ text: `${f.frame}A`, frame: true });
            }

            if (f.placeShort) tokens.push({ text: f.placeShort });
            if (f.dateShort) tokens.push({ text: f.dateShort });
            if (f.film && f.camera) tokens.push({ text: f.camera });
            if (f.boxIso) tokens.push({ text: f.boxIso });
            if (f.exif) {
                if (f.exif.focal) tokens.push({ text: f.exif.focal });
                if (f.exif.aperture) tokens.push({ text: f.exif.aperture });
                if (f.exif.shutter) tokens.push({ text: f.exif.shutter });
                if (f.exif.iso) tokens.push({ text: f.exif.iso });
            }

            const buildRun = () => {
                const run = document.createElement('span');
                run.className = 'cs-rail-run';
                tokens.forEach((tok, idx) => {
                    const span = document.createElement('span');
                    span.className = 'cs-rail-tok';
                    if (tok.strong) span.classList.add('is-strong');
                    if (tok.badge) span.classList.add('is-badge');
                    if (tok.frame) span.classList.add('is-frame');
                    span.textContent = tok.text;
                    run.appendChild(span);
                    if (idx < tokens.length - 1 || !reduced) {
                        const sep = document.createElement('span');
                        sep.className = 'cs-rail-sep';
                        sep.textContent = '·';
                        run.appendChild(sep);
                    }
                });
                return run;
            };

            const marquee = document.createElement('div');
            marquee.className = 'cs-rail-marquee';
            marquee.appendChild(buildRun());
            if (!reduced) {
                marquee.appendChild(buildRun());
            }

            viewport.appendChild(marquee);
            wrap.append(topTrack, viewport, botTrack);
            this.el.appendChild(wrap);
        }

        // 2. SLR viewfinder segmented-LCD readout
        _renderViewfinder(f, reduced) {
            const pages = [];
            if (f.exif) {
                const expFields = [
                    f.exif.shutter ? { label: 'TV', value: f.exif.shutter } : null,
                    f.exif.aperture ? { label: 'AV', value: f.exif.aperture } : null,
                    f.exif.iso ? { label: 'ISO', value: f.exif.iso.replace(/^ISO\s*/, '') } : null,
                    f.exif.focal ? { label: 'MM', value: f.exif.focal.replace(/MM$/, '') } : null
                ].filter(Boolean);
                if (expFields.length) pages.push(expFields);
            }

            const placeDate = [
                f.placeShort ? { label: 'LOC', value: f.placeShort } : null,
                f.dateShort ? { label: 'DATE', value: f.dateShort } : null
            ].filter(Boolean);
            if (placeDate.length) pages.push(placeDate);

            const gearFields = [
                f.camera ? { label: 'BODY', value: shortenCamera(f.camera) } : null,
                f.film ? { label: 'FILM', value: shortenFilm(f.film) } : null,
                f.boxIso ? { label: 'ISO', value: f.boxIso.replace(/^ISO\s*/, '') } : null
            ].filter(Boolean);
            if (gearFields.length) pages.push(gearFields);

            if (!pages.length) return;

            const shell = document.createElement('div');
            shell.className = 'cs-vf';

            const dot = document.createElement('span');
            dot.className = 'cs-vf-lock';
            dot.setAttribute('aria-hidden', 'true');

            const row = document.createElement('div');
            row.className = 'cs-vf-row';

            const meter = document.createElement('div');
            meter.className = 'cs-vf-meter';
            meter.setAttribute('aria-hidden', 'true');
            meter.innerHTML = '<span>-2</span><i></i><i></i><span>0</span><i></i><i></i><span>+2</span>';

            shell.append(dot, row, meter);
            this.el.appendChild(shell);

            // Build flat steps across pages so active blink steps across each field,
            // swapping pages smoothly as it moves through every honest datum.
            const steps = [];
            pages.forEach((fields, pageIdx) => {
                fields.forEach((_, fieldIdx) => {
                    steps.push({ pageIdx, fieldIdx });
                });
            });

            const paintStep = (stepIndex) => {
                const { pageIdx, fieldIdx } = steps[stepIndex % steps.length];
                const fields = pages[pageIdx];
                row.innerHTML = '';
                fields.forEach((field, idx) => {
                    const item = document.createElement('span');
                    item.className = 'cs-vf-item';
                    if (idx === fieldIdx && !reduced) {
                        item.classList.add('is-active');
                    }
                    const lbl = document.createElement('span');
                    lbl.className = 'cs-vf-lbl';
                    lbl.textContent = field.label;
                    const val = document.createElement('span');
                    val.className = 'cs-vf-val';
                    val.textContent = field.value;
                    item.append(lbl, val);
                    row.appendChild(item);
                });
            };

            let currentStep = 0;
            paintStep(currentStep);

            if (!reduced && this.active && steps.length > 1) {
                const runId = this._runId;
                this._setInterval(() => {
                    if (runId !== this._runId || !this.active) return;
                    currentStep = (currentStep + 1) % steps.length;
                    paintStep(currentStep);
                }, 1750);
            }
        }

        // 3. Point-and-shoot quartz dateback orange 7-segment imprint
        _renderDateback(f, reduced) {
            const lines = [];
            if (f.dateQuartz) lines.push(f.dateQuartz);
            if (f.placeShort) lines.push(f.placeShort);
            if (f.camera) lines.push(f.camera);
            if (f.film) {
                lines.push(f.boxIso && !f.film.includes(f.boxIso.slice(4)) ? `${f.film} · ${f.boxIso}` : f.film);
            } else if (f.exposureLine) {
                lines.push(f.exif?.focal ? `${f.exif.focal} · ${f.exposureLine}` : f.exposureLine);
            }
            if (!lines.length) return;

            const wrap = document.createElement('div');
            wrap.className = 'cs-db';

            const tag = document.createElement('span');
            tag.className = 'cs-db-tag';
            tag.textContent = 'QUARTZ';

            const display = document.createElement('span');
            display.className = 'cs-db-text';

            wrap.append(tag, display);
            this.el.appendChild(wrap);

            if (reduced || !this.active) {
                display.textContent = lines.slice(0, 2).join('   ');
                display.classList.add('is-lit');
                return;
            }

            const runId = this._runId;
            let lineIdx = 0;

            const cycleLine = () => {
                if (runId !== this._runId || !this.active) return;
                const text = lines[lineIdx];
                display.textContent = '';
                display.classList.remove('is-fading');
                display.classList.add('is-lit');

                let charIdx = 0;
                const typeChar = () => {
                    if (runId !== this._runId || !this.active) return;
                    charIdx += 1;
                    display.textContent = text.slice(0, charIdx);
                    if (charIdx < text.length) {
                        this._setTimeout(typeChar, 42);
                        return;
                    }
                    // Hold illuminated glow, then fade softly and advance
                    this._setTimeout(() => {
                        if (runId !== this._runId || !this.active) return;
                        display.classList.add('is-fading');
                        this._setTimeout(() => {
                            if (runId !== this._runId || !this.active) return;
                            lineIdx = (lineIdx + 1) % lines.length;
                            cycleLine();
                        }, 360);
                    }, 1500);
                };

                typeChar();
            };

            cycleLine();
        }

        // 4. Contact sheet frame row with moving grease-pencil highlight
        _renderContact(f, reduced) {
            const cells = [];
            if (f.location || f.country) {
                cells.push({
                    num: f.frame,
                    top: f.location || f.country,
                    sub: f.location ? (f.country || f.state) : ''
                });
            }
            if (f.dateCompact) {
                cells.push({
                    num: padFrame(Number(f.frame) + 1),
                    top: f.dateCompact,
                    sub: f.dateYear
                });
            }
            if (f.camera) {
                const split = splitTwoLines(f.camera);
                cells.push({
                    num: padFrame(Number(f.frame) + 2),
                    top: split[0],
                    sub: split[1] || f.format
                });
            }
            if (f.film) {
                const split = splitFilmTwoLines(f.film);
                cells.push({
                    num: padFrame(Number(f.frame) + 3),
                    top: split[0],
                    sub: split[1] || f.boxIso
                });
            } else if (f.exif && (f.exif.aperture || f.exif.shutter || f.exif.iso)) {
                cells.push({
                    num: padFrame(Number(f.frame) + 3),
                    top: [f.exif.aperture, f.exif.shutter].filter(Boolean).join(' '),
                    sub: [f.exif.iso, f.exif.focal].filter(Boolean).join(' ')
                });
            }
            if (!cells.length) return;

            const sheet = document.createElement('div');
            sheet.className = 'cs-contact';

            const edge = document.createElement('div');
            edge.className = 'cs-contact-edge';
            const edgeLeft = document.createElement('span');
            edgeLeft.textContent = f.film ? `${f.format || 'FILM'}  ${f.boxIso}`.trim() : (f.camera || 'CONTACT');
            const edgeRight = document.createElement('span');
            edgeRight.textContent = `▸ PROOF ${f.frame}`;
            edge.append(edgeLeft, edgeRight);

            const grid = document.createElement('div');
            grid.className = 'cs-contact-grid';
            grid.style.setProperty('--cs-cells', String(cells.length));

            const frameEls = cells.map((cell) => {
                const frameEl = document.createElement('div');
                frameEl.className = 'cs-contact-cell';

                const num = document.createElement('span');
                num.className = 'cs-contact-num';
                num.textContent = `${cell.num}A`;

                const box = document.createElement('div');
                box.className = 'cs-contact-box';

                const top = document.createElement('span');
                top.className = 'cs-contact-top';
                top.textContent = cell.top;

                const sub = document.createElement('span');
                sub.className = 'cs-contact-sub';
                sub.textContent = cell.sub;

                // Hand-drawn grease-pencil oval (SVG) shown on the active frame
                const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                svg.setAttribute('class', 'cs-contact-pencil');
                svg.setAttribute('viewBox', '0 0 100 54');
                svg.setAttribute('preserveAspectRatio', 'none');
                svg.setAttribute('aria-hidden', 'true');
                const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                path.setAttribute('d', 'M 14 7 C 39 2, 79 3, 93 12 C 99 19, 97 38, 86 46 C 69 53, 24 52, 9 43 C 1 35, 3 15, 19 8 C 32 3, 52 3, 66 5');
                svg.appendChild(path);

                box.append(top, sub, svg);
                frameEl.append(num, box);
                grid.appendChild(frameEl);
                return frameEl;
            });

            sheet.append(edge, grid);
            this.el.appendChild(sheet);

            let activeIdx = 0;
            const setMark = (idx) => {
                frameEls.forEach((el, i) => {
                    el.classList.toggle('is-marked', i === idx);
                });
            };
            setMark(activeIdx);

            if (!reduced && this.active && frameEls.length > 1) {
                const runId = this._runId;
                this._setInterval(() => {
                    if (runId !== this._runId || !this.active) return;
                    activeIdx = (activeIdx + 1) % frameEls.length;
                    setMark(activeIdx);
                }, 2200);
            }
        }

        // 5. Engraved lens barrel / focus ring scrolling past a fixed center index
        _renderLens(f, reduced) {
            const values = [];
            if (f.placeShort) values.push(f.placeShort);
            if (f.dateShort) values.push(f.dateShort);
            if (f.camera) values.push(f.camera);
            if (f.film) values.push(f.film);
            if (f.boxIso && !f.film.includes(f.boxIso.slice(4))) values.push(f.boxIso);
            if (f.exif) {
                if (f.exif.focal) values.push(f.exif.focal);
                if (f.exif.aperture) values.push(f.exif.aperture);
                if (f.exif.shutter) values.push(f.exif.shutter);
                if (f.exif.iso) values.push(f.exif.iso);
            }
            if (!values.length) return;

            const barrel = document.createElement('div');
            barrel.className = `cs-lens${reduced ? ' is-static' : ''}`;

            const knurlTop = document.createElement('div');
            knurlTop.className = 'cs-lens-knurl cs-lens-knurl--top';
            knurlTop.setAttribute('aria-hidden', 'true');

            const knurlBot = document.createElement('div');
            knurlBot.className = 'cs-lens-knurl cs-lens-knurl--bot';
            knurlBot.setAttribute('aria-hidden', 'true');

            const indexMark = document.createElement('span');
            indexMark.className = 'cs-lens-index';
            indexMark.setAttribute('aria-hidden', 'true');

            const scale = document.createElement('div');
            scale.className = 'cs-lens-scale';

            const buildRing = () => {
                const run = document.createElement('span');
                run.className = 'cs-lens-run';
                values.forEach((val) => {
                    const item = document.createElement('span');
                    item.className = 'cs-lens-val';
                    const ticks = document.createElement('span');
                    ticks.className = 'cs-lens-ticks';
                    ticks.setAttribute('aria-hidden', 'true');
                    const txt = document.createElement('span');
                    txt.className = 'cs-lens-engraved';
                    txt.textContent = val;
                    item.append(ticks, txt);
                    run.appendChild(item);
                });
                return run;
            };

            const track = document.createElement('div');
            track.className = 'cs-lens-track';
            track.appendChild(buildRing());
            if (!reduced) {
                track.appendChild(buildRing());
            }

            scale.appendChild(track);
            barrel.append(knurlTop, indexMark, scale, knurlBot);
            this.el.appendChild(barrel);
        }
    }

    function buildCalmFacts(f) {
        const items = [];
        if (f.placeShort) items.push(f.placeShort);
        if (f.dateShort) items.push(f.dateShort);
        if (f.camera) items.push(f.camera);

        if (f.film) {
            const parts = [f.film];
            if (f.boxIso && !f.film.includes(f.boxIso.slice(4))) {
                parts.push(f.boxIso);
            }
            if (f.format && !f.film.includes(f.format)) {
                parts.push(f.format);
            }
            items.push(parts.join(' · '));
        } else if (f.exif) {
            const exp = [
                f.exif.focal,
                f.exif.aperture,
                f.exif.shutter,
                f.exif.iso
            ].filter(Boolean);
            if (exp.length) items.push(exp.join(' · '));
        }
        return items;
    }

    function padFrame(n) {
        return String(Math.max(1, n % 37 || 1)).padStart(2, '0');
    }

    function shortenCamera(name) {
        return name
            .replace(/\bWHITE FACE\b/i, '')
            .replace(/\bREBEL\b/i, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function shortenFilm(name) {
        return name
            .replace(/^KODAK\s+/i, '')
            .replace(/\s+PRO\b/i, '')
            .trim();
    }

    function splitTwoLines(text) {
        const words = text.split(/\s+/).filter(Boolean);
        if (words.length <= 1) return [text, ''];
        const mid = Math.ceil(words.length / 2);
        return [words.slice(0, mid).join(' '), words.slice(mid).join(' ')];
    }

    function splitFilmTwoLines(film) {
        const clean = film.replace(/^(KODAK|FUJIFILM|ILFORD|CINESTILL)\s+/i, '').trim();
        return splitTwoLines(clean || film);
    }

    CameraStrip.VARIANTS = VARIANTS;
    CameraStrip.parseExifFromBuffer = parseExifFromBuffer;
    root.CameraStrip = CameraStrip;
})(window);
