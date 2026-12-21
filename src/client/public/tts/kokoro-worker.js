/* 浏览器本地配音 Worker：sherpa-onnx wasm + Kokoro 中文模型
 * 运行时与模型文件由 scripts/fetch-tts.mjs 下载到同目录，清单见 manifest.json
 * 消息：{type:'init', base} → progress* → ready | error
 *      {type:'generate', id, text, sid, speed} → result | error
 * 运行时随包的预加载数据是英文示例模型，这里返回空包跳过下载，再把 Kokoro 写进虚拟文件系统 */

'use strict';

const CACHE_NAME = 'ifixai-tts-v1';
const MODEL_DIR = '/kokoro';

let tts = null;
let initPromise = null;

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

// 优先从 Cache Storage 读取；未命中时下载并写入缓存。逐块回报进度
const fetchFile = async (url, size, onBytes) => {
  let cache = null;
  try {
    cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) {
      const buf = new Uint8Array(await hit.arrayBuffer());
      onBytes(buf.length);
      return { data: buf, cached: true };
    }
  } catch (e) {
    cache = null; // 隐私模式等场景 Cache Storage 不可用，直接下载
  }
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`下载失败（${res.status}）：${url}`);
  const reader = res.body.getReader();
  const data = new Uint8Array(size || Number(res.headers.get('content-length')) || 0);
  const chunks = [];
  let loaded = 0;
  for (; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.length <= data.length) data.set(value, loaded);
    else chunks.push(value);
    loaded += value.length;
    onBytes(value.length);
  }
  let out = data;
  if (loaded !== data.length) {
    // 清单里的大小与实际不符时，按实际收到的字节重新拼接
    out = new Uint8Array(loaded);
    let pos = 0;
    const head = data.subarray(0, Math.min(data.length, loaded));
    out.set(head, 0);
    pos = head.length;
    for (const c of chunks) {
      out.set(c, pos);
      pos += c.length;
    }
  }
  if (cache) {
    try {
      await cache.put(url, new Response(out.slice().buffer, { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch (e) {
      // 存储空间不足时不缓存，下次重新下载
    }
  }
  return { data: out, cached: false };
};

const loadRuntime = (base, runtime, wasmBinary) =>
  new Promise((resolve, reject) => {
    const hashOf = Object.fromEntries(runtime.map((f) => [f.name, f.hash]));
    self.Module = {
      wasmBinary: wasmBinary || undefined, // 已从缓存取到时直接交给运行时，避免重复下载
      locateFile: (path) => `${base}runtime/${path}${hashOf[path] ? `?v=${hashOf[path]}` : ''}`,
      getPreloadedPackage: () => new ArrayBuffer(0),
      setStatus: () => { },
      // 引擎日志转发到页面，Worker 自己的 console 在多数调试工具里看不到
      print: (text) => {
        if (self.__ttsDebug) post({ type: 'log', level: 'info', text: String(text) });
      },
      printErr: (text) => {
        if (self.__ttsDebug || /error|fail|not exist|invalid/i.test(String(text))) post({ type: 'log', level: 'warn', text: String(text) });
      },
      onRuntimeInitialized: () => resolve(self.Module),
      onAbort: (what) => reject(new Error(`语音引擎加载失败：${what}`)),
    };
    try {
      importScripts(`${base}runtime/sherpa-onnx-wasm-main-tts.js?v=${hashOf['sherpa-onnx-wasm-main-tts.js'] || ''}`);
      importScripts(`${base}runtime/sherpa-onnx-tts.js?v=${hashOf['sherpa-onnx-tts.js'] || ''}`);
    } catch (e) {
      reject(new Error(`语音引擎脚本加载失败：${e && e.message ? e.message : e}`));
    }
  });

const init = async (base) => {
  const res = await fetch(`${base}manifest.json`, { cache: 'no-cache' });
  const missing = !res.ok || /text\/html/i.test(res.headers.get('content-type') || '');
  if (missing) throw new Error('未找到配音模型，请先在项目根目录运行 npm run tts:fetch 下载模型');
  const manifest = await res.json();
  const total = [...manifest.runtime, ...manifest.files].reduce((s, f) => s + f.size, 0);
  let loaded = 0;
  let lastPost = 0;
  const onBytes = (n) => {
    loaded += n;
    const now = Date.now();
    if (now - lastPost > 120 || loaded >= total) {
      lastPost = now;
      post({ type: 'progress', phase: 'download', loaded, total });
    }
  };

  // wasm 本身由运行时加载，这里先按缓存逻辑取一遍，计入进度
  const wasmMeta = manifest.runtime.find((f) => f.name.endsWith('.wasm'));
  const runtimeRest = manifest.runtime.filter((f) => f !== wasmMeta);
  runtimeRest.forEach((f) => onBytes(f.size));
  let wasmBinary = null;
  if (wasmMeta) {
    wasmBinary = (await fetchFile(`${base}runtime/${wasmMeta.name}?v=${wasmMeta.hash}`, wasmMeta.size, onBytes)).data;
  }

  const files = [];
  for (const f of manifest.files) {
    const { data } = await fetchFile(`${base}${manifest.id}/${f.name}?v=${f.hash}`, f.size, onBytes);
    files.push({ name: f.name, data });
  }

  post({ type: 'progress', phase: 'init', loaded: total, total });
  const Module = await loadRuntime(base, manifest.runtime, wasmBinary);

  Module.FS_createPath('/', MODEL_DIR.slice(1), true, true);
  for (const f of files) Module.FS_createDataFile(MODEL_DIR, f.name, f.data, true, false, true);

  const p = (name) => `${MODEL_DIR}/${name}`;
  const config = {
    offlineTtsModelConfig: {
      offlineTtsKokoroModelConfig: {
        model: p('model.int8.onnx'),
        voices: p('voices.bin'),
        tokens: p('tokens.txt'),
        dataDir: '',
        lengthScale: 1.0,
        lexicon: `${p('lexicon-us-en.txt')},${p('lexicon-zh.txt')}`,
        lang: '',
      },
      numThreads: 1,
      debug: self.__ttsDebug ? 1 : 0,
      provider: 'cpu',
    },
    ruleFsts: `${p('phone-zh.fst')},${p('date-zh.fst')},${p('number-zh.fst')}`,
    ruleFars: '',
    maxNumSentences: 1,
  };
  // createOfflineTts 由 sherpa-onnx-tts.js 定义在 Worker 全局作用域
  tts = self.createOfflineTts(Module, config);

  // 模型已读入引擎，释放虚拟文件系统里的副本
  for (const name of ['model.int8.onnx', 'voices.bin']) {
    try {
      Module.FS_unlink(p(name));
    } catch (e) {
      // 忽略：释放失败只多占内存
    }
  }

  return {
    sampleRate: tts.sampleRate,
    numSpeakers: tts.numSpeakers,
    voices: manifest.voices,
  };
};

self.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'init') {
    self.__ttsDebug = !!msg.debug;
    if (!initPromise) initPromise = init(msg.base);
    try {
      const info = await initPromise;
      post({ type: 'ready', ...info });
    } catch (err) {
      initPromise = null;
      post({ type: 'error', id: null, message: err && err.message ? err.message : String(err) });
    }
    return;
  }
  if (msg.type === 'generate') {
    if (!tts) {
      post({ type: 'error', id: msg.id, message: '语音引擎尚未就绪' });
      return;
    }
    try {
      const started = Date.now();
      const audio = tts.generate({ text: msg.text, sid: msg.sid || 0, speed: msg.speed || 1.0 });
      const samples = audio.samples;
      post({ type: 'result', id: msg.id, samples, sampleRate: audio.sampleRate || tts.sampleRate, elapsedMs: Date.now() - started }, [samples.buffer]);
    } catch (err) {
      post({ type: 'error', id: msg.id, message: `合成失败：${err && err.message ? err.message : err}` });
    }
  }
};
