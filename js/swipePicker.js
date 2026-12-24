/**
 * Pill for comparing the ?swipe= prototypes on a phone. It lives outside the
 * modal, so a tap on it never reads as a dismiss or a swipe. ?picker=0 leaves
 * it out.
 */
class SwipePicker {
    static mount(modal) {
        if (new URLSearchParams(window.location.search).get('picker') === '0') return;
        new SwipePicker(modal);
    }

    constructor(modal) {
        this.modal = modal;
        this.root = document.createElement('div');
        this.root.className = 'swipe-picker';
        this.root.setAttribute('role', 'group');
        this.root.setAttribute('aria-label', 'Swipe transition');
        this.buttons = SwipeTransitionModal.VARIANTS.map((name) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = name;
            button.dataset.swipe = name;
            button.addEventListener('click', () => this.select(name));
            this.root.appendChild(button);
            return button;
        });
        // The modal swallows Enter and Space at the document.
        this.root.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        });
        // Closing the photo steps back to a history entry with the old URL.
        window.addEventListener('popstate', () => this.syncUrl());
        modal.modal.after(this.root);
        this.syncButtons();
    }

    select(name) {
        this.modal.setSwipeVariant(name);
        this.syncButtons();
        this.syncUrl();
    }

    syncButtons() {
        for (const button of this.buttons) {
            button.setAttribute('aria-pressed', String(button.dataset.swipe === this.modal.swipeVariant));
        }
    }

    syncUrl() {
        const url = new URL(window.location.href);
        if (SwipeTransitionModal.variantFrom(url.search) === this.modal.swipeVariant) return;
        url.searchParams.set('swipe', this.modal.swipeVariant);
        window.history.replaceState(window.history.state, '', url);
    }
}

window.SwipePicker = SwipePicker;
