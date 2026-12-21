import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (relativePath: string) => readFileSync(path.join(repoRoot, relativePath), 'utf8');

describe('default exposure', () => {
    it('falls back to +1 in the gallery markup, dial, and first-paint styles', () => {
        const html = read('index.html');
        const dial = read('js/exposureDial.js');
        const css = read('styles.css');

        expect(html).toContain('<body class="exposure-1">');
        expect(html).toContain("localStorage.getItem('mirror-exposure')");
        expect(html).not.toContain('<body class="exposure--1">');

        expect(dial).toContain('const DEFAULT_EXPOSURE = 1;');
        expect(dial).toContain('this.currentExposure = DEFAULT_EXPOSURE;');
        expect(dial).toContain('this.setExposure(DEFAULT_EXPOSURE);');
        expect(dial).toContain("localStorage.getItem('mirror-exposure')");

        expect(css).toContain('background-color: #ffffff;');
        expect(css).toContain('background: var(--bg, #ffffff);');
        expect(css).toContain('color: var(--ink, #000000);');
        expect(css).not.toContain('var(--bg, #000000)');
        expect(css).not.toContain('var(--ink, #ffffff)');
    });
});
