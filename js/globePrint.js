/**
 * The open photo as a small print, pinned where it was taken.
 *
 * It starts as the photo in the viewer, at the same size and place, and
 * shrinks onto the globe as the globe comes up. Turning the globe carries it.
 */
class GlobePrint {
    constructor() {
        this.photo = document.getElementById('globe-print');
        this.image = this.photo.querySelector('img');
        this.pin = document.getElementById('globe-pin');
        this.label = document.getElementById('globe-pin-place');
        this.box = null;
    }

    /** @param {{ src: string, box: { left: number, top: number, width: number, height: number } }} shown the photo as the viewer has it */
    lift({ src, box }) {
        this.box = box;
        if (this.image.getAttribute('src') !== src) this.image.src = src;
        this.photo.style.width = `${box.width}px`;
        this.photo.style.height = `${box.height}px`;
        this.photo.classList.add('is-lifted');
        this.pin.classList.add('is-lifted');
    }

    drop() {
        if (!this.box) return;
        this.box = null;
        this.photo.classList.remove('is-lifted');
        this.pin.classList.remove('is-lifted');
    }

    /**
     * @param {number} t 0 in the viewer, 1 pinned
     * @param {{ x: number, y: number, behind: boolean, label: string }} spot on screen, in px
     * @param {number} edge long side of the pinned print, in px
     */
    place(t, { x, y, behind, label }, edge) {
        const { left, top, width, height } = this.box;
        const pinned = Math.min(1, edge / Math.max(width, height));
        const scale = pinned ** t;
        const from = { x: left + width / 2, y: top + height / 2 };
        const to = { x, y: y - GlobePrint.STEM - (height * pinned) / 2 };
        const centre = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
        this.photo.style.transform = `translate3d(${centre.x - width / 2}px, ${centre.y - height / 2}px, 0) scale(${scale})`;
        this.photo.style.setProperty('--mat', `${-GlobePrint.MAT / pinned}px`);
        this.photo.style.setProperty('--matted', String(window.PhotoStyles.ramp(0.3, 0.9, t)));
        this.pin.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        this.pin.style.opacity = String(label ? window.PhotoStyles.ramp(0.7, 1, t) : 0);
        this.label.textContent = label;
        this.photo.classList.toggle('is-behind', behind);
        this.pin.classList.toggle('is-behind', behind);
    }
}

/** Gap between the print and its place, and the white border around it, in px. */
GlobePrint.STEM = 15;
GlobePrint.MAT = 4;

window.GlobePrint = GlobePrint;
