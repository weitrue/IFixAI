// 下载浏览器本地配音所需的文件到 src/client/public/tts（不进 git）
// 用法：npm run tts:fetch                     从 GitHub 下载
//      npm run tts:fetch -- --from <目录>      复用已下载的两个 .tar.bz2
//      TTS_MIRROR=https://ghfast.top/ npm run tts:fetch   GitHub 访问慢时加镜像前缀
// 运行时：sherpa-onnx 官方 wasm（与模型无关，运行时把 Kokoro 写进虚拟文件系统）
// 模型：Kokoro multi-lang v1.1（int8，中英文），音色只保留下面列出的中文音色以减小体积

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHERPA_VERSION = '2.0.4';
const RUNTIME_PKG = `sherpa-onnx-wasm-simd-${SHERPA_VERSION}-vits-piper-en_US-libritts_r-medium`;
const MODEL_PKG = 'kokoro-int8-multi-lang-v1_1';
const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';
const MODEL_ID = 'kokoro-zh-v1_1';

// 模型元数据固定 103 个音色，引擎会校验 voices.bin 大小，不能裁剪；sid 0~2 为英文音色，界面只列中文音色
// sid 与音色名对应关系见 https://k2-fsa.github.io/sherpa/onnx/tts/all/Chinese-English/kokoro-multi-lang-v1_1.html
const VOICE_BYTES = 510 * 256 * 4; // 每个音色的风格向量 510×1×256 float32
const TOTAL_VOICES = 103;
const FIRST_ZH_FEMALE = 3;
const FIRST_ZH_MALE = 58;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'src/client/public/tts');
const args = process.argv.slice(2);
const fromIndex = args.indexOf('--from');
const fromDir = fromIndex >= 0 ? resolve(args[fromIndex + 1] ?? '') : null;
const mirror = process.env.TTS_MIRROR ?? '';

const log = (msg) => console.log(`[tts] ${msg}`);

const download = async (url, dest) => {
  log(`下载 ${url}`);
  const res = await fetch(mirror + url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`下载失败 ${res.status}: ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks = [];
  let loaded = 0;
  let last = 0;
  for await (const chunk of res.body) {
    chunks.push(chunk);
    loaded += chunk.length;
    if (total && loaded - last > total / 20) {
      last = loaded;
      process.stdout.write(`\r[tts]   ${((loaded / total) * 100).toFixed(0)}%`);
    }
  }
  process.stdout.write('\n');
  writeFileSync(dest, Buffer.concat(chunks));
};

const obtain = async (pkg, url, work) => {
  const name = `${pkg}.tar.bz2`;
  if (fromDir) {
    for (const candidate of [join(fromDir, name), join(fromDir, pkg === MODEL_PKG ? 'kokoro.tar.bz2' : 'wasm.tar.bz2')]) {
      if (existsSync(candidate)) {
        log(`使用本地文件 ${candidate}`);
        return candidate;
      }
    }
  }
  const dest = join(work, name);
  await download(url, dest);
  return dest;
};

const extract = (archive, dir) => {
  log(`解压 ${archive}`);
  execFileSync('tar', ['-xjf', archive, '-C', dir], { stdio: 'inherit' });
};

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);

const main = async () => {
  const work = mkdtempSync(join(tmpdir(), 'ifixai-tts-'));
  try {
    const runtimeArchive = await obtain(RUNTIME_PKG, `${RELEASE}/v${SHERPA_VERSION}/${RUNTIME_PKG}.tar.bz2`, work);
    const modelArchive = await obtain(MODEL_PKG, `${RELEASE}/tts-models/${MODEL_PKG}.tar.bz2`, work);
    extract(runtimeArchive, work);
    extract(modelArchive, work);

    const runtimeOut = join(outDir, 'runtime');
    const modelOut = join(outDir, MODEL_ID);
    rmSync(runtimeOut, { recursive: true, force: true });
    rmSync(modelOut, { recursive: true, force: true });
    mkdirSync(runtimeOut, { recursive: true });
    mkdirSync(modelOut, { recursive: true });

    // 运行时只取 wasm 和两个 js；随包的 .data 是英文示例模型，不需要
    for (const file of ['sherpa-onnx-wasm-main-tts.js', 'sherpa-onnx-wasm-main-tts.wasm', 'sherpa-onnx-tts.js']) {
      copyFileSync(join(work, RUNTIME_PKG, file), join(runtimeOut, file));
    }

    const modelSrc = join(work, MODEL_PKG);
    const modelFiles = ['model.int8.onnx', 'tokens.txt', 'lexicon-zh.txt', 'lexicon-us-en.txt', 'phone-zh.fst', 'date-zh.fst', 'number-zh.fst'];
    for (const file of modelFiles) copyFileSync(join(modelSrc, file), join(modelOut, file));
    copyFileSync(join(modelSrc, 'LICENSE'), join(modelOut, 'LICENSE'));

    const voicesSize = statSync(join(modelSrc, 'voices.bin')).size;
    if (voicesSize !== VOICE_BYTES * TOTAL_VOICES) {
      throw new Error(`voices.bin 大小 ${voicesSize} 与预期 ${VOICE_BYTES * TOTAL_VOICES} 不符，模型版本可能已变化`);
    }
    copyFileSync(join(modelSrc, 'voices.bin'), join(modelOut, 'voices.bin'));

    const files = [...modelFiles, 'voices.bin'].map((name) => {
      const path = join(modelOut, name);
      return { name, size: statSync(path).size, hash: sha256(path) };
    });
    const runtime = ['sherpa-onnx-wasm-main-tts.js', 'sherpa-onnx-wasm-main-tts.wasm', 'sherpa-onnx-tts.js'].map((name) => {
      const path = join(runtimeOut, name);
      return { name, size: statSync(path).size, hash: sha256(path) };
    });
    const manifest = {
      id: MODEL_ID,
      sherpaVersion: SHERPA_VERSION,
      sampleRate: 24000,
      runtime,
      files,
      // 中文女声 sid 3~57（55 个）、中文男声 sid 58~102（45 个）
      voices: Array.from({ length: TOTAL_VOICES - FIRST_ZH_FEMALE }, (_, i) => {
        const sid = FIRST_ZH_FEMALE + i;
        return { sid, gender: sid < FIRST_ZH_MALE ? 'female' : 'male' };
      }),
    };
    writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

    const totalMb = [...files, ...runtime].reduce((s, f) => s + f.size, 0) / 1024 / 1024;
    log(`完成：${outDir}（共 ${totalMb.toFixed(1)} MB，${manifest.voices.length} 个中文音色）`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

main().catch((error) => {
  console.error(`[tts] 失败：${error.message}`);
  process.exit(1);
});
