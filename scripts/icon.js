'use strict';
// Rasterises build/icon.svg; electron-builder derives .icns and .ico from the PNG.
const { chromium } = require('playwright-core');
const fs = require('node:fs');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME }), p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
  await p.setContent(`<style>body{margin:0;background:transparent}svg{display:block;width:1024px}</style>${fs.readFileSync('build/icon.svg', 'utf8')}`);
  await p.screenshot({ path: 'build/icon.png', omitBackground: true }); await b.close();
})();
