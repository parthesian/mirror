/**
 * Prototype control: compares the options inside the viewer.
 * ?swipe=, ?globe= and ?rest= start on one of each, ?picker=0 leaves it out.
 */
const StylePicker = {
    mount(modal, horizon) {
        if (new URLSearchParams(window.location.search).get('picker') === '0') return;
        const groups = [
            {
                key: 'swipe',
                title: 'Swipe',
                choices: Object.fromEntries(window.PhotoStyles.NAMES.map((name) => [name, name])),
                read: () => modal.styleName,
                write: (name) => modal.setStyle(name)
            },
            {
                key: 'globe',
                title: 'Swipe up',
                choices: { under: 'globe under photo', pin: 'photo on globe' },
                read: () => horizon.options.globe,
                write: (globe) => horizon.configure({ globe })
            },
            {
                key: 'rest',
                title: 'At rest',
                choices: { hidden: 'hidden', horizon: 'horizon' },
                read: () => horizon.options.rest,
                write: (rest) => horizon.configure({ rest })
            }
        ];

        const picker = document.createElement('div');
        picker.id = 'style-picker';
        picker.className = 'style-picker';
        const panel = document.createElement('div');
        panel.id = 'style-picker-panel';
        panel.className = 'style-picker-panel';
        panel.append(...groups.map(StylePicker.row));

        const bar = document.createElement('div');
        bar.className = 'style-picker-bar';
        const toggle = StylePicker.button('options');
        toggle.setAttribute('aria-controls', panel.id);
        const open = (shown) => {
            panel.hidden = !shown;
            toggle.setAttribute('aria-expanded', String(shown));
        };
        toggle.addEventListener('click', () => open(panel.hidden));
        const hide = StylePicker.button('\u00d7');
        hide.setAttribute('aria-label', 'Hide the options');
        hide.addEventListener('click', () => {
            picker.remove();
            StylePicker.remember('picker', '0');
            modal.onViewportChange();
        });
        bar.append(toggle, hide);

        document.addEventListener('click', (event) => {
            if (panel.hidden || horizon.stage > 0 || picker.contains(event.target)) return;
            event.stopPropagation();
            open(false);
        }, true);
        picker.append(panel, bar);
        modal.modal.after(picker);
        open(false);
    },

    row({ key, title, choices, read, write }) {
        const row = document.createElement('div');
        row.className = 'style-picker-row';
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', title);
        const heading = document.createElement('span');
        heading.textContent = title;
        const buttons = Object.entries(choices).map(([value, label]) => {
            const button = StylePicker.button(label);
            button.dataset.value = value;
            button.addEventListener('click', () => {
                write(value);
                StylePicker.remember(key, value);
                sync();
            });
            return button;
        });
        const sync = () => buttons.forEach((button) => {
            button.setAttribute('aria-pressed', String(button.dataset.value === read()));
        });
        sync();
        const options = document.createElement('div');
        options.append(...buttons);
        row.append(heading, options);
        return row;
    },

    button(label) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        return button;
    },

    remember(key, value) {
        const url = new URL(window.location.href);
        url.searchParams.set(key, value);
        window.history.replaceState(window.history.state, '', url);
    }
};

window.StylePicker = StylePicker;
