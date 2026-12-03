// Renders promo videos frame by frame: node render.cjs [videoNumbers...] [--fps 30] [--out dir]
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const args = process.argv.slice(2);
const fps = args.includes('--fps') ? +args[args.indexOf('--fps') + 1] : 30;
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(__dirname, 'videos');
const work = process.env.PROMO_WORK || path.join(require('os').tmpdir(), 'promo-frames');
const nums = args.filter((a, i) => /^\d+$/.test(a) && !['--fps', '--out'].includes(args[i - 1])).map(Number);
const list = nums.length ? nums : [1,2,3,4,5,6,7,8,9,10];
(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  for (const n of list) {
    const page = await browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
    await page.goto('file://' + path.join(__dirname, 'promo.html'));
    const { dur, name } = await page.evaluate(n => window.setup(n), n);
    await page.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
    const dir = path.join(work, String(n)); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const frames = Math.round(dur * fps);
    for (let f = 0; f < frames; f++) {
      await page.evaluate(t => window.render(t), f / fps);
      await page.screenshot({ path: path.join(dir, String(f).padStart(5, '0') + '.jpg'), type: 'jpeg', quality: 92 });
    }
    await page.close();
    const music = path.join(work, `music-${n}.wav`);
    execFileSync('python3', [path.join(__dirname, 'music.py'), music, String(dur), String(n)]);
    const file = path.join(outDir, `${String(n).padStart(2, '0')}-${name}.mp4`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', path.join(dir, '%05d.jpg'), '-i', music,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-t', String(dur), '-movflags', '+faststart', file]);
    console.log('done', file);
  }
  await browser.close();
})();
