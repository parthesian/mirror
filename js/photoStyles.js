/**
 * How one photo gives way to the next, picked with ?swipe=.
 *
 * Every style is a pose for both frames at progress t. The finger drives t
 * from 0, and a spring carries it to 1 on release, so nothing plays that the
 * finger did not start.
 *
 *   span     px of finger travel for a whole step
 *   speed    spring rate after release
 *   under    the incoming frame lies beneath the outgoing one
 *   veil     opacity of the layer over a frame; horizon.css decides what it is
 *   caption  how the new caption arrives once the finger lets go
 *
 * Classic script. Sets window.PhotoStyles.
 */
(function attachPhotoStyles(root) {
    const FILM_GAP = 16;

    const clamp = (value) => Math.min(1, Math.max(0, value));

    function ramp(from, to, t) {
        const x = clamp((t - from) / (to - from));
        return x * x * (3 - 2 * x);
    }

    const pitch = ({ leave, enter }) => (leave.width + (enter || leave).width) / 2 + FILM_GAP;

    const STYLES = {
        /** The photo lands first and the caption follows it, line by line. */
        unveil: {
            span: ({ view }) => view,
            speed: 20,
            pose: (t, { dir, view }) => ({
                leave: { x: -dir * t * view, opacity: 1 - ramp(0.08, 0.6, t) },
                enter: { x: dir * 34 * (1 - t), opacity: ramp(0.3, 0.76, t) }
            }),
            caption: { from: { translate: '0 7px' }, duration: 190, delay: 90, stagger: 26 }
        },
        /** Lifting the top print off a stack. */
        print: {
            span: ({ view }) => view,
            speed: 18,
            under: true,
            pose: (t, { dir, view }) => ({
                leave: { x: -dir * t * view * 1.12, y: -14 * ramp(0, 1, t), rotate: -dir * 3.2 * t },
                enter: { scale: 0.965 + 0.035 * ramp(0, 0.9, t), opacity: ramp(0, 0.16, t), veil: 0.34 * (1 - ramp(0.1, 0.95, t)) }
            }),
            caption: { from: { translate: '0 4px' }, duration: 200, delay: 70, stagger: 0 }
        },
        /** A sheet in the tray: blank paper, then shadows, then the full range. */
        develop: {
            span: ({ view }) => view * 0.85,
            speed: 11,
            pose: (t, { dir }) => ({
                leave: { x: -dir * 26 * t, opacity: 1 - ramp(0, 0.4, t) },
                enter: { opacity: ramp(0.16, 0.46, t), veil: 1 - ramp(0.24, 1, t) }
            }),
            caption: { from: {}, duration: 420, delay: 140, stagger: 60 }
        },
        /** One turn of the focus ring: this photo softens, the next one resolves. */
        focus: {
            span: ({ view }) => view * 0.85,
            speed: 15,
            pose: (t, { dir }) => ({
                leave: { x: -dir * 14 * t, scale: 1 + 0.02 * t, opacity: 1 - ramp(0.38, 0.72, t), veil: ramp(0, 0.4, t) },
                enter: { x: dir * 8 * (1 - t), scale: 1.022 - 0.022 * t, opacity: ramp(0.26, 0.56, t), veil: 1 - ramp(0.5, 0.98, t) }
            }),
            caption: { from: { filter: 'blur(5px)' }, duration: 300, delay: 90, stagger: 0 }
        },
        /** Winding the roll: neighbouring frames, one gap apart, under the finger. */
        film: {
            span: pitch,
            speed: 19,
            pose: (t, { dir, ...frames }) => ({
                leave: { x: -dir * t * pitch(frames), opacity: 1 - 0.3 * t },
                enter: { x: dir * (1 - t) * pitch(frames), opacity: 0.7 + 0.3 * t }
            }),
            caption: { from: { translate: '10px 0' }, duration: 200, delay: 60, stagger: 0 }
        }
    };

    const NAMES = Object.keys(STYLES);

    function fromSearch(search) {
        const asked = new URLSearchParams(search).get('swipe');
        return NAMES.includes(asked) ? asked : NAMES[0];
    }

    root.PhotoStyles = { STYLES, NAMES, ramp, fromSearch };
})(window);
