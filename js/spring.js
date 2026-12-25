/**
 * A critically damped spring on one number. It takes the finger's velocity, so
 * a released drag carries on instead of restarting, and it counts at most 32ms
 * per frame, so a dropped frame slows the motion instead of skipping it.
 *
 * Classic script. Sets window.Spring.
 */
(function attachSpring(root) {
    const FRAME_CAP = 0.032;

    /**
     * @param {{ from: number, to: number, velocity?: number, speed: number, onFrame: (value: number) => void }} options
     *   velocity is in units per second. speed is the spring's rate: 20 settles in about 250ms.
     * @returns {{ stop: () => void, done: Promise<boolean> }} done is false when the motion was stopped
     */
    function run({ from, to, velocity = 0, speed, onFrame }) {
        const offset = from - to;
        const drift = velocity + speed * offset;
        let frame = 0;
        let elapsed = 0;
        let last = 0;
        let settle;
        const done = new Promise((resolve) => {
            settle = resolve;
        });

        const step = (now) => {
            elapsed += last ? Math.min(FRAME_CAP, (now - last) / 1000) : 0.016;
            last = now;
            const decay = Math.exp(-speed * elapsed);
            const value = (offset + drift * elapsed) * decay;
            if (Math.abs(value) < 0.002 && elapsed * speed > 3) {
                onFrame(to);
                settle(true);
                return;
            }
            onFrame(to + value);
            frame = requestAnimationFrame(step);
        };

        if (root.matchMedia('(prefers-reduced-motion: reduce)').matches) {
            onFrame(to);
            settle(true);
        } else {
            frame = requestAnimationFrame(step);
        }
        return {
            done,
            stop() {
                cancelAnimationFrame(frame);
                settle(false);
            }
        };
    }

    root.Spring = { run };
})(window);
