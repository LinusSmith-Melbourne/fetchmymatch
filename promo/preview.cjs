// Contact sheet of stills: node preview.cjs <video> <t1> <t2> ... -> prints file paths
const { chromium } = require('playwright'); const path = require('path');
(async () => { const [n, ...ts] = process.argv.slice(2); const b = await chromium.launch();
  const page = await b.newPage({ viewport: { width: 540, height: 960 } });
  page.on('pageerror', e => console.log('ERR', e.message));
  await page.goto('file://' + path.join(__dirname, 'promo.html')); await page.evaluate(n => window.setup(n), +n);
  for (const t of ts) { await page.evaluate(t => window.render(t), +t); const f = path.join(process.env.OUT || '.', `p${n}-${t}.png`); await page.screenshot({ path: f }); console.log(f); }
  await b.close(); })();
