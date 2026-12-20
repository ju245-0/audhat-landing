import { ensureServer, launch, newPage, Findings, enterMode, pickInSettings } from './lib.mjs';
const server = await ensureServer(); const f = new Findings();
const { browser, context } = await launch(); const page = await newPage(context, f, 'peek');
await enterMode(page, '0000'); await pickInSettings(page, process.argv[2]);
await page.waitForTimeout(3000);
console.log(await page.evaluate(() => document.body.innerText.slice(0, 300)));
console.log(f.list); await browser.close(); server.stop();
