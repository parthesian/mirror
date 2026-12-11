/**
 * Admin upload page controller.
 * Requires Cloudflare Access on the admin route and API.
 */
class AdminUploadPage {
    constructor() {
        this.imageService = new ImageService();
        this.uploadForm = document.getElementById('upload-form');
        this.photoFileInput = document.getElementById('photo-file');
        this.photoLocationInput = document.getElementById('photo-location');
        this.photoDescriptionInput = document.getElementById('photo-description');
        this.photoTimestampInput = document.getElementById('photo-timestamp');
        this.photoLatitudeInput = document.getElementById('photo-latitude');
        this.photoLongitudeInput = document.getElementById('photo-longitude');
        this.photoCountryInput = document.getElementById('photo-country');
        this.photoStateInput = document.getElementById('photo-state');
        this.photoCameraInput = document.getElementById('photo-camera');
        this.photoFilmInput = document.getElementById('photo-film');
        this.previewImage = document.getElementById('preview-image');
        this.fileStatusIcon = document.getElementById('file-status-icon');
        this.submitUploadBtn = document.getElementById('submit-upload');
        this.uploadProgress = document.getElementById('upload-progress');
        this.uploadError = document.getElementById('upload-error');
        this.uploadSuccess = document.getElementById('upload-success');
        this.sessionStatus = document.getElementById('admin-session-status');
        this.tabButtons = Array.from(document.querySelectorAll('[data-admin-tab]'));
        this.sections = Array.from(document.querySelectorAll('[data-admin-section]'));
        this.metadataTableBody = document.getElementById('metadata-table-body');
        this.metadataTableWrap = document.querySelector('.admin-table-wrap');
        this.metadataSearch = document.getElementById('metadata-search');
        this.metadataCount = document.getElementById('metadata-count');
        this.metadataSaveStatus = document.getElementById('metadata-save-status');
        this.metadataEmpty = document.getElementById('metadata-empty');
        this.loadMoreMetadataBtn = document.getElementById('load-more-metadata');
        this.sortByDateBtn = document.getElementById('sort-by-date-button');
        this.saveOrderBtn = document.getElementById('save-order-button');
        this.resetOrderBtn = document.getElementById('reset-order-button');
        this.orderPendingStatus = document.getElementById('order-pending-status');
        this.orderHint = document.getElementById('order-hint');
        this.colorBackfillStatus = document.getElementById('color-backfill-status');
        this.colorBackfillButton = document.getElementById('color-backfill-button');
        this.isBackfillingColors = false;
        this.confirmDialog = document.getElementById('admin-confirm-dialog');
        this.confirmTitle = document.getElementById('admin-confirm-title');
        this.confirmMessage = document.getElementById('admin-confirm-message');
        this.confirmCancelBtn = document.getElementById('admin-confirm-cancel');
        this.confirmAcceptBtn = document.getElementById('admin-confirm-accept');
        this.adminPhotos = [];
        this.pendingOrderUpdates = [];
        this.isSavingOrder = false;
        this.metadataCursor = null;
        this.metadataHasMore = false;
        this.isLoadingMetadata = false;
        this.confirmResolver = null;
        this.confirmPreviousFocus = null;
        this.reorder = new window.AdminReorder({
            tbody: this.metadataTableBody,
            tableWrap: this.metadataTableWrap,
            onOrderChange: () => this.handleOrderChange()
        });

        this.init();
    }

    async init() {
        this.bindEvents();
        this.resetForm();

        if (window.initializeCustomCalendars) {
            window.initializeCustomCalendars();
        }

        const authenticated = await this.loadSession();
        if (authenticated) {
            await this.loadMetadata();
            await this.refreshColorBackfillStatus();
        }
    }

