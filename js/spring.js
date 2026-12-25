/**
 * Critically damped scalar spring and smoothstep ramp.
 * Carries pointer release velocity cleanly and caps frame delta at 32ms so a
 * dropped frame slows motion instead of jumping.
 *
 * Classic script. Sets window.Spring.
 */
(function attachSpring(root) {
    const FRAME_CAP = 0.032;

    function ramp(from, to, t) {
        const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
        return x * x * (3 - 2 * x);
    }

    /**
     * @param {{ from: number, to: number, velocity?: number, speed: number, onFrame: (value: number) => void }} options
     *   velocity is in units per second; speed is the damping rate (20 settles in ~250ms).
     * @returns {{ stop: () => void, done: Promise<boolean> }} done resolves false if stopped early
     */
    function run({ from, to, velocity = 0, speed, onFrame }) {
        const offset = from - to;
        const drift = velocity + speed * offset;
        let frame = 0;
        let elapsed = 0;
        let last = 0;
        let active = true;
        let settle;
        const done = new Promise((resolve) => {
            settle = resolve;
        });

        if (
            (typeof root.matchMedia === 'function'
                && root.matchMedia('(prefers-reduced-motion: reduce)').matches)
            || (Math.abs(offset) < 0.001 && Math.abs(velocity) < 0.01)
        ) {
            active = false;
            onFrame(to);
            settle(true);
            return { done, stop() {} };
        }

        const step = (now) => {
            if (!active) return;
            elapsed += last ? Math.min(FRAME_CAP, (now - last) / 1000) : 0.016;
            last = now;
            const decay = Math.exp(-speed * elapsed);
            const value = (offset + drift * elapsed) * decay;
            if (Math.abs(value) < 0.002 && elapsed * speed > 3) {
                active = false;
                onFrame(to);
                settle(true);
                return;
            }
            onFrame(to + value);
            frame = requestAnimationFrame(step);
        };

        frame = requestAnimationFrame(step);
        return {
            done,
            stop() {
                if (!active) return;
                active = false;
                cancelAnimationFrame(frame);
                settle(false);
            }
        };
    }

    root.Spring = { run, ramp };
})(window);
