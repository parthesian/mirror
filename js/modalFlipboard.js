/**
 * Airport-style split-flap metadata strip for the mobile portrait photo popup.
 *
 * Cycles one metadata line at a time (country, date, camera, film) with a
 * left-to-right mechanical split-flap wave. Classic script; sets
 * window.ModalFlipboard.
 */
(function attachModalFlipboard(root) {
    const DRUM = ' ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789,.-/';
    const HOLD_MS = 2150;
    const STAGGER_MS = 24;
    const HALF_MS = 56;
    const INTERMEDIATE_TICKS = 2;
    const MIN_COLS = 24;
    const MAX_COLS = 28;

    class ModalFlipboard {
        constructor(containerEl) {
            this.el = containerEl;
            this.lines = [];
            this.cols = MIN_COLS;
            this.index = 0;
            this.cells = [];
            this.dots = [];
            this.active = false;
            this._runId = 0;
            this._timer = 0;
            this._anims = new Set();
        }

        prefersReducedMotion() {
            return Boolean(root.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
        }

        setLines(rawLines, { active = true } = {}) {
            this.stop();
            const cleaned = (rawLines || [])
                .map((s) => String(s || '').trim().toUpperCase())
                .filter(Boolean);
            this.lines = cleaned;
            this.index = 0;
            this.active = Boolean(active);

            if (!this.el) return;
            if (!cleaned.length) {
                this.el.classList.add('hidden');
                this.el.innerHTML = '';
                this.cells = [];
                this.dots = [];
                return;
            }

            const longest = cleaned.reduce((max, line) => Math.max(max, line.length), 0);
            this.cols = Math.max(MIN_COLS, Math.min(MAX_COLS, longest));
            this.el.classList.remove('hidden');
            this._buildDom();
            this._paintImmediate(this._pad(cleaned[0]));
            this._updateDots(0);

            if (this.active && cleaned.length > 1) {
                this._scheduleNext();
            }
        }

        setActive(active) {
            const next = Boolean(active);
            if (next === this.active) return;
            this.active = next;
            if (!this.active) {
                this.stop();
                if (this.lines.length) {
                    this._paintImmediate(this._pad(this.lines[this.index] || this.lines[0]));
                }
            } else if (this.lines.length > 1) {
                this._scheduleNext();
            }
        }

        stop() {
            this._runId += 1;
            if (this._timer) {
                root.clearTimeout(this._timer);
                this._timer = 0;
            }
            for (const anim of this._anims) {
                try {
                    anim.cancel();
                } catch {
                    /* Animation already finished or detached. */
                }
            }
            this._anims.clear();
            for (const cell of this.cells) {
                cell.root.classList.remove('is-flipping');
                cell.flapTop.style.transform = '';
                cell.flapBot.style.transform = '';
            }
        }

        _pad(text) {
            const str = text.length > this.cols ? `${text.slice(0, this.cols - 1)}…` : text;
            return str.padEnd(this.cols, ' ');
        }

        _buildDom() {
            this.el.innerHTML = '';
            const bar = document.createElement('div');
            bar.className = 'fb-bar';
            bar.style.setProperty('--fb-cols', String(this.cols));

            this.cells = [];
            for (let i = 0; i < this.cols; i++) {
                const cell = document.createElement('span');
                cell.className = 'fb-cell is-empty';
                cell.setAttribute('aria-hidden', 'true');

                const topNext = this._makeHalf('fb-half fb-top-next');
                const botCurr = this._makeHalf('fb-half fb-bot-curr');
                const flapTop = this._makeHalf('fb-half fb-flap-top');
                const flapBot = this._makeHalf('fb-half fb-flap-bot');
                const hinge = document.createElement('span');
                hinge.className = 'fb-hinge';

                cell.append(topNext.wrap, botCurr.wrap, flapTop.wrap, flapBot.wrap, hinge);
                bar.appendChild(cell);

                this.cells.push({
                    root: cell,
                    char: ' ',
                    topNext: topNext.glyph,
                    botCurr: botCurr.glyph,
                    flapTop: flapTop.wrap,
                    flapTopGlyph: flapTop.glyph,
                    flapBot: flapBot.wrap,
                    flapBotGlyph: flapBot.glyph
                });
            }

            const sr = document.createElement('span');
            sr.className = 'fb-sr-only';
            this._sr = sr;

            this.el.append(bar, sr);

            this.dots = [];
            if (this.lines.length > 1) {
                const pips = document.createElement('div');
                pips.className = 'fb-pips';
                pips.setAttribute('aria-hidden', 'true');
                for (let i = 0; i < this.lines.length; i++) {
                    const dot = document.createElement('span');
                    dot.className = 'fb-pip';
                    pips.appendChild(dot);
                    this.dots.push(dot);
                }
                this.el.appendChild(pips);
            }
        }

        _makeHalf(className) {
            const wrap = document.createElement('span');
            wrap.className = className;
            const glyph = document.createElement('span');
            glyph.className = 'fb-glyph';
            wrap.appendChild(glyph);
            return { wrap, glyph };
        }

        _displayChar(ch) {
            return ch === ' ' ? '\u00A0' : ch;
        }

        _paintImmediate(padded) {
            for (let i = 0; i < this.cells.length; i++) {
                const ch = padded[i] || ' ';
                const cell = this.cells[i];
                const glyph = this._displayChar(ch);
                cell.char = ch;
                cell.topNext.textContent = glyph;
                cell.botCurr.textContent = glyph;
                cell.flapTopGlyph.textContent = glyph;
                cell.flapBotGlyph.textContent = glyph;
                cell.flapTop.style.transform = '';
                cell.flapBot.style.transform = '';
                cell.root.classList.remove('is-flipping');
                cell.root.classList.toggle('is-empty', ch === ' ');
            }
            if (this._sr) {
                this._sr.textContent = this.lines[this.index] || '';
            }
        }

        _updateDots(activeIndex) {
            for (let i = 0; i < this.dots.length; i++) {
                this.dots[i].classList.toggle('is-active', i === activeIndex);
            }
        }

        _scheduleNext() {
            const runId = this._runId;
            if (this._timer) root.clearTimeout(this._timer);
            this._timer = root.setTimeout(() => {
                this._timer = 0;
                if (runId !== this._runId || !this.active || this.lines.length <= 1) return;
                void this._advance(runId);
            }, HOLD_MS);
        }

        async _advance(runId) {
            const nextIndex = (this.index + 1) % this.lines.length;
            this.index = nextIndex;
            const target = this._pad(this.lines[nextIndex]);
            this._updateDots(nextIndex);
            if (this._sr) {
                this._sr.textContent = this.lines[nextIndex];
            }

            if (this.prefersReducedMotion()) {
                this._paintImmediate(target);
                if (runId === this._runId && this.active) {
                    this._scheduleNext();
                }
                return;
            }

            const tasks = [];
            let waveSlot = 0;
            for (let i = 0; i < this.cells.length; i++) {
                const cell = this.cells[i];
                const toChar = target[i] || ' ';
                if (cell.char === toChar) continue;
                const delay = waveSlot * STAGGER_MS;
                waveSlot += 1;
                tasks.push(this._flipCell(cell, cell.char, toChar, delay, runId));
            }

            await Promise.all(tasks);
            if (runId === this._runId && this.active) {
                this._scheduleNext();
            }
        }

        _buildSequence(fromChar, toChar) {
            const seq = [];
            let prev = fromChar;
            let cursor = DRUM.indexOf(fromChar);
            if (cursor < 0) cursor = 1;
            const step = 7 + Math.floor(Math.random() * 9);
            for (let k = 0; k < INTERMEDIATE_TICKS; k++) {
                cursor = (cursor + step + k * 5) % DRUM.length;
                let candidate = DRUM[cursor];
                if (candidate === ' ' || candidate === prev || candidate === toChar) {
                    candidate = DRUM[(cursor + 3) % (DRUM.length - 1) + 1];
                }
                seq.push(candidate);
                prev = candidate;
            }
            seq.push(toChar);
            return seq;
        }

        async _flipCell(cell, fromChar, toChar, delay, runId) {
            if (delay > 0) {
                await this._wait(delay);
                if (runId !== this._runId) return;
            }

            const steps = this._buildSequence(fromChar, toChar);
            let current = fromChar;
            for (const next of steps) {
                if (runId !== this._runId) return;
                await this._flipStep(cell, current, next, runId);
                current = next;
            }
            if (runId === this._runId) {
                cell.char = toChar;
                cell.root.classList.remove('is-flipping');
                cell.root.classList.toggle('is-empty', toChar === ' ');
            }
        }

        async _flipStep(cell, prevChar, nextChar, runId) {
            const prevGlyph = this._displayChar(prevChar);
            const nextGlyph = this._displayChar(nextChar);

            cell.root.classList.add('is-flipping');
            cell.root.classList.toggle('is-empty', prevChar === ' ' && nextChar === ' ');
            cell.topNext.textContent = nextGlyph;
            cell.flapTopGlyph.textContent = prevGlyph;
            cell.botCurr.textContent = prevGlyph;
            cell.flapBotGlyph.textContent = nextGlyph;

            cell.flapTop.style.transform = 'rotateX(0deg)';
            cell.flapBot.style.transform = 'rotateX(90deg)';

            const topAnim = cell.flapTop.animate(
                [
                    { transform: 'rotateX(0deg)', filter: 'brightness(1)' },
                    { transform: 'rotateX(-90deg)', filter: 'brightness(0.58)' }
                ],
                { duration: HALF_MS, easing: 'ease-in', fill: 'forwards' }
            );
            this._anims.add(topAnim);
            try {
                await topAnim.finished;
            } catch {
                return;
            } finally {
                this._anims.delete(topAnim);
            }
            if (runId !== this._runId) return;

            cell.flapTop.style.transform = 'rotateX(-90deg)';
            topAnim.cancel();

            const botAnim = cell.flapBot.animate(
                [
                    { transform: 'rotateX(90deg)', filter: 'brightness(1.18)' },
                    { transform: 'rotateX(0deg)', filter: 'brightness(1)' }
                ],
                { duration: HALF_MS, easing: 'ease-out', fill: 'forwards' }
            );
            this._anims.add(botAnim);
            try {
                await botAnim.finished;
            } catch {
                return;
            } finally {
                this._anims.delete(botAnim);
            }
            if (runId !== this._runId) return;

            cell.char = nextChar;
            cell.botCurr.textContent = nextGlyph;
            cell.flapTopGlyph.textContent = nextGlyph;
            cell.flapTop.style.transform = '';
            cell.flapBot.style.transform = '';
            botAnim.cancel();
        }

        _wait(ms) {
            return new Promise((resolve) => root.setTimeout(resolve, ms));
        }
    }

    root.ModalFlipboard = ModalFlipboard;
})(window);