    bindEvents() {
        this.photoFileInput.addEventListener('change', (event) => {
            this.handleFileSelect(event);
        });

        this.uploadForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            await this.handleSubmit();
        });

        const coordPasteHandler = (event) => {
            const text = (event.clipboardData || window.clipboardData).getData('text');
            const match = text.match(/^\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*$/);
            if (match) {
                event.preventDefault();
                this.photoLatitudeInput.value = match[1];
                this.photoLongitudeInput.value = match[2];
            }
        };
        this.photoLatitudeInput.addEventListener('paste', coordPasteHandler);
        this.photoLongitudeInput.addEventListener('paste', coordPasteHandler);

        this.tabButtons.forEach((button) => {
            button.addEventListener('click', () => this.showSection(button.dataset.adminTab));
        });

        this.metadataSearch.addEventListener('input', () => this.filterMetadataRows());
        this.loadMoreMetadataBtn.addEventListener('click', () => this.loadMetadata({ append: true }));
        this.colorBackfillButton?.addEventListener('click', () => this.runColorBackfill());
        this.sortByDateBtn?.addEventListener('click', () => this.handleSortByDate());
        this.saveOrderBtn?.addEventListener('click', () => this.saveOrderChanges());
        this.resetOrderBtn?.addEventListener('click', () => this.resetOrderChanges());

        const markDirty = (event) => {
            const row = event.target.closest('tr');
            if (!row || !event.target.matches('input, textarea')) {
                return;
            }
            this.markMetadataRowDirty(row);
            if (event.target.dataset.field === 'takenAt') {
                this.handleOrderChange();
            }
        };
        this.metadataTableBody.addEventListener('input', markDirty);
        this.metadataTableBody.addEventListener('change', markDirty);

        this.metadataTableBody.addEventListener('click', async (event) => {
            const saveButton = event.target.closest('[data-save-photo]');
            if (saveButton) {
                await this.saveMetadataRow(saveButton.closest('tr'), saveButton);
                return;
            }

            const deleteButton = event.target.closest('[data-delete-photo]');
            if (deleteButton) {
                await this.deleteMetadataRow(deleteButton.closest('tr'), deleteButton);
            }
        });

        this.confirmCancelBtn.addEventListener('click', () => this.closeConfirm(false));
        this.confirmAcceptBtn.addEventListener('click', () => this.closeConfirm(true));
        this.confirmDialog.addEventListener('click', (event) => {
            if (event.target === this.confirmDialog || event.target.dataset.adminConfirmDismiss !== undefined) {
                this.closeConfirm(false);
            }
        });
        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape' && !this.confirmDialog.classList.contains('hidden')) {
                event.preventDefault();
                this.closeConfirm(false);
            }
        });
    }

    async loadSession() {
        try {
            const session = await this.imageService.getAdminSession();
            this.sessionStatus.textContent = `Signed in as ${session.email}`;
            return true;
        } catch (error) {
            if (error.status === 401) {
                this.sessionStatus.textContent = 'Redirecting to complete admin login...';
                this.imageService.beginAdminSessionAuth('/admin/');
                return false;
            }

            this.sessionStatus.textContent = error.message;
            this.showUploadError(error.message);
            this.submitUploadBtn.disabled = true;
            this.setMetadataStatus(error.message, true);
            return false;
        }
    }

    resetForm() {
        this.uploadForm.reset();
        this.uploadProgress.classList.remove('active');
        this.uploadError.classList.add('hidden');
        this.uploadSuccess.classList.add('hidden');
        this.previewImage.src = '';
        this.submitUploadBtn.disabled = false;
        this.submitUploadBtn.textContent = 'upload';
        this.fileStatusIcon.textContent = '✕';
        this.fileStatusIcon.classList.remove('selected');
    }

    handleFileSelect(event) {
        const file = event.target.files[0];

        this.uploadSuccess.classList.add('hidden');

        if (!file) {
            this.previewImage.src = '';
            this.fileStatusIcon.textContent = '✕';
            this.fileStatusIcon.classList.remove('selected');
            return;
        }

        if (!file.type.startsWith('image/')) {
            this.showUploadError('Please select a valid image file.');
            this.photoFileInput.value = '';
            this.previewImage.src = '';
            this.fileStatusIcon.textContent = '✕';
            this.fileStatusIcon.classList.remove('selected');
            return;
        }

        this.hideUploadError();
        this.fileStatusIcon.textContent = '✓';
        this.fileStatusIcon.classList.add('selected');

        const reader = new FileReader();
        reader.onload = (loadEvent) => {
            this.previewImage.src = loadEvent.target.result;
        };
        reader.readAsDataURL(file);
    }

    async handleSubmit() {
        const file = this.photoFileInput.files[0];
        const location = this.photoLocationInput.value.trim();
        const description = this.photoDescriptionInput.value.trim();
        const timestampValue = this.photoTimestampInput.value;
        const latitudeValue = this.photoLatitudeInput.value.trim();
        const longitudeValue = this.photoLongitudeInput.value.trim();
        const countryValue = this.photoCountryInput.value.trim();
        const stateValue = this.photoStateInput ? this.photoStateInput.value.trim() : '';
        const gear = {
            camera: this.photoCameraInput.value.trim(),
            film: this.photoFilmInput.value.trim()
        };

        if (!file) {
            this.showUploadError('Please select a photo to upload.');
            return;
        }

        if (!location) {
            this.showUploadError('Please enter a location for the photo.');
            return;
        }

        const timestamp = timestampValue || window.PhotoDates?.todayLocalCalendarDate() || null;

        const coords = {};
        if (latitudeValue !== '' && longitudeValue !== '') {
            const lat = Number.parseFloat(latitudeValue);
            const lon = Number.parseFloat(longitudeValue);
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
                coords.latitude = lat;
                coords.longitude = lon;
            }
        }
        if (countryValue) {
            coords.country = countryValue;
        }
        if (stateValue) {
            coords.state = stateValue;
        }

        try {
            this.showUploadProgress();
            this.hideUploadError();

            const result = await this.imageService.uploadPhoto(file, location, description, timestamp, coords, gear);
            this.hideUploadProgress();
            this.resetForm();
            this.showUploadSuccess(result.message || 'Photo uploaded successfully.');
            await this.loadMetadata();
        } catch (error) {
            console.error('Admin upload failed:', error);
            this.hideUploadProgress();
            this.showUploadError(error.message || 'Failed to upload photo. Please try again.');
        }
    }

    showSection(sectionName) {
        this.tabButtons.forEach((button) => {
            const isActive = button.dataset.adminTab === sectionName;
            button.classList.toggle('active', isActive);
            button.setAttribute('aria-selected', String(isActive));
        });
        this.sections.forEach((section) => {
            section.classList.toggle('hidden', section.dataset.adminSection !== sectionName);
        });
    }

    async loadMetadata(options = {}) {
        const append = Boolean(options.append);
        if (this.isLoadingMetadata) {
            return;
        }

        this.isLoadingMetadata = true;
        this.loadMoreMetadataBtn.disabled = true;
        this.loadMoreMetadataBtn.textContent = 'loading';
        if (!append) {
            this.metadataCount.textContent = 'Loading photos...';
            this.metadataCursor = null;
            this.metadataHasMore = false;
        }

        try {
            const page = await this.imageService.getAdminPhotos(append ? this.metadataCursor : null);
            this.adminPhotos = append ? [...this.adminPhotos, ...page.photos] : page.photos;
            this.metadataCursor = page.nextCursor;
            this.metadataHasMore = page.hasMore;
            this.renderMetadataRows(append ? page.photos : this.adminPhotos, append);
            this.loadMoreMetadataBtn.classList.toggle('hidden', !this.metadataHasMore);
            this.filterMetadataRows();
            this.handleOrderChange();
            this.setMetadataStatus('');
        } catch (error) {
            console.error('Failed to load admin metadata:', error);
            this.setMetadataStatus(error.message || 'Failed to load photo metadata.', true);
            if (!append) {
                this.metadataCount.textContent = 'Unable to load photos';
                this.metadataEmpty.classList.remove('hidden');
                this.metadataEmpty.textContent = 'Photo metadata could not be loaded.';
            }
        } finally {
            this.isLoadingMetadata = false;
            this.loadMoreMetadataBtn.disabled = false;
            this.loadMoreMetadataBtn.textContent = 'load more';
        }
    }

    renderMetadataRows(photos, append = false) {
        if (!append) {
            this.metadataTableBody.replaceChildren();
        }

        const fragment = document.createDocumentFragment();
        photos.forEach((photo) => fragment.appendChild(this.createMetadataRow(photo)));
        this.metadataTableBody.appendChild(fragment);
    }

    createMetadataRow(photo) {
        const row = document.createElement('tr');
        row.dataset.photoId = photo.id;
        row.dataset.search = this.getPhotoSearchText(photo);

        row.appendChild(this.reorder.createOrderCell(photo));

        const photoCell = document.createElement('td');
        photoCell.className = 'admin-photo-cell';
        const imageLink = document.createElement('a');
        imageLink.className = 'admin-photo-thumb';
        imageLink.href = photo.url;
        imageLink.target = '_blank';
        imageLink.rel = 'noopener';
        imageLink.title = 'Open full photo';
        const image = document.createElement('img');
        image.src = photo.thumbnailUrl;
        image.alt = photo.location ? `Photo from ${photo.location}` : 'Gallery photo';
        image.width = 56;
        image.height = 56;
        image.loading = 'lazy';
        image.decoding = 'async';
        imageLink.appendChild(image);
        photoCell.appendChild(imageLink);
        photoCell.appendChild(this.createColorSwatches(photo.colors));
        row.appendChild(photoCell);

        const fields = [
            { name: 'takenAt', type: 'date', value: this.toDateInputValue(photo.timestamp), required: true },
            { name: 'location', type: 'text', value: photo.location, required: true },
            { name: 'country', type: 'text', value: photo.country },
            { name: 'state', type: 'text', value: photo.state },
            { name: 'camera', type: 'text', value: photo.camera },
            { name: 'film', type: 'text', value: photo.film },
            { name: 'latitude', type: 'number', value: photo.latitude, min: -90, max: 90 },
            { name: 'longitude', type: 'number', value: photo.longitude, min: -180, max: 180 },
            { name: 'description', type: 'textarea', value: photo.description }
        ];

        fields.forEach((field) => row.appendChild(this.createMetadataFieldCell(field)));

        const actionCell = document.createElement('td');
        actionCell.className = 'admin-row-actions';

        const saveButton = document.createElement('button');
        saveButton.type = 'button';
        saveButton.className = 'btn btn-primary admin-save-button';
        saveButton.dataset.savePhoto = photo.id;
        saveButton.textContent = 'saved';
        saveButton.disabled = true;
        saveButton.setAttribute('aria-label', `Save metadata for ${photo.location || 'this photo'}`);
        actionCell.appendChild(saveButton);

        const deleteButton = document.createElement('button');
        deleteButton.type = 'button';
        deleteButton.className = 'btn btn-danger admin-delete-button';
        deleteButton.dataset.deletePhoto = photo.id;
        deleteButton.textContent = 'delete';
        deleteButton.setAttribute('aria-label', `Delete photo ${photo.location || photo.id}`);
        actionCell.appendChild(deleteButton);

        row.appendChild(actionCell);

        return row;
    }

    createMetadataFieldCell(field) {
        const cell = document.createElement('td');
        const control = document.createElement(field.type === 'textarea' ? 'textarea' : 'input');
        control.dataset.field = field.name;
        control.setAttribute('aria-label', field.name);

        if (field.type !== 'textarea') {
            control.type = field.type;
        } else {
            control.rows = 2;
        }
        if (field.type === 'number') {
            control.step = 'any';
        }
        if (field.min !== undefined) {
            control.min = String(field.min);
        }
        if (field.max !== undefined) {
            control.max = String(field.max);
        }
        if (field.required) {
            control.required = true;
        }
        control.value = field.value ?? '';
        cell.appendChild(control);
        return cell;
    }

    markMetadataRowDirty(row) {
        row.classList.add('is-dirty');
        const saveButton = row.querySelector('[data-save-photo]');
        if (!saveButton || saveButton.dataset.busy === 'true') {
            return;
        }
        saveButton.disabled = false;
        saveButton.textContent = 'save';
    }

    getRowSummary(row) {
        const location = row.querySelector('[data-field="location"]')?.value.trim() || 'this photo';
        const takenAt = row.querySelector('[data-field="takenAt"]')?.value.trim();
        return takenAt ? `${location} (${takenAt})` : location;
    }

    async confirmAction({ title, message, confirmLabel, danger = false }) {
        if (this.confirmResolver) {
            this.closeConfirm(false);
        }

        this.confirmTitle.textContent = title;
        this.confirmMessage.textContent = message;
        this.confirmAcceptBtn.textContent = confirmLabel;
        this.confirmAcceptBtn.classList.toggle('pop-btn--danger', danger);
        this.confirmAcceptBtn.classList.toggle('pop-btn--primary', !danger);
        this.confirmDialog.classList.remove('hidden');
        this.confirmDialog.setAttribute('aria-hidden', 'false');
        this.confirmPreviousFocus = document.activeElement;
        this.confirmAcceptBtn.focus();

        return new Promise((resolve) => {
            this.confirmResolver = resolve;
        });
    }

    closeConfirm(confirmed) {
        if (!this.confirmResolver) {
            return;
        }

        const resolve = this.confirmResolver;
        this.confirmResolver = null;
        this.confirmDialog.classList.add('hidden');
        this.confirmDialog.setAttribute('aria-hidden', 'true');
        if (this.confirmPreviousFocus && typeof this.confirmPreviousFocus.focus === 'function') {
            this.confirmPreviousFocus.focus();
        }
        this.confirmPreviousFocus = null;
        resolve(confirmed);
    }

    setRowBusy(row, busy) {
        row.querySelectorAll('.admin-row-actions button').forEach((button) => {
            button.dataset.busy = busy ? 'true' : 'false';
            button.disabled = busy || (button.matches('[data-save-photo]') && !row.classList.contains('is-dirty'));
        });
    }

    syncRowDirtyState(row, saved) {
        const dirty = this.isRowMetadataDirty(row, saved);
        row.classList.toggle('is-dirty', dirty);
        const saveButton = row.querySelector('[data-save-photo]');
        if (!saveButton || saveButton.dataset.busy === 'true') {
            return;
        }
        saveButton.disabled = !dirty;
        saveButton.textContent = dirty ? 'save' : 'saved';
    }

    isRowMetadataDirty(row, saved) {
        if (!saved) {
            return false;
        }
        const read = (field) => row.querySelector(`[data-field="${field}"]`)?.value.trim() ?? '';
        const sameCoord = (raw, stored) => {
            if (raw === '') {
                return stored === null || stored === undefined;
            }
            return Number(raw) === stored;
        };
        return (
            read('takenAt') !== this.toDateInputValue(saved.timestamp)
            || read('location') !== (saved.location || '')
            || read('country') !== (saved.country || '')
            || read('state') !== (saved.state || '')
            || read('camera') !== (saved.camera || '')
            || read('film') !== (saved.film || '')
            || read('description') !== (saved.description || '')
            || !sameCoord(read('latitude'), saved.latitude)
            || !sameCoord(read('longitude'), saved.longitude)
        );
    }

    async saveMetadataRow(row, saveButton) {
        const controls = Array.from(row.querySelectorAll('[data-field]'));
        if (controls.some((control) => !control.reportValidity())) {
            return;
        }

        const metadata = {};
        controls.forEach((control) => {
            const value = control.value.trim();
            metadata[control.dataset.field] = ['latitude', 'longitude'].includes(control.dataset.field)
                ? (value === '' ? null : Number(value))
                : value;
        });

        const confirmed = await this.confirmAction({
            title: 'Save metadata changes?',
            message: `Save updates to ${this.getRowSummary(row)}?`,
            confirmLabel: 'save'
        });
        if (!confirmed) {
            return;
        }

        this.setRowBusy(row, true);
        saveButton.textContent = 'saving';
        this.setMetadataStatus('Saving changes...');

        try {
            const previousDate = this.toDateInputValue(
                this.adminPhotos.find((photo) => photo.id === row.dataset.photoId)?.timestamp
            );
            const result = await this.imageService.updatePhotoMetadata(row.dataset.photoId, metadata);
            const photoIndex = this.adminPhotos.findIndex((photo) => photo.id === result.photo.id);
            if (photoIndex !== -1) {
                this.adminPhotos[photoIndex] = result.photo;
            }
            const nextDate = this.toDateInputValue(result.photo.timestamp);
            const dateInput = row.querySelector('[data-field="takenAt"]');
            if (dateInput && dateInput.value !== nextDate) {
                dateInput.value = nextDate;
            }
            row.dataset.search = this.getPhotoSearchText(result.photo);
            row.classList.remove('is-dirty');
            saveButton.textContent = 'saved';
            if (previousDate !== nextDate && window.PhotoOrder?.comparePhotosChronoDesc) {
                this.adminPhotos.sort((left, right) => window.PhotoOrder.comparePhotosChronoDesc(
                    { id: left.id, takenAt: this.toDateInputValue(left.timestamp), sortOrder: left.sortOrder, uploadedAt: left.uploadedAt },
                    { id: right.id, takenAt: this.toDateInputValue(right.timestamp), sortOrder: right.sortOrder, uploadedAt: right.uploadedAt }
                ));
                this.reorder.restoreRowOrder(this.adminPhotos.map((photo) => photo.id));
                this.updateMetadataCursor();
            }
            this.setMetadataStatus('Changes saved.');
            this.filterMetadataRows();
            this.handleOrderChange();
        } catch (error) {
            console.error('Failed to save metadata:', error);
            saveButton.textContent = 'retry';
            this.setMetadataStatus(error.message || 'Failed to save changes.', true);
        } finally {
            this.setRowBusy(row, false);
        }
    }

    async deleteMetadataRow(row, deleteButton) {
        const confirmed = await this.confirmAction({
            title: 'Delete this photo?',
            message: `This will permanently delete the photo and its metadata for ${this.getRowSummary(row)}. This cannot be undone.`,
            confirmLabel: 'delete',
            danger: true
        });
        if (!confirmed) {
            return;
        }

        const photoId = row.dataset.photoId;
        this.setRowBusy(row, true);
        deleteButton.textContent = 'deleting';
        this.setMetadataStatus('Deleting photo...');

        try {
            await this.imageService.deletePhoto(photoId);
            this.adminPhotos = this.adminPhotos.filter((photo) => photo.id !== photoId);
            row.remove();
            this.updateMetadataCursor();
            this.setMetadataStatus('Photo and metadata deleted.');
            this.filterMetadataRows();
            this.handleOrderChange();
        } catch (error) {
            console.error('Failed to delete photo:', error);
            deleteButton.textContent = 'delete';
            this.setMetadataStatus(error.message || 'Failed to delete photo.', true);
            this.setRowBusy(row, false);
        }
    }

    filterMetadataRows() {
        const query = this.metadataSearch.value.trim().toLowerCase();
        let visibleCount = 0;

        this.metadataTableBody.querySelectorAll('tr').forEach((row) => {
            const matches = !query || row.dataset.search.includes(query);
            row.classList.toggle('hidden', !matches);
            if (matches) {
                visibleCount += 1;
            }
        });

        const total = this.adminPhotos.length;
        this.metadataCount.textContent = query
            ? `${visibleCount} of ${total} loaded photos`
            : `${total} photo${total === 1 ? '' : 's'} loaded${this.metadataHasMore ? ' · more available' : ''}`;
        this.metadataEmpty.classList.toggle('hidden', visibleCount !== 0);
        this.metadataEmpty.textContent = query ? 'No loaded photos match your search.' : 'No photos found.';
        this.reorder.refreshGroups({ searchActive: Boolean(query) });
        if (this.sortByDateBtn) {
            this.sortByDateBtn.disabled = Boolean(query) || total < 2 || this.isSavingOrder;
        }
        if (this.orderHint) {
            this.orderHint.textContent = query
                ? 'Clear search to reorder photos.'
                : 'Drag or use ↑/↓ to reorder photos from the same date.';
        }
    }

    computePendingOrderUpdates() {
        if (!window.PhotoOrder?.computeOrderUpdates || !this.adminPhotos.length) {
            return [];
        }
        const savedById = new Map(
            this.adminPhotos.map((photo) => [
                photo.id,
                {
                    id: photo.id,
                    takenAt: this.toDateInputValue(photo.timestamp),
                    sortOrder: photo.sortOrder ?? 0,
                    uploadedAt: photo.uploadedAt || ''
                }
            ])
        );
        const currentPhotos = this.reorder.getRows()
            .map((row) => {
                const id = row.dataset.photoId;
                const saved = id ? savedById.get(id) : null;
                if (!id || !saved) {
                    return null;
                }
                const rawDate = row.querySelector('[data-field="takenAt"]')?.value.trim() || '';
                const takenAt = this.toDateInputValue(rawDate) || saved.takenAt;
                return {
                    id,
                    takenAt,
                    sortOrder: saved.sortOrder,
                    uploadedAt: saved.uploadedAt
                };
            })
            .filter(Boolean);

        return window.PhotoOrder.computeOrderUpdates(currentPhotos, savedById, {
            hasMore: this.metadataHasMore
        });
    }

    handleOrderChange() {
        const searchActive = Boolean(this.metadataSearch.value.trim());
        this.reorder.refreshGroups({ searchActive });
        this.pendingOrderUpdates = this.computePendingOrderUpdates();
        this.updateOrderToolbar();
    }

    updateOrderToolbar() {
        const count = this.pendingOrderUpdates.length;
        const hasPending = count > 0;
        if (this.orderPendingStatus) {
            this.orderPendingStatus.classList.toggle('hidden', !hasPending);
            this.orderPendingStatus.textContent = hasPending
                ? `${count} photo${count === 1 ? '' : 's'} to update`
                : '';
        }
        if (this.resetOrderBtn) {
            this.resetOrderBtn.classList.toggle('hidden', !hasPending);
            this.resetOrderBtn.disabled = this.isSavingOrder;
        }
        if (this.saveOrderBtn) {
            this.saveOrderBtn.classList.toggle('hidden', !hasPending);
            this.saveOrderBtn.disabled = this.isSavingOrder;
            if (!this.isSavingOrder) {
                this.saveOrderBtn.textContent = 'save order';
            }
        }
        if (this.sortByDateBtn) {
            const searchActive = Boolean(this.metadataSearch.value.trim());
            this.sortByDateBtn.disabled = searchActive || this.adminPhotos.length < 2 || this.isSavingOrder;
        }
    }

    handleSortByDate() {
        if (this.metadataSearch.value.trim() || this.isSavingOrder) {
            return;
        }
        const moved = this.reorder.sortRowsByDate();
        this.handleOrderChange();
        if (!moved && !this.pendingOrderUpdates.length) {
            this.setMetadataStatus('Already sorted chronologically by date.');
        } else if (this.pendingOrderUpdates.length) {
            this.setMetadataStatus('Sorted by date. Click "save order" to persist.');
        }
    }

    updateMetadataCursor() {
        if (!this.metadataHasMore || !this.adminPhotos.length || !window.PhotoOrder?.encodeCursor) {
            return;
        }
        const last = this.adminPhotos[this.adminPhotos.length - 1];
        if (!last) {
            return;
        }
        this.metadataCursor = window.PhotoOrder.encodeCursor({
            takenAt: this.toDateInputValue(last.timestamp) || last.timestamp,
            sortOrder: last.sortOrder ?? 0,
            uploadedAt: last.uploadedAt,
            id: last.id
        });
    }

    async saveOrderChanges() {
        if (this.isSavingOrder) {
            return;
        }
        const updates = this.computePendingOrderUpdates();
        if (!updates.length) {
            this.handleOrderChange();
            return;
        }

        const rowById = new Map(this.reorder.getRows().map((row) => [row.dataset.photoId, row]));
        for (const item of updates) {
            if (item.takenAt === undefined) {
                continue;
            }
            const dateInput = rowById.get(item.id)?.querySelector('[data-field="takenAt"]');
            if (dateInput && !dateInput.reportValidity()) {
                return;
            }
        }

        this.isSavingOrder = true;
        if (this.saveOrderBtn) {
            this.saveOrderBtn.textContent = 'saving';
        }
        this.updateOrderToolbar();
        this.setMetadataStatus('Saving photo order...');

        try {
            await this.imageService.reorderPhotos(updates);
            const updatesById = new Map(updates.map((item) => [item.id, item]));
            const savedById = new Map(this.adminPhotos.map((photo) => [photo.id, photo]));
            const nextPhotos = [];

            for (const row of this.reorder.getRows()) {
                const id = row.dataset.photoId;
                const existing = id ? savedById.get(id) : null;
                if (!existing) {
                    continue;
                }
                const change = updatesById.get(id);
                const updated = change
                    ? {
                        ...existing,
                        sortOrder: change.sortOrder,
                        timestamp: change.takenAt ?? existing.timestamp
                    }
                    : existing;
                nextPhotos.push(updated);
                if (change) {
                    row.dataset.search = this.getPhotoSearchText(updated);
                    this.syncRowDirtyState(row, updated);
                }
            }

            this.adminPhotos = nextPhotos;
            this.updateMetadataCursor();
            this.pendingOrderUpdates = [];
            this.setMetadataStatus(
                `Photo order saved (${updates.length} photo${updates.length === 1 ? '' : 's'} updated).`
            );
        } catch (error) {
            console.error('Failed to save photo order:', error);
            this.setMetadataStatus(error.message || 'Failed to save photo order.', true);
        } finally {
            this.isSavingOrder = false;
            this.handleOrderChange();
        }
    }

    resetOrderChanges() {
        if (this.isSavingOrder) {
            return;
        }
        const savedById = new Map(this.adminPhotos.map((photo) => [photo.id, photo]));
        for (const row of this.reorder.getRows()) {
            const saved = savedById.get(row.dataset.photoId);
            if (!saved) {
                continue;
            }
            const dateInput = row.querySelector('[data-field="takenAt"]');
            const savedDate = this.toDateInputValue(saved.timestamp);
            if (dateInput && dateInput.value !== savedDate) {
                dateInput.value = savedDate;
            }
            this.syncRowDirtyState(row, saved);
        }
        this.reorder.restoreRowOrder(this.adminPhotos.map((photo) => photo.id));
        this.handleOrderChange();
        this.setMetadataStatus('Order changes reverted.');
    }

    createColorSwatches(colors) {
        const list = document.createElement('div');
        list.className = 'admin-color-swatches';
        const parsed = window.PhotoColors?.parseColors(colors) || (Array.isArray(colors) ? colors : []);
        if (!parsed.length) {
            list.classList.add('is-empty');
            list.title = 'Colors not computed yet';
            return list;
        }

        parsed.forEach((id) => {
            const meta = window.PhotoColors?.getColorMeta(id);
            const swatch = document.createElement('span');
            swatch.className = 'admin-color-swatch';
            swatch.style.background = meta?.swatch || '#888';
            swatch.title = meta?.label || id;
            list.appendChild(swatch);
        });
        list.title = parsed
            .map((id) => window.PhotoColors?.getColorMeta(id)?.label || id)
            .join(', ');
        return list;
    }

    setColorBackfillStatus(message) {
        if (this.colorBackfillStatus) {
            this.colorBackfillStatus.textContent = message;
        }
    }

    async refreshColorBackfillStatus() {
        if (!this.colorBackfillStatus) {
            return;
        }

        try {
            const status = await this.imageService.getColorBackfillStatus();
            if (status.complete || status.missing === 0) {
                this.setColorBackfillStatus(`All ${status.total} photos have stored colors.`);
                this.colorBackfillButton?.classList.add('hidden');
                return;
            }

            this.setColorBackfillStatus(`${status.missing} of ${status.total} photos still need colors.`);
            this.colorBackfillButton?.classList.remove('hidden');
        } catch (error) {
            this.setColorBackfillStatus(error.message || 'Unable to check stored colors.');
        }
    }

    loadImageFromUrl(url) {
        return new Promise((resolve, reject) => {
            const image = new Image();
            image.crossOrigin = 'anonymous';
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('Failed to load photo for color extraction.'));
            image.src = url;
        });
    }

    async extractColorsFromPhotoId(photoId) {
        const url = this.imageService.buildPhotoAssetUrl(photoId, 'thumb', { width: 160 });
        const image = await this.loadImageFromUrl(url);
        return window.PhotoColors.extractFromImage(image);
    }

    async runColorBackfill() {
        if (this.isBackfillingColors) {
            return;
        }

        this.isBackfillingColors = true;
        if (this.colorBackfillButton) {
            this.colorBackfillButton.disabled = true;
            this.colorBackfillButton.textContent = 'computing...';
        }

        try {
            let remaining = Infinity;
            let processedTotal = 0;
            let failedTotal = 0;
            const seen = new Set();

            while (remaining > 0) {
                const batch = await this.imageService.getColorBackfillStatus({ ids: true, limit: 8 });
                const photos = (Array.isArray(batch.photos) ? batch.photos : [])
                    .filter((photo) => photo?.id && !seen.has(photo.id));
                remaining = Number(batch.missing) || 0;
                if (!photos.length) {
                    break;
                }

                for (const photo of photos) {
                    seen.add(photo.id);
                    try {
                        const colors = await this.extractColorsFromPhotoId(photo.id);
                        await this.imageService.updatePhotoMetadata(photo.id, { colors });
                        processedTotal += 1;
                        remaining = Math.max(0, remaining - 1);
                    } catch (error) {
                        console.error(`Failed to compute colors for ${photo.id}:`, error);
                        failedTotal += 1;
                    }
                }

                this.setColorBackfillStatus(
                    remaining
                        ? `Computed ${processedTotal} photos · ${remaining} remaining`
                        : `Computed colors for ${processedTotal} photos.`
                );
            }

            if (failedTotal) {
                this.setColorBackfillStatus(`Computed ${processedTotal} photos · ${failedTotal} failed.`);
            }
            await this.loadMetadata();
            await this.refreshColorBackfillStatus();
        } catch (error) {
            this.setColorBackfillStatus(error.message || 'Color backfill failed.');
        } finally {
            this.isBackfillingColors = false;
            if (this.colorBackfillButton) {
                this.colorBackfillButton.disabled = false;
                this.colorBackfillButton.textContent = 'compute missing colors';
            }
        }
    }

    getPhotoSearchText(photo) {
        return [
            photo.location,
            photo.country,
            photo.state,
            photo.camera,
            photo.film,
            Array.isArray(photo.colors) ? photo.colors.join(' ') : '',
            photo.description,
            this.toDateInputValue(photo.timestamp)
        ].join(' ').toLowerCase();
    }

    toDateInputValue(value) {
        if (!value) {
            return '';
        }
        if (window.PhotoDates?.normalizeCalendarDate) {
            return window.PhotoDates.normalizeCalendarDate(value) || '';
        }
        const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value).trim());
        return match ? match[1] : '';
    }

    setMetadataStatus(message, isError = false) {
        this.metadataSaveStatus.textContent = message;
        this.metadataSaveStatus.classList.toggle('is-error', isError);
    }

    showUploadProgress() {
        this.uploadProgress.classList.add('active');
        this.submitUploadBtn.disabled = true;
        this.submitUploadBtn.textContent = 'uploading';
    }

    hideUploadProgress() {
        this.uploadProgress.classList.remove('active');
        this.submitUploadBtn.disabled = false;
        this.submitUploadBtn.textContent = 'upload';
    }

    showUploadError(message) {
        this.uploadError.querySelector('p').textContent = message;
        this.uploadError.classList.remove('hidden');
    }

    hideUploadError() {
        this.uploadError.classList.add('hidden');
    }

    showUploadSuccess(message) {
        this.uploadSuccess.querySelector('p').textContent = message;
        this.uploadSuccess.classList.remove('hidden');
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        new AdminUploadPage();
    });
} else {
    new AdminUploadPage();
}
