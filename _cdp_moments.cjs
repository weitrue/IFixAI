const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const WebSocket = require('ws');

const PORT = 9351;
const tmp = os.tmpdir();
const edge = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find(fs.existsSync);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra) => {
  console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (extra ? '  ' + JSON.stringify(extra) : ''));
  ok ? pass++ : fail++;
};

const makePng = (file) => {
  const w = 900, h = 600;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x / w) * 255; raw[o + 1] = (y / h) * 255; raw[o + 2] = 160;
    }
  }
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
};

(async () => {
  const imgPath = path.join(tmp, 'moments_test.png');
  makePng(imgPath);

  const proc = spawn(edge, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(tmp, 'edge_cdpM')}`, '--window-size=1500,1000', 'about:blank'], { stdio: 'ignore' });
  let targets = [];
  for (let i = 0; i < 40; i++) {
    try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); if (targets.some((t) => t.type === 'page')) break; } catch { }
    await sleep(250);
  }
  const page = targets.find((t) => t.type === 'page');
  console.log('page', !!page);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r));
  let id = 0;
  const pending = new Map();
  ws.on('message', (m) => { const d = JSON.parse(m); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id;
    pending.set(i, res);
    setTimeout(() => { if (pending.has(i)) { pending.delete(i); console.log('TIMEOUT', method); res({ result: { result: {}, root: {}, nodeIds: [] } }); } }, 10000);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };
  const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(tmp, name), Buffer.from(r.result.data, 'base64')); console.log('SHOT ' + name); };

  await send('Page.enable');
  await send('DOM.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3000/?tool=image-processor&mode=split' });
  await sleep(3000);

  const doc = await send('DOM.getDocument');
  const inputs = await send('DOM.querySelectorAll', { nodeId: doc.result.root.nodeId, selector: 'input[type=file]' });
  console.log('file inputs', inputs.result.nodeIds.length);
  let uploaded = false;
  for (const nid of inputs.result.nodeIds) {
    await send('DOM.setFileInputFiles', { nodeId: nid, files: [imgPath] });
    await sleep(1000);
    if (await ev(`!!document.querySelector('.wb-stage')`)) { uploaded = true; break; }
  }
  check('upload enters split workbench', uploaded);
  await sleep(600);

  const clickText = (sel, text) => ev(`(()=>{const b=[...document.querySelectorAll('${sel}')].find(x=>x.textContent.trim().startsWith('${text}'));if(b){b.click();return true}return false})()`);
  const info = () => ev(`(()=>{const g=document.querySelector('.moments-grid');const tip=document.querySelector('.moments-tip');return{has:!!document.querySelector('.moments'),cells:document.querySelectorAll('.moments-cell').length,cols:g?getComputedStyle(g).gridTemplateColumns.split(' ').length:0,tipClass:tip?tip.className:'',tip:tip?tip.textContent:'',loaded:[...document.querySelectorAll('.moments-cell img')].every(i=>i.complete&&i.naturalWidth>0)}})()`);

  check('moments option exists', await clickText('.wb-toolbar button', '朋友圈'));
  await sleep(800);
  let r = await info();
  check('9-grid: 9 cells, 3 cols, ok tip, images loaded', r.has && r.cells === 9 && r.cols === 3 && r.tipClass.includes('ok') && r.loaded, r);
  check('whole canvas unmounted in moments view', await ev(`!document.querySelector('.split-canvas')`));
  await shot('mm1_nine.png');

  await clickText('.preset-card', '四宫格');
  await sleep(800);
  r = await info();
  check('4-grid: 4 cells, 2 cols, ok', r.cells === 4 && r.cols === 2 && r.tipClass.includes('ok'), r);
  const gw = await ev(`(()=>{const c=document.querySelector('.moments-cell').getBoundingClientRect();return{w:c.width,h:c.height}})()`);
  check('4-grid cells are square', Math.abs(gw.w - gw.h) < 1.5, gw);
  await shot('mm2_four.png');

  await clickText('.preset-card', '纵向三连');
  await sleep(800);
  r = await info();
  check('1x3: 3 cells in 3 cols, mismatch warning', r.cells === 3 && r.cols === 3 && r.tipClass.includes('warn') && r.tip.includes('错位'), r);

  await clickText('.preset-card', '十二宫格');
  await sleep(800);
  r = await info();
  check('12-grid: only 9 shown, extra 3 notice', r.cells === 9 && r.tip.includes('另发') && r.tip.includes('3 张'), r);
  await shot('mm3_twelve.png');

  await clickText('.preset-card', '六宫格');
  await sleep(800);
  r = await info();
  check('6-grid 3x2: 6 cells ok', r.cells === 6 && r.cols === 3 && r.tipClass.includes('ok'), r);

  await clickText('.wb-toolbar button', '切片');
  await sleep(500);
  check('back to tiles view', await ev(`!!document.querySelector('.tile-board') && !document.querySelector('.moments')`));
  await clickText('.wb-toolbar button', '整图');
  await sleep(600);
  check('back to whole view', await ev(`!!document.querySelector('.split-canvas') && document.querySelector('.split-canvas').width>0`));

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await sleep(600);
  await clickText('.wb-toolbar button', '朋友圈');
  await sleep(700);
  const ov = await ev(`({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth,mw:document.querySelector('.moments').getBoundingClientRect().width})`);
  check('narrow: moments card does not overflow', ov.sw <= ov.cw + 1 && ov.mw <= ov.cw, ov);
  await shot('mm4_narrow.png');

  console.log(`\n${pass}/${pass + fail} passed`);
  ws.close();
  proc.kill();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
