/**
 * Image Service - Handles gallery metadata, chronology navigation, and uploads.
 */
class ImageService {
    constructor() {
        this.images = [];
        this.imagesById = new Map();
        this.orderedIds = [];
        this.isLoading = false;
        this.apiBaseUrl = this.getApiBaseUrl();
        this.limit = 24;
        /** Cloudflare thumb edge used for list-derived URLs. */
        this.thumbEdge = 640;
        this.hasMore = true;
        this.nextCursor = null;
        this.activeLoadPromise = null;
        this.activeLoadKind = null;
        this._loadSeq = 0;
        this._abortController = null;
        this._activeFilterKey = '';
        this.countryFilter = null;
        this.stateFilter = null;
        this.locationFilter = null;
        this.colorFilter = null;
        this.cameraFilter = null;
        this.takenFromFilter = null;
        this.takenToFilter = null;
        /** Chronological IDs from the API. Display order may differ in random view. */
        this.chronoIds = [];
        this.viewMode = (window.GalleryOrder && window.GalleryOrder.readStoredMode)
            ? window.GalleryOrder.readStoredMode()
            : 'chrono';
        /** @type {Map<string, Promise<Object>>} */
        this._detailInFlight = new Map();
    }

    /**
     * Get API base URL from config or fallback.
     * @returns {string} API base URL
     */
    getApiBaseUrl() {
        const configuredBaseUrl = (window.CONFIG?.API_BASE_URL || '').trim();
        return configuredBaseUrl.endsWith('/')
            ? configuredBaseUrl.slice(0, -1)
            : configuredBaseUrl;
    }

    /**
     * Build a fully qualified API URL.
     * @param {string} path - API path
     * @returns {string} Fully qualified URL
     */
    buildApiUrl(path) {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        return this.apiBaseUrl ? `${this.apiBaseUrl}${normalizedPath}` : normalizedPath;
    }

    /**
     * Public URL for a stored photo asset (thumbnail or full).
     * Thumbnails use Cloudflare Image Transformations via the /cdn-cgi/image/ URL.
     * @param {string} id - Photo id
     * @param {'thumb'|'full'} variant - Derivative
     * @returns {string} Absolute or site-relative URL
     */
    /**
     * Snap a CSS tile width to a CF transform edge. 5–6 columns on a
     * phone do not need 640px thumbs; decoding that many is what leaves
     * holes in the grid.
     */
    static thumbEdgeFor(columnWidth, devicePixelRatio = 1) {
        const dpr = Math.min(Math.max(Number(devicePixelRatio) || 1, 1), 2.5);
        const needed = Math.ceil(Math.max(1, Number(columnWidth) || 1) * dpr);
        if (needed <= 320) return 320;
        if (needed <= 480) return 480;
        return 640;
    }

    /** Pages preview domains answer 404 for /cdn-cgi/image/, so their grid shows the stored photo. */
    static isPagesPreview() {
        return window.location?.hostname?.endsWith('.pages.dev') === true;
    }

    isDerivedThumbUrl(url, id) {
        if (!url) {
            return true;
        }
        return url.includes('/cdn-cgi/image/')
            && url.includes(`/api/photos/${encodeURIComponent(id)}/image`);
    }

    setThumbEdge(edge) {
        const next = Number(edge) || 640;
        if (next === this.thumbEdge) {
            return false;
        }
        this.thumbEdge = next;
        for (const image of this.imagesById.values()) {
            if (!this.isDerivedThumbUrl(image.thumbnailUrl, image.id)) {
                continue;
            }
            image.thumbnailUrl = this.buildPhotoAssetUrl(image.id, 'thumb');
        }
        return true;
    }

    buildPhotoAssetUrl(id, variant = 'full', options = {}) {
        const safeId = encodeURIComponent(id);
        const basePath = `/api/photos/${safeId}/image`;
        if (variant === 'thumb' && !ImageService.isPagesPreview()) {
            const width = Number(options.width) || this.thumbEdge || 640;
            return this.buildApiUrl(`/cdn-cgi/image/width=${width},height=${width},fit=scale-down,quality=82,format=auto${basePath}`);
        }
        return this.buildApiUrl(basePath);
    }

    /**
     * Parse API responses, including legacy API Gateway wrappers.
     * @param {Response} response - Fetch response
     * @returns {Promise<Object>} Parsed response body
     */
    async parseJsonResponse(response) {
        const data = await response.json();

        if (data && data.body && typeof data.body === 'string') {
            try {
                return JSON.parse(data.body);
            } catch (parseError) {
                console.error('Failed to parse wrapped response body:', parseError);
                throw new Error('Invalid API response format');
            }
        }

        return data;
    }

