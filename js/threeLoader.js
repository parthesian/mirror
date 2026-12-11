/**
 * Three.js for the modal globe, and the earth texture it shares with the
 * explorer, each fetched once.
 */
class ThreeLoader {
    constructor() {
        this._threePromise = null;
        this._earthImagePromise = null;
        this._earthImage = null;
        this._earthPreviewPromise = null;
        this.textureUrl = '/earth_atmos_2048.webp';
        this.previewTextureUrl = '/earth_atmos_512.webp';
    }

    loadThree() {
        if (typeof window !== 'undefined' && window.THREE) {
            return Promise.resolve(window.THREE);
        }
        if (this._threePromise) {
            return this._threePromise;
        }
        this._threePromise = import('three').then((mod) => {
            window.THREE = mod;
            return mod;
        });
        return this._threePromise;
    }

    _loadImage(url, errorMessage) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.decoding = 'async';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error(errorMessage));
            image.src = url;
        });
    }

    prefetchEarthImage() {
        return this.loadEarthImage().catch(() => null);
    }

    loadEarthImage() {
        if (this._earthImagePromise) {
            return this._earthImagePromise;
        }
        this._earthImagePromise = this._loadImage(this.textureUrl, 'Earth texture failed to load')
            .then((image) => {
                this._earthImage = image;
                return image;
            })
            .catch((error) => {
                this._earthImagePromise = null;
                throw error;
            });
        return this._earthImagePromise;
    }

    loadEarthPreviewImage() {
        if (this._earthPreviewPromise) {
            return this._earthPreviewPromise;
        }
        this._earthPreviewPromise = this._loadImage(
            this.previewTextureUrl,
            'Earth preview texture failed to load',
        ).catch((error) => {
            this._earthPreviewPromise = null;
            throw error;
        });
        return this._earthPreviewPromise;
    }

    buildEarthTexture(THREE, image, renderer) {
        const texture = new THREE.Texture(image);
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.generateMipmaps = true;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        if (renderer?.capabilities) {
            texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        }
        texture.needsUpdate = true;
        return texture;
    }

    async createEarthTexture(THREE, renderer) {
        const image = await this.loadEarthImage();
        return this.buildEarthTexture(THREE, image, renderer);
    }

    /**
     * Returns the full texture immediately when cached, or paints the 512px
     * WebP first on a cold mobile load and upgrades in place when 2048px lands.
     */
    async loadProgressiveEarthTexture(THREE, renderer, onUpgrade) {
        if (this._earthImage) {
            return this.buildEarthTexture(THREE, this._earthImage, renderer);
        }
        const fullPromise = this.loadEarthImage();
        const previewPromise = this.loadEarthPreviewImage().catch(() => null);
        const first = await Promise.race([
            fullPromise.then((image) => ({ full: true, image })),
            previewPromise.then((image) => (image ? { full: false, image } : fullPromise.then((full) => ({ full: true, image: full })))),
        ]);
        if (first.full) {
            return this.buildEarthTexture(THREE, first.image, renderer);
        }
        if (typeof onUpgrade === 'function') {
            fullPromise
                .then((image) => onUpgrade(this.buildEarthTexture(THREE, image, renderer)))
                .catch(() => {});
        }
        return this.buildEarthTexture(THREE, first.image, renderer);
    }

    sphereSegments() {
        const width = typeof window === 'undefined' ? 1024 : window.innerWidth;
        return width <= 768 ? 48 : 64;
    }
}

window.ThreeLoader = ThreeLoader;
window.threeLoader = window.threeLoader || new ThreeLoader();
