/**
 * Prototype control: compares the photo styles inside the viewer.
 * ?swipe=<style> starts on one, ?picker=0 leaves the control out.
 */
const StylePicker = {
    mount(modal) {
        if (new URLSearchParams(window.location.search).get('picker') === '0') return;
        const bar = document.createElement('div');
        bar.id = 'style-picker';
        bar.className = 'style-picker';
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', 'Photo transition');

        const buttons = window.PhotoStyles.NAMES.map((name) => StylePicker.button(name, () => {
            modal.setStyle(name);
            StylePicker.remember('swipe', name);
            sync();
        }));
        const sync = () => buttons.forEach((button) => {
            button.setAttribute('aria-pressed', String(button.textContent === modal.styleName));
        });
        const hide = StylePicker.button('\u00d7', () => {
            bar.remove();
            StylePicker.remember('picker', '0');
            modal.onViewportChange();
        });
        hide.setAttribute('aria-label', 'Hide the style picker');

        bar.append(...buttons, hide);
        modal.modal.after(bar);
        sync();
    },

    button(label, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    },

    remember(key, value) {
        const url = new URL(window.location.href);
        url.searchParams.set(key, value);
        window.history.replaceState(window.history.state, '', url);
    }
};

window.StylePicker = StylePicker;
