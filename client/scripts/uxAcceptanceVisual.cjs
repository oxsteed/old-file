// Shared synthetic visual acceptance helpers. Do not use with live data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dir = '/tmp/oxsteed-nonfood-ux-acceptance';
fs.mkdirSync(dir, { recursive: true });

async function verifyLayout(page, name, { large = false, screenshot = true } = {}) {
  if (large) await page.addStyleTag({ content: 'html {font-size:20px} body {font-size:20px}' });
  await page.evaluate(() => document.fonts.ready);
  const layout = await page.evaluate(() => ({
    viewport: innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    offenders: [...document.querySelectorAll('main *, [class*="experience"] *')]
      .filter(element => {
        const rect = element.getBoundingClientRect();
        return rect.width && (rect.left < -1 || rect.right > innerWidth + 1)
          && !element.closest('[role=region], [class*="table-wrap"], [class*="overflow-x-auto"]');
      })
      .slice(0, 8).map(element => ({ tag: element.tagName, cls: String(element.className) })),
  }));
  if (screenshot) await page.screenshot({ path: path.join(dir, name + '.png'), fullPage: true });
  assert.ok(layout.scrollWidth <= layout.viewport + 1, name + ': ' + JSON.stringify(layout));
}
module.exports = { verifyLayout, dir };
