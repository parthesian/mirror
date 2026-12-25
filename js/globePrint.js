/**
 * A photo on its way to the place it was taken.
 *
 * It starts as the photo on the page, at the same size and spot, and shrinks
 * to a small print pinned on the globe. Turning the globe carries it.
 */
class GlobePrint {
    /**
     * @param {HTMLElement} layer
     * @param {{ src: string, box: { left: number, top: number, width: number, height: number }, label: string }} photo
     */
    constructor(layer, { src, box, label }) {
        this.box = box;
        this.node = document.createElement('button');
        this.node.type = 'button';
        this.node.className = 'globe-print';
        this.node.setAttribute('aria-label', label);
        this.node.style.width = `${box.width}px`;
        this.node.style.height = `${box.height}px`;
        const image = document.createElement('img');
        image.alt = '';
        image.draggable = false;
        image.src = src;
        this.node.append(image);
        layer.append(this.node);
    }

    /**
     * @param {number} t 0 on the page, 1 pinned
     * @param {{ x: number, y: number, behind: boolean }} spot the place on screen, in px
     * @param {{ edge: number, stem: number, tilt?: number, fade?: number }} look long side and height above the place in px, lean in degrees, opacity once pinned
     */
    place(t, { x, y, behind }, { edge, stem, tilt = 0, fade = 1 }) {
        const { ramp } = window.PhotoStyles;
        const { left, top, width, height } = this.box;
        const pinned = Math.min(1, edge / Math.max(width, height));
        const from = { x: left + width / 2, y: top + height / 2 };
        const to = { x, y: y - stem - (height * pinned) / 2 };
        const centre = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        this.node.style.transform = `translate3d(${centre.x - width / 2}px, ${centre.y - height / 2}px, 0) rotate(${tilt * t}deg) scale(${pinned ** t})`;
        this.node.style.setProperty('--mat', `${-GlobePrint.MAT / pinned}px`);
        this.node.style.setProperty('--matted', String(ramp(0.3, 0.9, t)));
        this.node.style.setProperty('--seen', String(behind ? 1 - ramp(0.2, 0.7, t) : 1 - (1 - fade) * ramp(0.5, 0.95, t)));
        this.node.classList.toggle('is-behind', behind);
    }

    remove() {
        this.node.remove();
    }
}

/** White border around a pinned print, in px. */
GlobePrint.MAT = 4;

window.GlobePrint = GlobePrint;