    /**
     * Map API photo objects into the gallery model.
     * @param {Object} photo - Raw API photo object
     * @returns {Object} Normalized photo
     */
    mapPhoto(photo) {
        const width = photo.width || photo.image?.width || null;
        const height = photo.height || photo.image?.height || null;
        const id = photo.id || photo.photoId || `img-${Date.now()}-${Math.random()}`;
        const mockAssets = this.mockAssetUrls(id);

        return {
            id,
            description: photo.description || '',
            location: photo.location || 'Unknown location',
            timestamp: photo.takenAt || photo.timestamp || photo.createdAt || new Date().toISOString(),
            uploadedAt: photo.uploadedAt || photo.timestamp || new Date().toISOString(),
            sortOrder: Number.isFinite(Number(photo.sortOrder)) ? Math.trunc(Number(photo.sortOrder)) : 0,
            url: mockAssets.url || photo.image?.url || photo.imageUrl || photo.url || this.buildPhotoAssetUrl(id, 'full'),
            thumbnailUrl: mockAssets.thumbnailUrl || photo.thumbnail?.url || photo.thumbnailUrl || photo.image?.url || photo.imageUrl || photo.url || this.buildPhotoAssetUrl(id, 'thumb'),
            storageKey: photo.storageKey || photo.s3Key || photo.key || '',
            width,
            height,
            aspectRatio: width && height ? width / height : (4 / 3),
            aspectRatioKnown: Boolean(width && height),
            latitude: photo.latitude ?? null,
            longitude: photo.longitude ?? null,
            country: photo.country || '',
            state: photo.state || '',
            camera: photo.camera || '',
            film: photo.film || '',
            colors: window.PhotoColors
                ? window.PhotoColors.parseColors(photo.colors)
                : (Array.isArray(photo.colors) ? photo.colors : []),
            detailLoaded: true
        };
    }

    /**
     * Map a list-feed photo (id + dates only). Image URLs are derived from id.
     * @param {Object} photo - API list item
     * @returns {Object} Normalized partial image
     */
    mapPhotoSummary(photo) {
        const id = photo.id || photo.photoId || `img-${Date.now()}-${Math.random()}`;
        const timestamp = photo.takenAt || photo.timestamp || photo.createdAt || new Date().toISOString();
        const uploadedAt = photo.uploadedAt || timestamp;
        const width = Number(photo.width) || null;
        const height = Number(photo.height) || null;
        const mockAssets = this.mockAssetUrls(id);

        return {
            id,
            description: '',
            location: '',
            timestamp,
            uploadedAt,
            url: mockAssets.url || this.buildPhotoAssetUrl(id, 'full'),
            thumbnailUrl: mockAssets.thumbnailUrl || this.buildPhotoAssetUrl(id, 'thumb'),
            storageKey: '',
            width,
            height,
            aspectRatio: width && height ? width / height : (4 / 3),
            // Rows without stored dimensions fall back to 4:3 until the
            // thumbnail loads and reports its natural size.
            aspectRatioKnown: Boolean(width && height),
            latitude: null,
            longitude: null,
            country: '',
            state: '',
            camera: '',
            film: '',
            colors: [],
            detailLoaded: false
        };
    }

    mockAssetUrls(id) {
        const mock = typeof window !== 'undefined' ? window.MockPhotos : null;
        if (!mock?.enabled?.() || typeof mock.byId !== 'function') {
            return { url: '', thumbnailUrl: '' };
        }
        const photo = mock.byId(id);
        if (!photo) {
            return { url: '', thumbnailUrl: '' };
        }
        const dataUrl = mock.svgDataUrl(photo);
        return { url: dataUrl, thumbnailUrl: dataUrl };
    }

    /**
     * Reset the in-memory gallery collection.
     */
    resetCollection() {
        this.images = [];
        this.imagesById = new Map();
        this.orderedIds = [];
        this.chronoIds = [];
        this.hasMore = true;
        this.nextCursor = null;
        this._detailInFlight.clear();
    }

    /**
     * Rebuild this.images from chronological IDs or the current random map.
     * @param {Object} options - Rebuild options
     * @returns {Array<Object>} Visible images
     */
    rebuildDisplayOrder(options = {}) {
        const order = window.GalleryOrder || {
            buildDisplayOrder: ({ chronoIds, mode }) => (mode === 'random' ? chronoIds.slice() : chronoIds.slice())
        };

        this.orderedIds = order.buildDisplayOrder({
            chronoIds: this.chronoIds,
            currentOrder: this.orderedIds,
            mode: this.viewMode,
            reshuffle: Boolean(options.reshuffle)
        });
        this.images = this.orderedIds
            .map((id) => this.imagesById.get(id))
            .filter(Boolean);
        return this.images;
    }

    /**
     * Switch chronological / random display without refetching.
     * @param {'chrono'|'random'} mode - Requested view
     * @returns {boolean} Whether the mode changed
     */
    setViewMode(mode) {
        const next = mode === 'random' ? 'random' : 'chrono';
        const changed = next !== this.viewMode;
        this.viewMode = next;
        this.rebuildDisplayOrder({ reshuffle: next === 'random' });
        return changed;
    }

