/** The earth texture shared by the globe, fetched once on demand. */
class EarthImage {
    constructor() {
        this.url = '/earth_atmos_2048.webp';
        this._promise = null;
    }

    load() {
        this._promise = this._promise || new Promise((resolve, reject) => {
            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('Earth texture failed to load'));
            image.src = this.url;
        }).catch((error) => {
            this._promise = null;
            throw error;
        });
        return this._promise;
    }

    prefetch() {
        return this.load().catch(() => null);
    }
}

window.earthImage = new EarthImage();
