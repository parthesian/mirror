/**
 * Timeline - Fixed left sidebar showing year/month groups derived from photo dates.
 * Loads all timeline metadata upfront via a lightweight API call, then syncs
 * the active highlight with the gallery scroll position.
 */
class Timeline {
    constructor(imageService, gallery) {
        this.imageService = imageService;
        this.gallery = gallery;
        this.container = document.getElementById('timeline');
        this.mainContent = document.querySelector('.main-content');
        this.groups = [];
        this.activeKey = null;
        this.monthElements = new Map();
        this.yearGroups = new Map();
        this.collapsedYears = new Set();
        this.toggleAllBtn = null;
        this.enabledKeys = new Set();
        this.lockedKey = null;
        this._enabledFilterKey = '';
        this._enabledMonthsPromise = null;
        if (!this.container) return;

        this.updateSidebarPosition();
        this.fetchTimeline();
        this.bindEvents();
    }

    bindEvents() {
        window.addEventListener('scroll', () => this.scheduleSync(), { passive: true });
        window.addEventListener('resize', () => this.updateSidebarPosition(), { passive: true });
        document.addEventListener('galleryUpdated', async () => {
            await this.refreshEnabledMonths();
            this.syncActiveFromScroll();
            this.updateSidebarPosition();
        });

        const unlock = () => { this.lockedKey = null; };
        window.addEventListener('wheel', unlock, { passive: true });
        window.addEventListener('touchstart', unlock, { passive: true });
        window.addEventListener('keydown', (e) => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) {
                unlock();
            }
        }, { passive: true });
    }

    scheduleSync() {
        if (this.syncQueued) return;
        this.syncQueued = true;
        requestAnimationFrame(() => {
            this.syncQueued = false;
            this.syncActiveFromScroll();
        });
    }

    async fetchTimeline() {
        try {
            const baseUrl = this.imageService.apiBaseUrl;
            const url = baseUrl
                ? `${baseUrl}/api/photos/timeline`
                : '/api/photos/timeline';

            const response = await fetch(url, {
                method: 'GET',
                headers: { 'Content-Type': 'application/json' },
                mode: 'cors'
            });

            if (!response.ok) {
                if (window.MockPhotos?.enabled?.()) {
                    this.groups = window.MockPhotos.timeline();
                    this.render();
                    await this.refreshEnabledMonths();
                }
                return;
            }

            const data = await this.imageService.parseJsonResponse(response);
            this.groups = Array.isArray(data.groups) ? data.groups : [];
            this.render();
            await this.refreshEnabledMonths();
        } catch (error) {
            console.error('Timeline: failed to load timeline data:', error);
            if (window.MockPhotos?.enabled?.()) {
                this.groups = window.MockPhotos.timeline();
                this.render();
                await this.refreshEnabledMonths();
            }
        }
    }

    render() {
        if (!this.container || this.groups.length === 0) return;

        this.monthElements.clear();
        this.yearGroups.clear();
        this.container.innerHTML = '';

        const list = document.createElement('div');
        list.className = 'timeline-list';

        const line = document.createElement('div');
        line.className = 'timeline-line';
        list.appendChild(line);

        const toggleAllWrap = document.createElement('div');
        toggleAllWrap.className = 'timeline-toggle-all-wrap';
        const toggleAllBtn = document.createElement('button');
        toggleAllBtn.type = 'button';
        toggleAllBtn.className = 'timeline-toggle-all';
        toggleAllBtn.addEventListener('click', () => this.toggleAllYears());
        toggleAllWrap.appendChild(toggleAllBtn);
        list.appendChild(toggleAllWrap);
        this.toggleAllBtn = toggleAllBtn;

        const byYear = new Map();
        for (const group of this.groups) {
            const year = Number(group.year);
            if (!byYear.has(year)) byYear.set(year, []);
            byYear.get(year).push(group);
        }

        for (const [year, months] of byYear.entries()) {
            const yearGroup = document.createElement('div');
            yearGroup.className = 'timeline-year-group';
            yearGroup.dataset.year = String(year);

            const yearRow = document.createElement('div');
            yearRow.className = 'timeline-year-row';

            const yearBtn = document.createElement('button');
            yearBtn.type = 'button';
            yearBtn.className = 'timeline-year';
            yearBtn.textContent = String(year);
            yearBtn.setAttribute('aria-label', `Jump to earliest photo in ${year}`);
            yearBtn.addEventListener('click', () => {
                this.scrollToYearEarliest(year);
            });

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'timeline-year-toggle';
            toggleBtn.dataset.year = String(year);
            toggleBtn.setAttribute('aria-label', `Collapse ${year}`);
            toggleBtn.textContent = '▾';
            toggleBtn.addEventListener('pointerdown', (event) => {
                event.preventDefault();
                event.stopPropagation();
            });
            toggleBtn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                const isCollapsed = this.collapsedYears.has(year);
                this.setYearCollapsed(year, !isCollapsed);
            });

            yearRow.appendChild(yearBtn);
            yearRow.appendChild(toggleBtn);
            yearGroup.appendChild(yearRow);

            const monthsWrap = document.createElement('div');
            monthsWrap.className = 'timeline-year-months';
            for (const group of months) {
                const monthEl = document.createElement('div');
                monthEl.className = 'timeline-month';
                monthEl.textContent = this.monthAbbr(group.month);
                monthEl.dataset.year = group.year;
                monthEl.dataset.month = group.month;

                monthEl.addEventListener('click', () => {
                    if (monthEl.classList.contains('disabled')) return;
                    this.scrollToDate(group.year, group.month);
                });

                const key = `${group.year}-${group.month}`;
                this.monthElements.set(key, monthEl);
                monthsWrap.appendChild(monthEl);
            }
            yearGroup.appendChild(monthsWrap);
            this.yearGroups.set(year, { groupEl: yearGroup, monthsWrap, toggleBtn });
            if (this.collapsedYears.has(year)) {
                this.setYearCollapsed(year, true);
            }
            list.appendChild(yearGroup);
        }

        this.container.appendChild(list);
        this.updateToggleAllUI();
        this.syncActiveFromScroll();
        this.updateSidebarPosition();
    }

    prefersReducedMotion() {
        return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
    }

    clearSlideWait() {
        if (this.slideTimer) {
            clearTimeout(this.slideTimer);
            this.slideTimer = 0;
        }
        if (this.onSlideEnd && this.container) {
            this.container.removeEventListener('transitionend', this.onSlideEnd);
        }
        this.onSlideEnd = null;
    }

    waitForSlide(callback) {
        if (!this.container) {
            callback();
            return;
        }
        this.clearSlideWait();
        const done = (event) => {
            if (event && event.target !== this.container) return;
            if (event && event.propertyName && event.propertyName !== 'transform') return;
            this.clearSlideWait();
            callback();
        };
        this.onSlideEnd = done;
        this.container.addEventListener('transitionend', done);
        this.slideTimer = window.setTimeout(() => done(), 560);
    }

    isCompactViewport() {
        if (typeof GalleryLayout !== 'undefined' && GalleryLayout.isCompact) {
            return GalleryLayout.isCompact(window);
        }
        return window.innerWidth <= 768;
    }

    slideAway() {
        if (!this.container) return;
        this.clearSlideWait();
        if (this.isCompactViewport() || this.prefersReducedMotion()) {
            this.hideImmediately();
            return;
        }

        this.container.style.display = '';
        this.container.classList.add('is-animated');
        this.container.setAttribute('aria-hidden', 'true');
        requestAnimationFrame(() => {
            this.container.classList.add('is-offstage');
        });
        this.waitForSlide(() => this.hideImmediately());
    }

    slideIn() {
        if (!this.container) return;
        this.clearSlideWait();
        if (this.isCompactViewport() || this.prefersReducedMotion()) {
            this.updateSidebarPosition();
            return;
        }

        this.container.style.display = '';
        this.container.classList.add('is-offstage');
        this.container.classList.remove('is-animated');
        this.placeSidebar();
        this.container.setAttribute('aria-hidden', 'false');
        requestAnimationFrame(() => {
            this.container.classList.add('is-animated');
            requestAnimationFrame(() => {
                this.container.classList.remove('is-offstage');
            });
        });
        this.waitForSlide(() => {
            this.container.classList.remove('is-animated');
        });
    }

    hideImmediately() {
        if (!this.container) return;
        this.clearSlideWait();
        this.container.classList.remove('is-animated');
        this.container.classList.add('is-offstage');
        this.container.style.left = '';
        this.container.style.display = 'none';
        this.container.setAttribute('aria-hidden', 'true');
        this.container.classList.remove('timeline-popout');
    }

    settleAfterSlide(isRandom) {
        if (!this.container) return;
        // An in-flight slide finishes on transitionend. Ending it here
        // would snap the rail once the flipboard promise resolves.
        if (this.container.classList.contains('is-animated')) {
            if (isRandom) {
                this.waitForSlide(() => this.hideImmediately());
            } else {
                this.waitForSlide(() => {
                    this.container.classList.remove('is-animated');
                    this.container.classList.remove('is-offstage');
                    this.updateSidebarPosition();
                });
            }
            return;
        }
        if (isRandom || this.isCompactViewport()) {
            this.hideImmediately();
            return;
        }
        this.container.classList.remove('is-offstage');
        this.updateSidebarPosition();
    }

    /**
     * The rail's left edge and width come from --gutter / --rail-w, the same
     * tokens the grid uses to reserve space for it, so there is nothing to
     * measure or clamp here.
     */
    placeSidebar() {
        if (!this.container) return;
        this.container.classList.remove('timeline-popout');
        this.container.style.display = '';
        this.container.setAttribute('aria-hidden', 'false');
    }

    updateSidebarPosition() {
        if (!this.container) return;
        if (this.container.classList.contains('is-animated')) {
            return;
        }

        const isRandomView = this.imageService?.viewMode === 'random'
            || document.body.classList.contains('view-random');
        const showTimeline = !this.isCompactViewport() && !isRandomView;

        if (!showTimeline) {
            this.hideImmediately();
            return;
        }

        this.placeSidebar();
    }

    setYearCollapsed(year, collapsed) {
        const state = this.yearGroups.get(Number(year));
        if (!state) return;
        if (collapsed) this.collapsedYears.add(Number(year));
        else this.collapsedYears.delete(Number(year));
        state.groupEl.classList.toggle('collapsed', collapsed);
        state.toggleBtn.textContent = collapsed ? '▸' : '▾';
        state.toggleBtn.setAttribute('aria-label', collapsed ? `Expand ${year}` : `Collapse ${year}`);
        this.updateToggleAllUI();
    }

    areAllYearsCollapsed() {
        if (!this.yearGroups.size) return false;
        return [...this.yearGroups.keys()].every((year) => this.collapsedYears.has(Number(year)));
    }

    updateToggleAllUI() {
        if (!this.toggleAllBtn) return;
        const allCollapsed = this.areAllYearsCollapsed();
        this.toggleAllBtn.textContent = allCollapsed ? '▸' : '▾';
        this.toggleAllBtn.setAttribute(
            'aria-label',
            allCollapsed ? 'Expand all timeline years' : 'Collapse all timeline years'
        );
        this.toggleAllBtn.setAttribute(
            'title',
            allCollapsed ? 'Expand all' : 'Collapse all'
        );
    }

    toggleAllYears() {
        if (!this.yearGroups.size) return;
        const collapse = !this.areAllYearsCollapsed();
        for (const year of this.yearGroups.keys()) {
            this.setYearCollapsed(Number(year), collapse);
        }
        this.updateToggleAllUI();
    }

    getActiveFilters() {
        return {
            country: this.imageService.countryFilter || '',
            state: this.imageService.stateFilter || '',
            location: this.imageService.locationFilter || '',
            color: this.imageService.colorFilter || '',
            camera: this.imageService.cameraFilter || '',
            takenFrom: this.imageService.takenFromFilter || '',
            takenTo: this.imageService.takenToFilter || ''
        };
    }

    hasActiveFilters() {
        const f = this.getActiveFilters();
        return Boolean(f.country || f.state || f.location || f.color || f.camera || f.takenFrom || f.takenTo);
    }

    async fetchTimelineForFilters() {
        const f = this.getActiveFilters();
        const baseUrl = this.imageService.apiBaseUrl;
        const url = new URL(baseUrl ? `${baseUrl}/api/photos/timeline` : '/api/photos/timeline', window.location.origin);
        if (f.country) url.searchParams.set('country', f.country);
        if (f.state) url.searchParams.set('state', f.state);
        if (f.location) url.searchParams.set('location', f.location);
        if (f.color) url.searchParams.set('color', f.color);
        if (f.camera) url.searchParams.set('camera', f.camera);
        if (f.takenFrom) url.searchParams.set('takenFrom', f.takenFrom);
        if (f.takenTo) url.searchParams.set('takenTo', f.takenTo);

        const response = await fetch(url.toString(), {
            method: 'GET',
            headers: { 'Content-Type': 'application/json' },
            mode: 'cors'
        });
        if (!response.ok) {
            return window.MockPhotos?.enabled?.()
                ? window.MockPhotos.timeline(f)
                : [];
        }
        const data = await this.imageService.parseJsonResponse(response);
        return Array.isArray(data.groups) ? data.groups : [];
    }

    applyEnabledState(enabledKeys) {
        this.enabledKeys = enabledKeys;
        this.monthElements.forEach((el, key) => {
            const enabled = enabledKeys.has(key);
            el.classList.toggle('disabled', !enabled);
            el.setAttribute('aria-disabled', enabled ? 'false' : 'true');
        });
    }

    async refreshEnabledMonths() {
        if (!this.monthElements.size) return;

        const filterKey = JSON.stringify(this.getActiveFilters());
        if (filterKey === this._enabledFilterKey && this.enabledKeys.size) {
            return;
        }

        if (this._enabledMonthsPromise && this._enabledFilterKey === filterKey) {
            return this._enabledMonthsPromise;
        }

        this._enabledFilterKey = filterKey;
        this._enabledMonthsPromise = this._refreshEnabledMonthsInternal();
        try {
            await this._enabledMonthsPromise;
        } finally {
            if (this._enabledFilterKey === filterKey) {
                this._enabledMonthsPromise = null;
            }
        }
    }

    async _refreshEnabledMonthsInternal() {
        if (!this.hasActiveFilters()) {
            const allKeys = new Set([...this.monthElements.keys()]);
            this.applyEnabledState(allKeys);
            return;
        }

        try {
            const groups = await this.fetchTimelineForFilters();
            const enabled = new Set(groups.map(g => `${g.year}-${g.month}`));
            this.applyEnabledState(enabled);
        } catch (error) {
            console.error('Timeline: failed to refresh enabled months:', error);
            this._enabledFilterKey = '';
        }
    }

    monthAbbr(month) {
        const names = [
            '', 'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
            'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'
        ];
        return names[month] || '';
    }

    imageYearMonth(img) {
        const parsed = window.PhotoDates?.parseCalendarDate(img.timestamp);
        if (parsed) {
            return { year: parsed.year, month: parsed.month };
        }
        const d = new Date(img.timestamp);
        return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
    }

    async scrollToDate(year, month) {
        year = Number(year);
        month = Number(month);

        const key = `${year}-${month}`;
        this.lockedKey = key;
        this.setActive(key);

        const findTarget = () => {
            return this.imageService.images.findIndex(img => {
                const ym = this.imageYearMonth(img);
                return ym.year === year && ym.month === month;
            });
        };

        let targetIndex = findTarget();

        if (targetIndex === -1 && this.imageService.hasMore) {
            while (this.imageService.hasMore) {
                const added = await this.imageService.loadMorePhotos();
                if (!added || !added.length) break;
                targetIndex = findTarget();
                if (targetIndex !== -1) break;
            }
            this.gallery.cachedLayout = null;
            this.gallery.scheduleRefresh(true);
        }

        if (targetIndex === -1) return;

        this.gallery.cachedLayout = null;
        const targetY = this.gallery.documentYForIndex(targetIndex);
        window.scrollTo({ top: Math.max(0, targetY - 80), behavior: 'smooth' });
    }

    async scrollToYearEarliest(year) {
        year = Number(year);
        if (!Number.isFinite(year)) return;

        const findLastIndexInYear = () => {
            let last = -1;
            for (let i = 0; i < this.imageService.images.length; i++) {
                const ym = this.imageYearMonth(this.imageService.images[i]);
                if (ym.year === year) {
                    last = i;
                }
            }
            return last;
        };

        let targetIndex = findLastIndexInYear();
        const oldestLoaded = () => this.imageService.images[this.imageService.images.length - 1] || null;

        while (this.imageService.hasMore) {
            const oldest = oldestLoaded();
            if (!oldest) break;
            const oldestYear = this.imageYearMonth(oldest).year;
            if (oldestYear < year) break;
            if (oldestYear > year && targetIndex === -1) {
                const added = await this.imageService.loadMorePhotos();
                if (!added?.length) break;
                targetIndex = findLastIndexInYear();
                continue;
            }
            if (oldestYear === year || targetIndex === -1) {
                const added = await this.imageService.loadMorePhotos();
                if (!added?.length) break;
                targetIndex = findLastIndexInYear();
                continue;
            }
            break;
        }

        if (targetIndex === -1) return;

        const targetImg = this.imageService.images[targetIndex];
        const ym = this.imageYearMonth(targetImg);
        const key = `${ym.year}-${ym.month}`;
        this.lockedKey = key;
        this.setActive(key);

        this.gallery.cachedLayout = null;
        this.gallery.scheduleRefresh(true);
        const targetY = this.gallery.documentYForIndex(targetIndex);
        window.scrollTo({ top: Math.max(0, targetY - 80), behavior: 'smooth' });
    }

    setActive(key) {
        if (key === this.activeKey) return;
        if (this.enabledKeys.size && !this.enabledKeys.has(key)) return;
        this.activeKey = key;

        this.monthElements.forEach((el, k) => {
            el.classList.toggle('active', k === key);
        });

        const activeEl = this.monthElements.get(key);
        if (activeEl) {
            activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    }

    syncActiveFromScroll() {
        if (this.lockedKey) return;

        const images = this.imageService.images;
        if (!images || images.length === 0 || this.monthElements.size === 0) return;

        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
        const viewportCenter = scrollTop + window.innerHeight * 0.3;
        const approxIndex = this.gallery.indexAtDocumentY(viewportCenter);

        const img = images[approxIndex];
        if (!img) return;

        const ym = this.imageYearMonth(img);
        const key = `${ym.year}-${ym.month}`;

        this.setActive(key);
    }
}

window.Timeline = Timeline;
