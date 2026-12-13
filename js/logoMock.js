(function attachLogoMock(root) {
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const MARK_VIEWBOX = '30 35 460 550';
    const MARK_PATH =
        'M 317 52 C 358 64 375 85 434 87 C 400 112 375 140 375 163 Q 375 178 442 210 ' +
        'C 381 205 375 218 368 265 C 358 216 336 199 298 206 C 245 216 199 204 193 226 ' +
        'C 188 245 194 279 207 289 C 226 304 251 317 272 340 C 310 378 351 371 361 305 ' +
        'C 374 352 403 365 479 382 C 397 390 383 398 381 443 Q 380 463 427 468 ' +
        'C 390 470 375 475 359 506 C 362 470 367 437 356 416 C 347 399 320 403 309 420 ' +
        'C 281 465 278 513 272 569 C 247 508 265 460 280 414 C 293 375 265 351 220 336 ' +
        'C 173 320 167 342 112 382 C 144 328 174 306 160 245 C 151 206 105 143 44 74 ' +
        'C 118 113 136 173 201 177 C 237 179 291 174 325 165 C 346 159 350 130 359 112 ' +
        'Q 362 101 317 52 Z';

    const VARIANTS = [
        { id: 'header', label: 'Header' },
        { id: 'hub', label: 'Hub' },
        { id: 'intro', label: 'Intro' },
        { id: 'marker', label: 'Marker' },
        { id: 'popup', label: 'Popup' },
        { id: 'colophon', label: 'Colophon' }
    ];
    const VALID_IDS = new Set(VARIANTS.map((v) => v.id));

    let currentVariant = readParam('logo', 'header');
    let introTimer = 0;
    let pickerEl = null;
    let introEl = null;
    let replayBtn = null;

    function readParam(name, fallback) {
        try {
            const val = String(new URLSearchParams(root.location?.search || '').get(name) || '').trim().toLowerCase();
            if (name === 'logo') return VALID_IDS.has(val) ? val : fallback;
            return val || fallback;
        } catch {
            return fallback;
        }
    }

    function createMarkSvg(className, { stroked = false } = {}) {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', MARK_VIEWBOX);
        svg.setAttribute('class', className);
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', MARK_PATH);
        path.setAttribute('fill', 'currentColor');
        if (stroked) {
            path.setAttribute('class', 'logo-intro-path');
            path.setAttribute('stroke', 'currentColor');
            path.setAttribute('stroke-width', '9');
            path.setAttribute('stroke-linejoin', 'round');
            path.setAttribute('stroke-linecap', 'round');
        }
        svg.appendChild(path);
        return svg;
    }

    function mountSlots() {
        const h1 = document.querySelector('.header h1');
        if (h1 && !h1.querySelector('.logo-header-mark')) {
            h1.prepend(createMarkSvg('logo-mark logo-header-mark'));
        }

        const explorerToolbar = document.querySelector('.globe-explorer-toolbar');
        if (explorerToolbar && !explorerToolbar.querySelector('.logo-globe-corner')) {
            const corner = document.createElement('span');
            corner.className = 'logo-globe-corner';
            corner.setAttribute('aria-hidden', 'true');
            corner.appendChild(createMarkSvg('logo-mark'));
            explorerToolbar.prepend(corner);
        }

        const hub = document.getElementById('cm-hub');
        if (hub && !hub.querySelector('.logo-hub-mark')) {
            hub.appendChild(createMarkSvg('logo-mark logo-hub-mark'));
        }

        const modalDetails = document.querySelector('#modal .modal-details');
        if (modalDetails && !modalDetails.querySelector('.logo-popup-seal')) {
            const seal = document.createElement('div');
            seal.className = 'logo-popup-seal';
            seal.setAttribute('aria-hidden', 'true');
            seal.appendChild(createMarkSvg('logo-mark'));
            modalDetails.appendChild(seal);
        }

        const main = document.querySelector('.main-content');
        if (main && !main.querySelector('.logo-colophon')) {
            const footer = document.createElement('footer');
            footer.className = 'logo-colophon';
            footer.setAttribute('aria-label', 'Archive colophon');
            footer.appendChild(createMarkSvg('logo-mark logo-colophon-mark'));
            const caption = document.createElement('span');
            caption.className = 'logo-colophon-text';
            caption.textContent = 'Parth Nain';
            footer.appendChild(caption);
            main.appendChild(footer);
        }

        if (!introEl) {
            introEl = document.createElement('div');
            introEl.id = 'logo-intro-veil';
            introEl.className = 'logo-intro-veil';
            introEl.setAttribute('aria-hidden', 'true');
            introEl.appendChild(createMarkSvg('logo-intro-svg', { stroked: true }));
            document.body.appendChild(introEl);
        }
    }

    function playIntro() {
        if (!introEl) return;
        root.clearTimeout(introTimer);
        const path = introEl.querySelector('.logo-intro-path');
        if (path && typeof path.getTotalLength === 'function') {
            const len = Math.ceil(path.getTotalLength());
            path.style.setProperty('--mark-len', String(len));
        }
        introEl.classList.remove('is-playing');
        void introEl.offsetWidth;
        introEl.classList.add('is-playing');

        const reduced = Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        introTimer = root.setTimeout(() => {
            introEl.classList.remove('is-playing');
        }, reduced ? 1200 : 2550);
    }

    function stopIntro() {
        root.clearTimeout(introTimer);
        introEl?.classList.remove('is-playing');
    }

    function mountPicker() {
        if (readParam('picker', '') === '0' || pickerEl) return;
        pickerEl = document.createElement('div');
        pickerEl.id = 'logo-mock-picker';
        pickerEl.className = 'logo-picker';
        pickerEl.setAttribute('role', 'group');
        pickerEl.setAttribute('aria-label', 'Logo placement');

        for (const v of VARIANTS) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'logo-pick-btn';
            btn.dataset.logoId = v.id;
            btn.textContent = v.label;
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                setVariant(v.id, { userInitiated: true });
            });
            pickerEl.appendChild(btn);
        }

        replayBtn = document.createElement('button');
        replayBtn.type = 'button';
        replayBtn.className = 'logo-pick-btn logo-pick-replay';
        replayBtn.textContent = '↺';
        replayBtn.title = 'Replay entrance';
        replayBtn.setAttribute('aria-label', 'Replay entrance');
        replayBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            playIntro();
        });
        pickerEl.appendChild(replayBtn);

        document.body.appendChild(pickerEl);
    }

    function syncPicker() {
        if (!pickerEl) return;
        for (const btn of pickerEl.querySelectorAll('.logo-pick-btn[data-logo-id]')) {
            const on = btn.dataset.logoId === currentVariant;
            btn.classList.toggle('is-active', on);
            btn.setAttribute('aria-pressed', String(on));
        }
        replayBtn?.classList.toggle('is-visible', currentVariant === 'intro');
    }

    function notifyGlobeMarkers() {
        root.dispatchEvent(new CustomEvent('logo-variant-change', { detail: { variant: currentVariant } }));
        root.globeExplorer?.map?.map?.triggerRepaint?.();
    }

    function waitForImages(fn, attempts = 40) {
        if (root.app?.imageService?.images?.length) {
            fn();
            return;
        }
        if (attempts <= 0) return;
        root.setTimeout(() => waitForImages(fn, attempts - 1), 150);
    }

    function applyContextForVariant(id, { userInitiated = false } = {}) {
        const autoContext = userInitiated || readParam('autocontext', '1') !== '0';
        if (!autoContext) return;

        if (id === 'marker') {
            if (root.modal?.isOpen) root.modal.close();
            waitForImages(() => {
                if (currentVariant === 'marker' && !root.globeExplorer?.isOpen) {
                    root.globeExplorer?.open?.();
                }
            });
            return;
        }

        if (id === 'popup') {
            if (root.globeExplorer?.isOpen) root.globeExplorer.close();
            waitForImages(() => {
                if (currentVariant === 'popup' && !root.modal?.isOpen) {
                    const first = root.app.imageService.images[0];
                    if (first) root.modal?.open?.(first.id);
                }
            });
            return;
        }

        if (id === 'colophon') {
            if (root.globeExplorer?.isOpen) root.globeExplorer.close();
            if (root.modal?.isOpen) root.modal.close();
            if (userInitiated) {
                const footer = document.querySelector('.logo-colophon');
                footer?.scrollIntoView?.({ behavior: 'smooth', block: 'end' });
            }
            return;
        }

        if (userInitiated) {
            if (root.globeExplorer?.isOpen) root.globeExplorer.close();
            if (root.modal?.isOpen) root.modal.close();
            if (id === 'header') {
                root.scrollTo?.({ top: 0, behavior: 'smooth' });
            }
        }
    }

    function setVariant(nextId, { userInitiated = false } = {}) {
        const id = VALID_IDS.has(nextId) ? nextId : 'header';
        currentVariant = id;
        document.body.dataset.logoVariant = id;
        syncPicker();
        notifyGlobeMarkers();

        try {
            const url = new URL(root.location.href);
            url.searchParams.set('logo', id);
            root.history?.replaceState?.(null, '', url.toString());
        } catch {
            /* History update optional. */
        }

        if (id === 'intro') {
            applyContextForVariant(id, { userInitiated });
            playIntro();
        } else {
            stopIntro();
            applyContextForVariant(id, { userInitiated });
        }
    }

    function init() {
        mountSlots();
        mountPicker();
        setVariant(currentVariant, { userInitiated: false });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    root.LogoMock = {
        MARK_PATH,
        MARK_VIEWBOX,
        VARIANTS,
        getVariant: () => currentVariant,
        isMarkerVariant: () => currentVariant === 'marker',
        setVariant,
        playIntro
    };
})(window);
