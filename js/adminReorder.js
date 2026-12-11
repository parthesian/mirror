/**
 * Pointer-based and keyboard-accessible row reordering for the admin photo table.
 * Moves existing <tr> elements in place to avoid full table re-renders.
 *
 * @param {typeof globalThis} root
 */
(function attachAdminReorder(root) {
    const SVG_NS = 'http://www.w3.org/2000/svg';

    /**
     * @returns {SVGSVGElement}
     */
    function createGripIcon() {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 12 16');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '16');
        svg.setAttribute('aria-hidden', 'true');
        const points = [
            [3.5, 3],
            [8.5, 3],
            [3.5, 8],
            [8.5, 8],
            [3.5, 13],
            [8.5, 13],
        ];
        for (const [cx, cy] of points) {
            const dot = document.createElementNS(SVG_NS, 'circle');
            dot.setAttribute('cx', String(cx));
            dot.setAttribute('cy', String(cy));
            dot.setAttribute('r', '1.35');
            dot.setAttribute('fill', 'currentColor');
            svg.appendChild(dot);
        }
        return svg;
    }

    /**
     * @param {HTMLTableRowElement} row
     * @returns {string}
     */
    function readRowDate(row) {
        const input = row.querySelector('[data-field="takenAt"]');
        const raw = input instanceof HTMLInputElement ? input.value.trim() : '';
        if (!raw) {
            return '';
        }
        const photoDates = /** @type {{ normalizeCalendarDate?: (value: string) => string | null } | undefined} */ (
            /** @type {Record<string, unknown>} */ (root).PhotoDates
        );
        return photoDates?.normalizeCalendarDate?.(raw) || raw;
    }

    /**
     * @typedef {{
     *   row: HTMLTableRowElement,
     *   handle: HTMLButtonElement,
     *   pointerId: number,
     *   dateGroup: string,
     *   startNextSibling: ChildNode | null,
     *   moved: boolean
     * }} ActiveDrag
     */

    class AdminReorder {
        /**
         * @param {{
         *   tbody: HTMLTableSectionElement,
         *   tableWrap: HTMLElement | null,
         *   onOrderChange: () => void
         * }} options
         */
        constructor(options) {
            this.tbody = options.tbody;
            this.tableWrap = options.tableWrap;
            this.onOrderChange = options.onOrderChange;
            this.searchActive = false;
            /** @type {ActiveDrag | null} */
            this.activeDrag = null;
            this.bindEvents();
        }

        bindEvents() {
            this.tbody.addEventListener('click', (event) => {
                const target = event.target;
                if (!(target instanceof Element)) {
                    return;
                }
                const nudge = target.closest('[data-reorder-dir]');
                if (!(nudge instanceof HTMLButtonElement) || nudge.disabled) {
                    return;
                }
                const row = nudge.closest('tr');
                if (!(row instanceof HTMLTableRowElement)) {
                    return;
                }
                const dir = Number(nudge.dataset.reorderDir);
                if (dir === -1 || dir === 1) {
                    this.moveRow(row, dir, nudge);
                }
            });

            this.tbody.addEventListener('keydown', (event) => {
                const target = event.target;
                if (!(target instanceof Element)) {
                    return;
                }
                const handle = target.closest('[data-reorder-handle]');
                if (!(handle instanceof HTMLButtonElement) || handle.disabled) {
                    return;
                }
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
                    return;
                }
                const row = handle.closest('tr');
                if (!(row instanceof HTMLTableRowElement)) {
                    return;
                }
                event.preventDefault();
                this.moveRow(row, event.key === 'ArrowUp' ? -1 : 1, handle);
            });

            this.tbody.addEventListener('pointerdown', (event) => {
                if (event.pointerType === 'mouse' && event.button !== 0) {
                    return;
                }
                const target = event.target;
                if (!(target instanceof Element)) {
                    return;
                }
                const handle = target.closest('[data-reorder-handle]');
                if (!(handle instanceof HTMLButtonElement) || handle.disabled) {
                    return;
                }
                const row = handle.closest('tr');
                if (!(row instanceof HTMLTableRowElement)) {
                    return;
                }
                const dateGroup = row.dataset.dateGroup || '';
                if (!dateGroup) {
                    return;
                }
                event.preventDefault();
                this.startDrag(row, handle, dateGroup, event.pointerId);
            });

            document.addEventListener('pointermove', (event) => {
                if (!this.activeDrag || event.pointerId !== this.activeDrag.pointerId) {
                    return;
                }
                this.updateDrag(event.clientY);
            });

            const finish = (/** @type {PointerEvent} */ event, /** @type {boolean} */ cancelled) => {
                if (!this.activeDrag || event.pointerId !== this.activeDrag.pointerId) {
                    return;
                }
                this.endDrag(cancelled);
            };
            document.addEventListener('pointerup', (event) => finish(event, false));
            document.addEventListener('pointercancel', (event) => finish(event, true));

            document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape' && this.activeDrag) {
                    event.preventDefault();
                    this.endDrag(true);
                }
            });
        }

        /**
         * @param {{ id: string, location?: string }} photo
         * @returns {HTMLTableCellElement}
         */
        createOrderCell(photo) {
            const cell = document.createElement('td');
            cell.className = 'admin-order-cell';

            const controls = document.createElement('div');
            controls.className = 'admin-order-controls';

            const label = photo.location || photo.id;
            const handle = document.createElement('button');
            handle.type = 'button';
            handle.className = 'admin-drag-handle';
            handle.dataset.reorderHandle = photo.id;
            handle.setAttribute('aria-label', `Drag to reorder ${label} within its date`);
            handle.appendChild(createGripIcon());
            controls.appendChild(handle);

            const nudges = document.createElement('div');
            nudges.className = 'admin-order-nudges';

            const upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.className = 'admin-order-nudge';
            upBtn.dataset.reorderDir = '-1';
            upBtn.textContent = '↑';
            upBtn.setAttribute('aria-label', `Move ${label} up within its date`);
            nudges.appendChild(upBtn);

            const downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.className = 'admin-order-nudge';
            downBtn.dataset.reorderDir = '1';
            downBtn.textContent = '↓';
            downBtn.setAttribute('aria-label', `Move ${label} down within its date`);
            nudges.appendChild(downBtn);

            controls.appendChild(nudges);

            const badge = document.createElement('span');
            badge.className = 'admin-order-badge';
            badge.dataset.orderBadge = '';
            badge.textContent = '—';
            controls.appendChild(badge);

            cell.appendChild(controls);
            return cell;
        }

        /**
         * @returns {HTMLTableRowElement[]}
         */
        getRows() {
            return Array.from(this.tbody.children).filter(
                (child) => child instanceof HTMLTableRowElement,
            );
        }

        /**
         * @param {string} dateGroup
         * @returns {HTMLTableRowElement[]}
         */
        getGroupRows(dateGroup) {
            return this.getRows().filter((row) => row.dataset.dateGroup === dateGroup);
        }

        /**
         * @param {HTMLTableRowElement} row
         * @param {-1 | 1} direction
         * @param {HTMLElement} [focusTarget]
         * @returns {boolean}
         */
        moveRow(row, direction, focusTarget) {
            if (this.searchActive) {
                return false;
            }
            const dateGroup = row.dataset.dateGroup || '';
            if (!dateGroup) {
                return false;
            }
            const groupRows = this.getGroupRows(dateGroup);
            const currentIndex = groupRows.indexOf(row);
            const nextIndex = currentIndex + direction;
            if (currentIndex < 0 || nextIndex < 0 || nextIndex >= groupRows.length) {
                return false;
            }

            const sibling = groupRows[nextIndex];
            if (!sibling) {
                return false;
            }
            if (direction < 0) {
                this.tbody.insertBefore(row, sibling);
            } else {
                this.tbody.insertBefore(row, sibling.nextSibling);
            }

            this.onOrderChange();

            if (focusTarget instanceof HTMLButtonElement) {
                if (focusTarget.disabled) {
                    const fallback = row.querySelector('[data-reorder-handle]');
                    if (fallback instanceof HTMLElement) {
                        fallback.focus({ preventScroll: true });
                    }
                } else {
                    focusTarget.focus({ preventScroll: true });
                }
            }
            return true;
        }

        /**
         * @param {HTMLTableRowElement} row
         * @param {HTMLButtonElement} handle
         * @param {string} dateGroup
         * @param {number} pointerId
         */
        startDrag(row, handle, dateGroup, pointerId) {
            this.activeDrag = {
                row,
                handle,
                pointerId,
                dateGroup,
                startNextSibling: row.nextSibling,
                moved: false,
            };

            if (typeof handle.setPointerCapture === 'function') {
                try {
                    handle.setPointerCapture(pointerId);
                } catch {
                    // Synthetic pointers in automated tests do not always have active capture.
                }
            }

            this.tbody.classList.add('is-reordering-rows');
            row.classList.add('is-dragging');
            for (const member of this.getGroupRows(dateGroup)) {
                member.classList.add('is-reorder-group');
            }
        }

        /**
         * @param {number} clientY
         */
        updateDrag(clientY) {
            const drag = this.activeDrag;
            if (!drag) {
                return;
            }

            if (this.tableWrap) {
                const wrapRect = this.tableWrap.getBoundingClientRect();
                const edge = 44;
                if (clientY < wrapRect.top + edge) {
                    this.tableWrap.scrollTop -= 12;
                } else if (clientY > wrapRect.bottom - edge) {
                    this.tableWrap.scrollTop += 12;
                }
            }

            const groupRows = this.getGroupRows(drag.dateGroup);
            const currentIndex = groupRows.indexOf(drag.row);
            if (currentIndex < 0) {
                return;
            }

            for (let i = 0; i < groupRows.length; i++) {
                const candidate = groupRows[i];
                if (!candidate || candidate === drag.row) {
                    continue;
                }
                const rect = candidate.getBoundingClientRect();
                const midpoint = rect.top + rect.height / 2;
                if (i < currentIndex && clientY < midpoint) {
                    this.tbody.insertBefore(drag.row, candidate);
                    drag.moved = true;
                    this.refreshGroups({ searchActive: this.searchActive });
                    return;
                }
                if (i > currentIndex && clientY > midpoint) {
                    this.tbody.insertBefore(drag.row, candidate.nextSibling);
                    drag.moved = true;
                    this.refreshGroups({ searchActive: this.searchActive });
                    return;
                }
            }
        }

        /**
         * @param {boolean} cancelled
         */
        endDrag(cancelled) {
            const drag = this.activeDrag;
            if (!drag) {
                return;
            }
            this.activeDrag = null;

            if (
                typeof drag.handle.hasPointerCapture === 'function' &&
                drag.handle.hasPointerCapture(drag.pointerId)
            ) {
                try {
                    drag.handle.releasePointerCapture(drag.pointerId);
                } catch {
                    // Pointer capture may already have been released.
                }
            }

            if (cancelled && drag.moved) {
                this.tbody.insertBefore(drag.row, drag.startNextSibling);
            }

            drag.row.classList.remove('is-dragging');
            this.tbody.classList.remove('is-reordering-rows');
            for (const row of this.getRows()) {
                row.classList.remove('is-reorder-group');
            }

            this.onOrderChange();
        }

        /**
         * Reorder existing DOM rows chronologically by their date inputs without recreating nodes.
         * @returns {boolean} Whether any row changed position
         */
        sortRowsByDate() {
            const rows = this.getRows();
            if (rows.length < 2) {
                return false;
            }

            const photoOrder = /** @type {{
             *   sortPhotosByDate?: <T extends { id: string, takenAt: string, sortOrder: number }>(items: readonly T[]) => T[]
             * } | undefined} */ (/** @type {Record<string, unknown>} */ (root).PhotoOrder);
            const entries = rows.map((row, index) => ({
                id: row.dataset.photoId || String(index),
                takenAt: readRowDate(row),
                sortOrder: 0,
                row,
            }));
            const sorted = photoOrder?.sortPhotosByDate
                ? photoOrder.sortPhotosByDate(entries)
                : entries;

            let moved = false;
            let cursor = this.tbody.firstElementChild;
            for (const entry of sorted) {
                if (cursor === entry.row) {
                    cursor = entry.row.nextElementSibling;
                    continue;
                }
                this.tbody.insertBefore(entry.row, cursor);
                moved = true;
            }
            return moved;
        }

        /**
         * Restore DOM row order to match a known array of photo ids in place.
         * @param {string[]} photoIds
         */
        restoreRowOrder(photoIds) {
            const byId = new Map(this.getRows().map((row) => [row.dataset.photoId || '', row]));
            let cursor = this.tbody.firstElementChild;
            for (const id of photoIds) {
                const row = byId.get(id);
                if (!row) {
                    continue;
                }
                if (cursor === row) {
                    cursor = row.nextElementSibling;
                    continue;
                }
                this.tbody.insertBefore(row, cursor);
            }
        }

        /**
         * Update same-day badges, visual date dividers, and control enabled states in place.
         * @param {{ searchActive?: boolean }} [options]
         */
        refreshGroups(options = {}) {
            this.searchActive = Boolean(options.searchActive);
            const rows = this.getRows();
            const photoOrder = /** @type {{
             *   dateGroupPositions?: (items: Array<{ takenAt: string }>) => Array<{ date: string, index: number, size: number }>
             * } | undefined} */ (/** @type {Record<string, unknown>} */ (root).PhotoOrder);

            const descriptors = rows.map((row) => ({ takenAt: readRowDate(row) }));
            const positions = photoOrder?.dateGroupPositions
                ? photoOrder.dateGroupPositions(descriptors)
                : descriptors.map((item) => ({ date: item.takenAt, index: 0, size: 1 }));

            let previousDate = '';
            rows.forEach((row, rowIndex) => {
                const pos = positions[rowIndex] || { date: '', index: 0, size: 1 };
                const isMulti = pos.size > 1;
                const canReorder = isMulti && !this.searchActive;

                row.dataset.dateGroup = pos.date;
                row.classList.toggle('is-same-day-group', isMulti);
                row.classList.toggle('is-date-group-start', rowIndex > 0 && pos.date !== previousDate);
                previousDate = pos.date;

                const cell = row.querySelector('.admin-order-cell');
                cell?.classList.toggle('is-single-day', !isMulti);

                const handle = row.querySelector('[data-reorder-handle]');
                const upBtn = row.querySelector('[data-reorder-dir="-1"]');
                const downBtn = row.querySelector('[data-reorder-dir="1"]');
                const badge = row.querySelector('[data-order-badge]');

                const disabledTitle = this.searchActive
                    ? 'Clear search to reorder photos'
                    : 'Single photo on this date — change the date to move across days';

                if (handle instanceof HTMLButtonElement) {
                    handle.disabled = !canReorder;
                    handle.title = canReorder ? 'Drag or press ↑/↓ to reorder within this date' : disabledTitle;
                }
                if (upBtn instanceof HTMLButtonElement) {
                    upBtn.disabled = !canReorder || pos.index === 0;
                    upBtn.title = canReorder ? 'Move up within this date' : disabledTitle;
                }
                if (downBtn instanceof HTMLButtonElement) {
                    downBtn.disabled = !canReorder || pos.index >= pos.size - 1;
                    downBtn.title = canReorder ? 'Move down within this date' : disabledTitle;
                }
                if (badge instanceof HTMLElement) {
                    badge.textContent = isMulti ? `${pos.index + 1}/${pos.size}` : '—';
                }
            });
        }
    }

    if (root) {
        Object.assign(root, { AdminReorder });
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = AdminReorder;
    }
})(globalThis);
