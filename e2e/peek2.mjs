import { ensureServer, launch, newPage, Findings, enterMode, pickInSettings } from './lib.mjs';
const server = await ensureServer(); const f = new Findings();
const { browser, context } = await launch(); const page = await newPage(context, f, 'peek');
page.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 300)));
await enterMode(page, '0000');
await pickInSettings(page, process.argv[2], { blocks: Number(process.argv[3] ?? 1), items: Number(process.argv[4] ?? 1) });
for (let i = 0; i < 6; i += 1) { await page.waitForTimeout(700); console.log(i, await page.evaluate(() => document.body.innerText.replace(/\n/g, ' ').slice(0, 160))); }
console.log(f.list);
await browser.close(); server.stop();