    /**
     * Merge photos into the loaded chronology.
     * @param {Array<Object>} photos - Photos to merge
     * @param {Object} options - Merge options
     * @returns {Array<Object>} Newly added unique photos
     */
    mergePhotos(photos, options = {}) {
        const replace = Boolean(options.replace);
        const nextById = replace ? new Map() : new Map(this.imagesById);
        const nextChronoIds = replace ? [] : [...this.chronoIds];
        const addedPhotos = [];

        photos.forEach((photo) => {
            if (!photo || !photo.id) {
                return;
            }

            if (nextById.has(photo.id)) {
                nextById.set(photo.id, {
                    ...nextById.get(photo.id),
                    ...photo
                });
                return;
            }

            nextById.set(photo.id, photo);
            nextChronoIds.push(photo.id);
            addedPhotos.push(photo);
        });

        this.imagesById = nextById;
        this.chronoIds = nextChronoIds;
        this.rebuildDisplayOrder({
            reshuffle: replace && this.viewMode === 'random'
        });

        return addedPhotos;
    }

    filterKey() {
        return [
            this.countryFilter || '',
            this.stateFilter || '',
            this.locationFilter || '',
            this.colorFilter || '',
            this.cameraFilter || '',
            this.takenFromFilter || '',
            this.takenToFilter || ''
        ].join('\u0001');
    }

    _abortActiveLoad() {
        if (this._abortController) {
            this._abortController.abort();
            this._abortController = null;
        }
    }

    _loadSignal() {
        if (!this._abortController) {
            this._abortController = new AbortController();
        }
        return this._abortController.signal;
    }

    /**
     * Request a page of photos from the API.
     * @param {string|null} cursor - Cursor for pagination
     * @returns {Promise<Object>} Page result
     */
    async requestPhotos(cursor = null) {
        if (!this.apiBaseUrl && window.location.protocol === 'file:') {
            if (window.MockPhotos?.enabled?.()) {
                return window.MockPhotos.page(this.mockQuery(), null, this.limit);
            }
            console.warn('API base URL not configured, using empty gallery');
            return {
                photos: [],
                nextCursor: null,
                hasMore: false
            };
        }

        const url = new URL(this.buildApiUrl('/api/photos'), window.location.origin);
        url.searchParams.set('limit', this.limit.toString());
        if (cursor) {
            url.searchParams.set('cursor', cursor);
        }
        if (this.countryFilter) {
            url.searchParams.set('country', this.countryFilter);
        }
        if (this.stateFilter) {
            url.searchParams.set('state', this.stateFilter);
        }
        if (this.locationFilter) {
            url.searchParams.set('location', this.locationFilter);
        }
        if (this.colorFilter) {
            url.searchParams.set('color', this.colorFilter);
        }
        if (this.cameraFilter) {
            url.searchParams.set('camera', this.cameraFilter);
        }
        if (this.takenFromFilter) {
            url.searchParams.set('takenFrom', this.takenFromFilter);
        }
        if (this.takenToFilter) {
            url.searchParams.set('takenTo', this.takenToFilter);
        }

        let response;
        try {
            response = await fetch(url.toString(), {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json'
                },
                mode: 'cors',
                signal: this._loadSignal()
            });
        } catch (error) {
            if (error.name === 'AbortError') {
                throw error;
            }
            if (window.MockPhotos?.enabled?.()) {
                return window.MockPhotos.page(this.mockQuery(), this.mockCursor(cursor), this.limit);
            }
            throw error;
        }

        if (!response.ok) {
            if (window.MockPhotos?.enabled?.()) {
                return window.MockPhotos.page(this.mockQuery(), this.mockCursor(cursor), this.limit);
            }
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const parsedData = await this.parseJsonResponse(response);
        const rawPhotos = Array.isArray(parsedData.photos) ? parsedData.photos : [];
        const photos = rawPhotos.map((photo) => this.mapPhotoSummary(photo));
        const nextCursor = parsedData.nextCursor || null;
        const hasMore = parsedData.hasMore !== undefined ? parsedData.hasMore : Boolean(nextCursor);

        return {
            photos,
            nextCursor,
            hasMore
        };
    }

    mockQuery() {
        return {
            country: this.countryFilter || '',
            state: this.stateFilter || '',
            location: this.locationFilter || '',
            color: this.colorFilter || '',
            camera: this.cameraFilter || '',
            takenFrom: this.takenFromFilter || '',
            takenTo: this.takenToFilter || ''
        };
    }

    mockCursor(cursor) {
        if (!cursor) {
            return null;
        }
        if (typeof cursor === 'object') {
            return cursor;
        }
        try {
            return JSON.parse(atob(cursor));
        } catch {
            return null;
        }
    }

    /**
     * Fetch the authenticated admin session if one exists.
     * @returns {Promise<Object>} Session payload
     */
    async getAdminSession() {
        const response = await fetch(this.buildApiUrl('/api/admin/session'), {
            method: 'GET',
            credentials: 'same-origin'
        });

        const payload = await this.parseJsonResponse(response);

        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to verify admin session.');
            error.status = response.status;
            throw error;
        }

