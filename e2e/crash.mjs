import { ensureServer, launch, newPage, Findings, enterMode, pickInSettings, exists } from './lib.mjs';
const server = await ensureServer();
const f = new Findings();
const { browser, context } = await launch();
const page = await newPage(context, f, 'crash');
page.on('crash', () => console.log('PAGE CRASHED'));
await enterMode(page, '0000');
await pickInSettings(page, process.argv[2]);
await page.waitForSelector('.begin'); await page.click('.begin');
for (let i = 0; i < 20; i += 1) { await page.waitForTimeout(500).catch((e) => { console.log('wait failed', e.message); }); console.log(i, await page.evaluate(() => document.body.innerText.slice(0, 80).replace(/\n/g, ' ')).catch((e) => 'eval failed ' + e.message)); }
console.log(f.list);
await browser.close(); server.stop();
