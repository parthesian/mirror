import { expect, test } from '@playwright/test';

test('a fresh session opens at +1 and saved exposure values still win', async ({ page }) => {
    await page.goto('/?mock=1');
    await expect(page.locator('body')).toHaveClass(/exposure-1/);
    await expect(page.locator('body')).not.toHaveClass(/exposure--1/);
    await expect.poll(() => page.evaluate('window.exposureDial.getExposure()')).toBe(1);
    expect(await page.evaluate('localStorage.getItem("mirror-exposure")')).toBe('1');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');

    await page.evaluate('window.exposureDial.setExposure(-1)');
    await expect(page.locator('body')).toHaveClass(/exposure--1/);
    await page.reload();
    await expect.poll(() => page.evaluate('window.exposureDial.getExposure()')).toBe(-1);
    await expect(page.locator('body')).toHaveClass(/exposure--1/);

    await page.evaluate('window.exposureDial.setExposure(0)');
    await page.reload();
    await expect.poll(() => page.evaluate('window.exposureDial.getExposure()')).toBe(0);
    await expect(page.locator('body')).toHaveClass(/exposure-0/);

    await page.evaluate('window.exposureDial.setExposure(1)');
    await page.reload();
    await expect.poll(() => page.evaluate('window.exposureDial.getExposure()')).toBe(1);
    await expect(page.locator('body')).toHaveClass(/exposure-1/);
});