        return payload;
    }

    /**
     * Load a page of full photo records for the metadata editor.
     * @param {string|null} cursor - Pagination cursor
     * @param {number} limit - Page size
     * @returns {Promise<Object>} Admin photo page
     */
    async getAdminPhotos(cursor = null, limit = 24) {
        const url = new URL(this.buildApiUrl('/api/admin/photos'), window.location.origin);
        url.searchParams.set('limit', String(limit));
        if (cursor) {
            url.searchParams.set('cursor', cursor);
        }

        const response = await fetch(url.toString(), {
            method: 'GET',
            credentials: 'same-origin'
        });
        const payload = await this.parseJsonResponse(response);

        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to load photo metadata.');
            error.status = response.status;
            throw error;
        }

        return {
            photos: (payload.photos || []).map((photo) => this.mapPhoto(photo)),
            hasMore: Boolean(payload.hasMore),
            nextCursor: payload.nextCursor || null
        };
    }

    /**
     * How many photos still need computed color metadata.
     * @returns {Promise<Object>} Backfill status
     */
    async getColorBackfillStatus(options = {}) {
        const url = new URL(this.buildApiUrl('/api/admin/backfill-colors'), window.location.origin);
        if (options.ids) {
            url.searchParams.set('ids', '1');
        }
        if (options.limit) {
            url.searchParams.set('limit', String(options.limit));
        }
        const response = await fetch(url.toString(), {
            method: 'GET',
            credentials: 'same-origin'
        });
        const payload = await this.parseJsonResponse(response);
        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to check color backfill status.');
            error.status = response.status;
            throw error;
        }
        return payload;
    }

    /**
     * Compute colors for a batch of existing photos on Cloudflare.
     * @param {Object} options - Batch options
     * @returns {Promise<Object>} Backfill result
     */
    async backfillPhotoColors(options = {}) {
        const url = new URL(this.buildApiUrl('/api/admin/backfill-colors'), window.location.origin);
        if (options.limit) {
            url.searchParams.set('limit', String(options.limit));
        }
        if (options.force) {
            url.searchParams.set('force', '1');
        }

        const response = await fetch(url.toString(), {
            method: 'POST',
            credentials: 'same-origin'
        });
        const payload = await this.parseJsonResponse(response);
        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to backfill photo colors.');
            error.status = response.status;
            throw error;
        }
        return payload;
    }

    /**
     * Save editable metadata for one photo.
     * @param {string} id - Photo id
     * @param {Object} metadata - Editable metadata values
     * @returns {Promise<Object>} Updated photo response
     */
    async updatePhotoMetadata(id, metadata) {
        const response = await fetch(this.buildApiUrl(`/api/admin/photos/${encodeURIComponent(id)}`), {
            method: 'PATCH',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(metadata)
        });
        const payload = await this.parseJsonResponse(response);

        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to save photo metadata.');
            error.status = response.status;
            throw error;
        }

        return {
            ...payload,
            photo: this.mapPhoto(payload.photo)
        };
    }

    /**
     * Persist batched photo sort-order (and optional date) updates in one request.
     * @param {Array<{id: string, sortOrder: number, takenAt?: string}>} items - Updates to save
     * @returns {Promise<Object>} Batch save response
     */
    async reorderPhotos(items) {
        const response = await fetch(this.buildApiUrl('/api/admin/photos/order'), {
            method: 'PATCH',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ items })
        });
        const payload = await this.parseJsonResponse(response);

        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to save photo order.');
            error.status = response.status;
            throw error;
        }

        return payload;
    }

    /**
     * Delete a photo file and its metadata.
     * @param {string} id - Photo id
     * @returns {Promise<Object>} Delete response
     */
    async deletePhoto(id) {
        const response = await fetch(this.buildApiUrl(`/api/admin/photos/${encodeURIComponent(id)}`), {
            method: 'DELETE',
            credentials: 'same-origin'
        });
        const payload = await this.parseJsonResponse(response);

        if (!response.ok) {
            const error = new Error(payload.error || 'Unable to delete photo.');
            error.status = response.status;
            throw error;
        }

        return payload;
    }

    /**
     * Complete Cloudflare Access auth for the admin API in a top-level navigation.
     * @param {string} returnTo - Path to return to after auth succeeds
     */
    beginAdminSessionAuth(returnTo = '/admin/') {
        const targetUrl = new URL(this.buildApiUrl('/api/admin/session'), window.location.origin);
        targetUrl.searchParams.set('redirectTo', returnTo);
        window.location.assign(targetUrl.toString());
    }

    /**
     * Load the first page of image metadata.
     * @returns {Promise<Array>} Loaded image metadata
     */
    async fetchImages() {
        const key = this.filterKey();
        if (this.activeLoadPromise && this.activeLoadKind === 'fetch' && this._activeFilterKey === key) {
            return this.activeLoadPromise;
        }

        this._abortActiveLoad();
        const seq = ++this._loadSeq;
        this._activeFilterKey = key;
        this.activeLoadKind = 'fetch';
        const promise = this.fetchImagesInternal(seq);
        this.activeLoadPromise = promise;
        try {
            return await promise;
        } finally {
            if (this._loadSeq === seq) {
                this.activeLoadPromise = null;
                this.activeLoadKind = null;
            }
        }
    }

    async fetchImagesInternal(seq = this._loadSeq) {
        this.isLoading = true;

        try {
            this.resetCollection();

            const result = await this.requestPhotos();
            if (this._loadSeq !== seq) {
                return this.images;
            }
            this.mergePhotos(result.photos, { replace: true });
            this.nextCursor = result.nextCursor || null;
            this.hasMore = Boolean(result.hasMore && this.nextCursor);

            return this.images;
        } catch (error) {
            if (error.name === 'AbortError' || this._loadSeq !== seq) {
                return this.images;
            }
            console.error('Failed to fetch images:', error);

            if (error.name === 'TypeError' && error.message.includes('fetch')) {
                console.warn('Network error detected, using empty gallery');
                this.resetCollection();
                this.hasMore = false;
                return this.images;
            }

            throw new Error(`Failed to fetch images: ${error.message}`);
        } finally {
            if (this._loadSeq === seq) {
                this.isLoading = false;
            }
        }
    }

    /**
     * Load the next page of image metadata.
     * @returns {Promise<Array>} Newly loaded images
     */
    async loadMorePhotos() {
        if (!this.hasMore) {
            return [];
        }

        if (this.activeLoadPromise) {
            if (this.activeLoadKind === 'loadMore' && this._activeFilterKey === this.filterKey()) {
                return this.activeLoadPromise;
            }

            if (this.activeLoadKind === 'fetch') {
                await this.activeLoadPromise;
                return this.loadMorePhotos();
            }

            this._abortActiveLoad();
            try {
                await this.activeLoadPromise;
            } catch {
                // Superseded page load; start the current request below.
            }
        }

        const seq = ++this._loadSeq;
        this._activeFilterKey = this.filterKey();
        this.activeLoadKind = 'loadMore';
        const promise = this.loadMorePhotosInternal(seq);
        this.activeLoadPromise = promise;
        try {
            return await promise;
        } finally {
            if (this._loadSeq === seq) {
                this.activeLoadPromise = null;
                this.activeLoadKind = null;
            }
        }
    }

    async loadMorePhotosInternal(seq = this._loadSeq) {
        const cursor = this.nextCursor;
        if (!cursor) {
            this.hasMore = false;
            return [];
        }

        this.isLoading = true;

        try {
            const result = await this.requestPhotos(cursor);
            if (this._loadSeq !== seq) {
                return [];
            }
            const addedPhotos = this.mergePhotos(result.photos);
            const nextCursor = result.nextCursor || null;
            const stalled = addedPhotos.length === 0 && (!nextCursor || nextCursor === cursor);
            this.nextCursor = stalled ? null : nextCursor;
            this.hasMore = stalled ? false : Boolean(result.hasMore && nextCursor);

            if (addedPhotos.length > 0 && typeof document !== 'undefined' && typeof CustomEvent !== 'undefined') {
                document.dispatchEvent(new CustomEvent('photosAppended', {
                    detail: { count: addedPhotos.length }
                }));
            }

            return addedPhotos;
        } catch (error) {
            if (error.name === 'AbortError' || this._loadSeq !== seq) {
                return [];
            }
            console.error('Failed to load more photos:', error);
            throw new Error(`Failed to load more photos: ${error.message}`);
        } finally {
            if (this._loadSeq === seq) {
                this.isLoading = false;
            }
        }
    }

    /**
     * Ensure the collection contains the requested index.
     * @param {number} targetIndex - Desired collection index
     * @returns {Promise<boolean>} Whether the index is now available
     */
    async ensureIndexLoaded(targetIndex) {
        if (targetIndex < this.images.length) {
            return true;
        }

        while (this.hasMore && targetIndex >= this.images.length) {
            const added = await this.loadMorePhotos();
            if (!added.length) {
                break;
            }
        }

        return targetIndex < this.images.length;
    }

    /**
     * Load the entire remaining chronology when boundary wrapping requires it.
     * @returns {Promise<Array>} Full loaded collection
     */
    async loadRemainingPhotos() {
        while (this.hasMore) {
            const added = await this.loadMorePhotos();
            if (!added.length) {
                break;
            }
        }

        return this.images;
    }

    /**
     * Get a specific image by ID.
     * @param {string} id - Image ID
     * @returns {Object|null} Image object or null if not found
     */
    getImageById(id) {
        return this.imagesById.get(id) || null;
    }

    /**
     * Load full metadata for one photo and merge into the in-memory gallery.
     * @param {string} id - Photo id
     * @returns {Promise<Object|null>} Merged image or null
     */
    async _fetchAndMergePhotoDetail(id) {
        const response = await fetch(this.buildApiUrl(`/api/photos/${encodeURIComponent(id)}/metadata`), {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            mode: 'cors'
        });

        if (!response.ok) {
            const err = new Error(`Failed to load photo metadata (${response.status})`);
            err.status = response.status;
            throw err;
        }

        const data = await this.parseJsonResponse(response);

        if (!this.orderedIds.includes(id)) {
            return null;
        }

        const photo = this.mapPhoto(data);
        const existing = this.imagesById.get(id);
        // Legacy rows have no stored size; keep the ratio the thumbnail
        // already taught us instead of snapping the viewer back to 4:3.
        if (!photo.aspectRatioKnown && existing?.aspectRatioKnown) {
            photo.aspectRatio = existing.aspectRatio;
            photo.aspectRatioKnown = true;
        }
        if (existing?.thumbnailUrl && this.isDerivedThumbUrl(photo.thumbnailUrl, id)) {
            photo.thumbnailUrl = existing.thumbnailUrl;
        }
        this.mergePhotos([photo], { replace: false });
        return this.imagesById.get(id) || null;
    }

    /**
     * Ensure full metadata is present for a photo (for modal and rich UI).
     * @param {string} id - Photo id
     * @returns {Promise<Object|null>} Gallery image with detailLoaded
     */
    async ensurePhotoDetail(id) {
        const existing = this.imagesById.get(id);
        if (existing?.detailLoaded) {
            return existing;
        }

        let pending = this._detailInFlight.get(id);
        if (!pending) {
            pending = this._fetchAndMergePhotoDetail(id).finally(() => {
                this._detailInFlight.delete(id);
            });
            this._detailInFlight.set(id, pending);
        }

        return pending;
    }

    /**
     * Get the index of an image in the chronological collection.
     * @param {string} id - Image ID
     * @returns {number} Index or -1 if not found
     */
    getImageIndex(id) {
        return this.orderedIds.indexOf(id);
    }

    /**
     * Peek at an adjacent loaded image without fetching more metadata.
     * @param {string} currentId - Current image ID
     * @param {'previous'|'next'} direction - Navigation direction
     * @returns {Object|null} Adjacent loaded image
     */
    peekAdjacentImage(currentId, direction) {
        const currentIndex = this.getImageIndex(currentId);
        if (currentIndex === -1 || this.images.length <= 1) {
            return null;
        }

        if (direction === 'previous') {
            if (currentIndex > 0) {
                return this.images[currentIndex - 1];
            }

            return this.hasMore ? null : this.images[this.images.length - 1];
        }

        if (currentIndex < this.images.length - 1) {
            return this.images[currentIndex + 1];
        }

        return this.hasMore ? null : this.images[0];
    }

    /**
     * Resolve navigation asynchronously, fetching more metadata when needed.
     * `previous` wraps from the newest image to the true oldest image, which
     * requires loading the rest of the chronology if it is not known yet.
     * @param {string} currentId - Current image ID
     * @param {'previous'|'next'} direction - Navigation direction
     * @returns {Promise<Object|null>} Resolved image
     */
    async getAdjacentImage(currentId, direction) {
        const currentIndex = this.getImageIndex(currentId);
        if (currentIndex === -1 || this.images.length === 0) {
            return null;
        }

        if (direction === 'previous') {
            if (currentIndex > 0) {
                return this.images[currentIndex - 1];
            }

            if (this.hasMore) {
                await this.loadRemainingPhotos();
            }

            return this.images.length > 1 ? this.images[this.images.length - 1] : null;
        }

        if (currentIndex < this.images.length - 1) {
            return this.images[currentIndex + 1];
        }

        if (this.hasMore) {
            const ensured = await this.ensureIndexLoaded(currentIndex + 1);
            if (ensured) {
                return this.images[currentIndex + 1] || null;
            }
        }

        return this.images.length > 1 ? this.images[0] : null;
    }

    /**
     * Upload a new photo to the API.
     * @param {File} file - Image file to upload
     * @param {string} location - Required location information
     * @param {string} description - Optional description
     * @param {Object} timestamp - Optional timestamp object with day, month, year
     * @param {Object} coords - Optional latitude, longitude, country, state
     * @param {{camera?: string, film?: string}} gear - Optional camera and film stock
     * @returns {Promise<Object>} Upload response
     */
    async uploadPhoto(file, location, description = '', timestamp = null, coords = null, gear = {}) {
        try {
            if (!this.apiBaseUrl && window.location.protocol === 'file:') {
                throw new Error('API base URL not configured. Cannot upload photos.');
            }

            const preparedAssets = await this.prepareUploadAssets(file);
            const formData = new FormData();
            formData.append('photo', preparedAssets.photoFile, preparedAssets.photoFile.name);
            formData.append('location', location);
            formData.append('description', description);

            if (preparedAssets.width) {
                formData.append('width', preparedAssets.width.toString());
            }

            if (preparedAssets.height) {
                formData.append('height', preparedAssets.height.toString());
            }

            if (Array.isArray(preparedAssets.colors) && preparedAssets.colors.length) {
                formData.append('colors', JSON.stringify(preparedAssets.colors));
            }

            const normalizedTimestamp = this.normalizeTimestamp(timestamp);
            if (normalizedTimestamp) {
                formData.append('takenAt', normalizedTimestamp);
            }

            if (coords) {
                if (coords.latitude != null && Number.isFinite(Number(coords.latitude))) {
                    formData.append('latitude', coords.latitude.toString());
                }
                if (coords.longitude != null && Number.isFinite(Number(coords.longitude))) {
                    formData.append('longitude', coords.longitude.toString());
                }
                if (coords.country) {
                    formData.append('country', coords.country);
                }
                if (coords.state) {
                    formData.append('state', coords.state);
                }
            }

            for (const field of ['camera', 'film']) {
                if (gear[field]) {
                    formData.append(field, gear[field]);
                }
            }

            const response = await fetch(this.buildApiUrl('/api/admin/photos'), {
                method: 'POST',
                mode: 'cors',
                credentials: 'same-origin',
                body: formData
            });

            if (!response.ok) {
                console.error('Upload failed with status:', response.status, response.statusText);
                if (response.status === 401 || response.status === 403) {
                    throw new Error('Upload access is restricted. Sign in through Cloudflare Access and try again.');
                }
                if (response.status === 413) {
                    throw new Error('Image file is too large. Please try a smaller image or reduce the quality.');
                }
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const result = await this.parseJsonResponse(response);
            return result;
        } catch (error) {
            console.error('Failed to upload photo:', error);

            if (error.message.includes('413') || error.message.includes('too large')) {
                throw new Error('Image file is too large. Please try a smaller image.');
            }
            if (error.name === 'TypeError' && error.message.includes('fetch')) {
                throw new Error('Network error. Please check your connection and try again.');
            }

            throw new Error(`Failed to upload photo: ${error.message}`);
        }
    }

    /**
     * Normalize a calendar date string or legacy { year, month, day } object to YYYY-MM-DD.
     * @param {string|Object|null} timestamp - Calendar date string or legacy date parts
     * @returns {string|null} Plain YYYY-MM-DD calendar date
     */
    normalizeTimestamp(timestamp) {
        if (!timestamp) {
            return null;
        }

        if (typeof timestamp === 'string') {
            if (window.PhotoDates?.normalizeCalendarDate) {
                return window.PhotoDates.normalizeCalendarDate(timestamp);
            }
            const trimmed = timestamp.trim();
            return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
        }

        if (!timestamp.year || !timestamp.month || !timestamp.day) {
            return null;
        }

        if (window.PhotoDates?.formatCalendarDate) {
            return window.PhotoDates.formatCalendarDate(timestamp.year, timestamp.month, timestamp.day);
        }

        const year = String(timestamp.year).padStart(4, '0');
        const month = String(timestamp.month).padStart(2, '0');
        const day = String(timestamp.day).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    /**
     * Prepare a full-size upload (compressed if large).
     * Thumbnails are generated on-the-fly via Cloudflare Image Transformations.
     * @param {File} file - Original user-selected file
     * @returns {Promise<Object>} Prepared upload assets
     */
    async prepareUploadAssets(file) {
        const photoFile = await this.compressImage(file);

        if (!photoFile.type.startsWith('image/')) {
            return { photoFile, width: null, height: null };
        }

        const imageElement = await this.loadImageElement(photoFile);
        const width = imageElement.naturalWidth || imageElement.width || null;
        const height = imageElement.naturalHeight || imageElement.height || null;
        let colors = [];
        try {
            colors = window.PhotoColors?.extractFromImage(imageElement) || [];
        } catch (error) {
            console.warn('Failed to extract photo colors during upload:', error);
        }

        return { photoFile, width, height, colors };
    }

    /**
     * Compress image to reduce file size.
     * @param {File} file - Image file to compress
     * @param {number} maxWidth - Maximum width
     * @param {number} maxHeight - Maximum height
     * @param {number} quality - Compression quality
     * @returns {Promise<File>} Compressed image file
     */
    compressImage(file, maxWidth = 2560, maxHeight = 1440, quality = 0.92) {
        if (!file.type.startsWith('image/')) {
            return Promise.resolve(file);
        }

        if (file.size < 2 * 1024 * 1024) {
            return Promise.resolve(file);
        }

        return this.createDerivedImageFile(file, {
            maxWidth,
            maxHeight,
            quality
        });
    }

    /**
     * Create a resized derivative for uploads.
     * @param {File} file - Source image
     * @param {Object} options - Resize options
     * @returns {Promise<File>} Derived image file
     */
    async createDerivedImageFile(file, options = {}) {
        const {
            maxWidth = 2560,
            maxHeight = 1440,
            quality = 0.92,
            suffix = ''
        } = options;
        const imageElement = await this.loadImageElement(file);
        const sourceWidth = imageElement.naturalWidth || imageElement.width;
        const sourceHeight = imageElement.naturalHeight || imageElement.height;
        const ratio = Math.min(maxWidth / sourceWidth, maxHeight / sourceHeight, 1);
        const width = Math.max(1, Math.round(sourceWidth * ratio));
        const height = Math.max(1, Math.round(sourceHeight * ratio));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');

        if (!context) {
            throw new Error('Canvas is not available for image processing.');
        }

        context.drawImage(imageElement, 0, 0, width, height);

        const extensionIndex = file.name.lastIndexOf('.');
        const baseName = extensionIndex === -1 ? file.name : file.name.slice(0, extensionIndex);
        const extension = extensionIndex === -1 ? '' : file.name.slice(extensionIndex);

        const blob = await new Promise((resolve, reject) => {
            canvas.toBlob((nextBlob) => {
                if (nextBlob) {
                    resolve(nextBlob);
                    return;
                }

                reject(new Error('Failed to generate resized image.'));
            }, file.type || 'image/jpeg', quality);
        });

        return new File([blob], `${baseName}${suffix}${extension}`, {
            type: file.type || 'image/jpeg',
            lastModified: Date.now()
        });
    }

    /**
     * Load a file into an HTML image element.
     * @param {File} file - File to load
     * @returns {Promise<HTMLImageElement>} Loaded image element
     */
    loadImageElement(file) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            const objectUrl = URL.createObjectURL(file);

            image.onload = () => {
                URL.revokeObjectURL(objectUrl);
                resolve(image);
            };

            image.onerror = () => {
                URL.revokeObjectURL(objectUrl);
                reject(new Error('Failed to load image for processing.'));
            };

            image.src = objectUrl;
        });
    }

    /**
     * Convert file to base64 data URL.
     * @param {File} file - File to convert
     * @returns {Promise<string>} Base64 data URL
     */
    fileToBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    /**
     * Format a calendar date for display without shifting across viewer timezones.
     * @param {string} timestamp - YYYY-MM-DD or legacy ISO string
     * @returns {string} Formatted date string
     */
    formatTimestamp(timestamp) {
        if (window.PhotoDates?.formatCalendarDateDisplay) {
            return window.PhotoDates.formatCalendarDateDisplay(timestamp);
        }
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(timestamp || '').trim());
        const date = match
            ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
            : new Date(timestamp);
        if (Number.isNaN(date.getTime())) {
            return '';
        }
        return date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            timeZone: 'UTC'
        });
    }

    /**
     * Filter gallery by country. Re-fetches from page 1.
     * @param {string} country - Country name to filter by
     * @returns {Promise<Array>} Filtered photos
     */
    async setCountryFilter(country, takenFrom = null, takenTo = null) {
        this.countryFilter = country || null;
        this.stateFilter = null;
        this.locationFilter = null;
        this.takenFromFilter = takenFrom || null;
        this.takenToFilter = takenTo || null;
        return this.fetchImages();
    }

    /**
     * Filter gallery by exact state string. Re-fetches from page 1.
     * @param {string} state - State / region label to filter by
     * @returns {Promise<Array>} Filtered photos
     */
    async setStateFilter(state, takenFrom = null, takenTo = null) {
        this.stateFilter = state || null;
        this.countryFilter = null;
        this.locationFilter = null;
        this.takenFromFilter = takenFrom || null;
        this.takenToFilter = takenTo || null;
        return this.fetchImages();
    }

    /**
     * Filter gallery by exact location string. Re-fetches from page 1.
     * @param {string} location - Location label to filter by
     * @returns {Promise<Array>} Filtered photos
     */
    async setLocationFilter(location, takenFrom = null, takenTo = null) {
        this.locationFilter = location || null;
        this.countryFilter = null;
        this.stateFilter = null;
        this.takenFromFilter = takenFrom || null;
        this.takenToFilter = takenTo || null;
        return this.fetchImages();
    }

    /**
     * Filter gallery by a named palette color. Composes with place filters.
     * @param {string} color - Palette id such as blue or brown
     * @returns {Promise<Array>} Filtered photos
     */
    async setColorFilter(color, takenFrom = null, takenTo = null) {
        this.colorFilter = color || null;
        this.takenFromFilter = takenFrom || null;
        this.takenToFilter = takenTo || null;
        return this.fetchImages();
    }

    /**
     * Clear any active country filter and reload unfiltered.
     * @returns {Promise<Array>} All photos
     */
    async clearFilter() {
        this.countryFilter = null;
        this.stateFilter = null;
        this.locationFilter = null;
        this.colorFilter = null;
        this.cameraFilter = null;
        this.takenFromFilter = null;
        this.takenToFilter = null;
        return this.fetchImages();
    }

    /**
     * Check if service is currently loading.
     * @returns {boolean} Loading state
     */
    getLoadingState() {
        return this.isLoading;
    }
}

window.ImageService = ImageService;
