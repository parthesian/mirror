(function attachIntroVeil(root) {
    const STORAGE_KEY = 'mirror-intro-seen';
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

    function markSeenOnce() {
        try {
            if (root.sessionStorage?.getItem(STORAGE_KEY) === '1') {
                return false;
            }
            root.sessionStorage?.setItem(STORAGE_KEY, '1');
            return true;
        } catch {
            return true;
        }
    }

    function mountIntro() {
        if (!document.body || !markSeenOnce()) return;

        const veil = document.createElement('div');
        veil.id = 'intro-veil';
        veil.className = 'intro-veil';
        veil.setAttribute('aria-hidden', 'true');

        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', MARK_VIEWBOX);
        svg.setAttribute('class', 'intro-veil-svg');
        svg.setAttribute('aria-hidden', 'true');

        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('class', 'intro-veil-path');
        path.setAttribute('d', MARK_PATH);
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('stroke', 'currentColor');
        path.setAttribute('stroke-width', '9');
        path.setAttribute('stroke-linejoin', 'round');
        path.setAttribute('stroke-linecap', 'round');

        svg.appendChild(path);
        veil.appendChild(svg);
        document.body.appendChild(veil);

        if (typeof path.getTotalLength === 'function') {
            path.style.setProperty('--intro-mark-len', String(Math.ceil(path.getTotalLength())));
        }

        const reduced = Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        let removed = false;
        const cleanup = () => {
            if (removed) return;
            removed = true;
            root.clearTimeout(fallbackTimer);
            veil.remove();
        };

        const fallbackTimer = root.setTimeout(cleanup, reduced ? 1100 : 2500);
        veil.addEventListener('animationend', (event) => {
            if (event.target === veil) cleanup();
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountIntro);
    } else {
        mountIntro();
    }
})(window);
