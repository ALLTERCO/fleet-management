import assert from 'node:assert/strict';
import {mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {chromium, expect} from '@playwright/test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const page = pathToFileURL(
    path.join(root, 'docs/generated/product-guide.html')
).href;
const evidence = path.resolve(
    process.env.GUIDE_EVIDENCE_DIR ??
        path.join(root, 'report/ci/product-guide-browser')
);
mkdirSync(evidence, {recursive: true});

// Questions a reader should be able to answer, and the chapter that answers each.
const questions = [
    ['waiting room', 'page-connect-and-monitor-devices'],
    ['location group tag', 'page-organize-equipment'],
    ['backup contains', 'page-device-backups'],
    ['proves an update succeeded', 'page-firmware-updates'],
    ['KNX controller', 'page-device-settings-and-integrations']
];

const browser = await chromium.launch();
const checks = [];
const errors = [];
const external = [];
try {
    const tab = await browser.newPage({viewport: {width: 1280, height: 900}});
    tab.on('pageerror', (error) => errors.push(error.message));
    tab.on('request', (request) => {
        if (/^https?:/.test(request.url())) external.push(request.url());
    });
    await tab.goto(page);
    await expect(tab.locator('.chapter:visible')).toHaveCount(1);
    await expect(tab.locator('#page-readme')).toBeVisible();
    await tab.screenshot({path: path.join(evidence, 'desktop-start.png')});
    checks.push('opens from file:// with one chapter visible');

    await tab
        .getByRole('link', {name: 'Understand Fleet Manager'})
        .first()
        .click();
    await expect(tab.locator('#page-understand-fleet-manager')).toBeVisible();
    await expect(tab.locator('#page-readme')).toBeHidden();
    await expect(
        tab.locator('#page-understand-fleet-manager img[alt^="Diagram"]')
    ).toBeVisible();
    await tab.screenshot({
        path: path.join(evidence, 'desktop-understand.png'),
        fullPage: false
    });
    checks.push('sidebar navigation switches chapters; diagram inlined');

    await tab.goto(
        `${page}#page-alerts-and-notifications--how-a-device-offline-alert-works`
    );
    await expect(tab.locator('#page-alerts-and-notifications')).toBeVisible();
    checks.push('direct section links open the right chapter');

    for (const [query, chapter] of questions) {
        await tab.fill('#guide-search', query);
        const hits = tab.locator('#search-results a');
        await expect(hits.first()).toBeVisible();
        const hrefs = await hits.evaluateAll((links) =>
            links.map((link) => link.getAttribute('href'))
        );
        assert.ok(
            hrefs.some((href) => href.startsWith(`#${chapter}`)),
            `search "${query}" should find ${chapter}`
        );
    }
    await tab.fill('#guide-search', 'zzzz-no-such-word');
    await expect(tab.locator('#search-results')).toContainText('No results');
    await tab.fill('#guide-search', '');
    await expect(tab.locator('#search-results')).toBeHidden();
    checks.push(
        'search finds the chapter for each reader question; empty state'
    );

    await tab.goto(page);
    await tab.keyboard.press('Tab');
    await expect(
        tab.getByRole('link', {name: 'Skip to content'})
    ).toBeFocused();
    await tab.keyboard.press('Enter');
    checks.push('skip link is first in tab order');

    for (const width of [390, 768]) {
        await tab.setViewportSize({width, height: 844});
        for (const id of [
            'page-understand-fleet-manager',
            'page-organize-equipment',
            'page-run-the-server'
        ]) {
            await tab.goto(`${page}#${id}`);
            const overflow = await tab.evaluate(
                () => document.documentElement.scrollWidth - window.innerWidth
            );
            assert.ok(
                overflow <= 1,
                `${id} overflows by ${overflow}px at ${width}px`
            );
        }
    }
    await tab.setViewportSize({width: 390, height: 844});
    await tab.goto(`${page}#page-organize-equipment`);
    await expect(tab.locator('.sidebar details')).not.toHaveAttribute(
        'open',
        ''
    );
    await tab.screenshot({path: path.join(evidence, 'mobile-organize.png')});
    await tab.goto(`${page}#page-organize-equipment--location-types`);
    await tab.screenshot({path: path.join(evidence, 'mobile-table.png')});
    checks.push('no horizontal page scroll at 390px and 768px');

    await tab.emulateMedia({colorScheme: 'dark'});
    await tab.setViewportSize({width: 1280, height: 900});
    await tab.goto(`${page}#page-device-settings-and-integrations`);
    await tab.screenshot({
        path: path.join(evidence, 'desktop-dark-settings.png')
    });
    await tab.emulateMedia({media: 'print', colorScheme: 'light'});
    await tab.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
    await expect(tab.locator('.chapter:visible')).toHaveCount(
        await tab.locator('.chapter').count()
    );
    await tab.pdf({path: path.join(evidence, 'guide.pdf')});
    checks.push('print shows every chapter; PDF written');

    assert.deepEqual(errors, [], 'no JavaScript errors');
    assert.deepEqual(external, [], 'no network requests');
    checks.push('no JavaScript errors and no network requests');
} finally {
    await browser.close();
}
writeFileSync(
    path.join(evidence, 'browser.json'),
    `${JSON.stringify({passed: true, browser: 'chromium', checks}, null, 2)}\n`
);
console.log(`Product guide browser check passed: ${checks.length} checks.`);
