// 浏览器本地 AI 配音（Kokoro 中文模型，sherpa-onnx wasm）：主线程这一侧只负责排队、进度和结果分发
// 模型由 npm run tts:fetch 下载到 public/tts，部署时与前端静态文件一起发布；也可用 VITE_TTS_BASE 指向 CDN

export type EngineStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface EngineState {
  status: EngineStatus;
  phase: 'download' | 'init' | null;
  loaded: number;
  total: number;
  error: string;
}

export interface VoiceInfo {
  sid: number;
  gender: 'female' | 'male';
  label: string; // 女声 01
}

export interface SynthResult {
  samples: Float32Array;
  sampleRate: number;
  elapsedMs: number;
}

interface WorkerMessage {
  type: 'progress' | 'ready' | 'result' | 'error' | 'log';
  id?: number | null;
  phase?: 'download' | 'init';
  loaded?: number;
  total?: number;
  samples?: Float32Array;
  sampleRate?: number;
  elapsedMs?: number;
  message?: string;
  text?: string; // 引擎日志
  voices?: { sid: number; gender: 'female' | 'male' }[];
}

const BASE = (import.meta.env.VITE_TTS_BASE as string | undefined) || `${import.meta.env.BASE_URL}tts/`;
export const MODEL_SIZE_HINT = '约 180 MB';

const listeners = new Set<(state: EngineState) => void>();
let state: EngineState = { status: 'idle', phase: null, loaded: 0, total: 0, error: '' };
let worker: Worker | null = null;
let readyPromise: Promise<VoiceInfo[]> | null = null;
let voices: VoiceInfo[] = [];
let seq = 0;
const pending = new Map<number, { resolve: (r: SynthResult) => void; reject: (e: Error) => void }>();
let queue: Promise<unknown> = Promise.resolve();

const setState = (patch: Partial<EngineState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
};

export const engineState = (): EngineState => state;

export const subscribeEngine = (listener: (s: EngineState) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const toVoices = (list: { sid: number; gender: 'female' | 'male' }[]): VoiceInfo[] => {
  let f = 0;
  let m = 0;
  return list.map((v) => {
    const n = v.gender === 'female' ? ++f : ++m;
    return { ...v, label: `${v.gender === 'female' ? '女声' : '男声'} ${String(n).padStart(2, '0')}` };
  });
};

const failAll = (message: string) => {
  pending.forEach((p) => p.reject(new Error(message)));
  pending.clear();
};

/*ensureEngine
 *@Description: 首次调用时创建 Worker 并下载、初始化模型(之后命中浏览器缓存); 失败后再次调用会重试
 *@return 可用的中文音色列表
 */
export const ensureEngine = (): Promise<VoiceInfo[]> => {
  if (readyPromise) return readyPromise;
  setState({ status: 'loading', phase: 'download', loaded: 0, total: 0, error: '' });
  readyPromise = new Promise<VoiceInfo[]>((resolve, reject) => {
    // Worker 必须同源；模型与运行时可以放在 VITE_TTS_BASE 指向的 CDN（需允许跨域）
    const w = new Worker(`${import.meta.env.BASE_URL}tts/kokoro-worker.js`);
    worker = w;
    w.onmessage = (e: MessageEvent<WorkerMessage>) => {
      const msg = e.data;
      if (msg.type === 'progress') {
        setState({ phase: msg.phase ?? null, loaded: msg.loaded ?? 0, total: msg.total ?? 0 });
      } else if (msg.type === 'ready') {
        voices = toVoices(msg.voices ?? []);
        setState({ status: 'ready', phase: null });
        resolve(voices);
      } else if (msg.type === 'result' && msg.id != null) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        p?.resolve({ samples: msg.samples ?? new Float32Array(0), sampleRate: msg.sampleRate ?? 24000, elapsedMs: msg.elapsedMs ?? 0 });
      } else if (msg.type === 'error') {
        if (msg.id == null) {
          const message = msg.message || '语音引擎加载失败';
          setState({ status: 'error', phase: null, error: message });
          w.terminate();
          worker = null;
          readyPromise = null;
          failAll(message);
          reject(new Error(message));
          return;
        }
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        p?.reject(new Error(msg.message || '合成失败'));
      } else if (msg.type === 'log') {
        console.warn('[tts]', msg.text ?? '');
      }
    };
    w.onerror = (e) => {
      const message = `语音引擎出错：${e.message || '未知错误'}`;
      setState({ status: 'error', phase: null, error: message });
      w.terminate();
      worker = null;
      readyPromise = null;
      failAll(message);
      reject(new Error(message));
    };
    w.postMessage({ type: 'init', base: BASE });
  });
  return readyPromise;
};

export const engineVoices = (): VoiceInfo[] => voices;

export interface SynthReq {
  text: string;
  sid: number;
  speed: number;
}

/*synthesize
 *@Description: 合成一段语音; 引擎一次只处理一段, 这里按调用顺序排队
 */
export const synthesize = (req: SynthReq): Promise<SynthResult> => {
  const run = async (): Promise<SynthResult> => {
    await ensureEngine();
    const w = worker;
    if (!w) throw new Error('语音引擎未就绪');
    const id = ++seq;
    return new Promise<SynthResult>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage({ type: 'generate', id, text: req.text, sid: req.sid, speed: req.speed });
    });
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
};

export const VOICE_SAMPLE_TEXT = '你好，这是我的声音，适合给漫画讲故事。';

// 与 scripts/fetch-tts.mjs 写入清单的音色一致：中文女声 sid 3~57，中文男声 sid 58~102
export const ZH_VOICES: VoiceInfo[] = toVoices(
  Array.from({ length: 100 }, (_, i) => ({ sid: 3 + i, gender: 3 + i < 58 ? ('female' as const) : ('male' as const) }))
);

export const voiceLabel = (sid: number): string => ZH_VOICES.find((v) => v.sid === sid)?.label ?? `音色 ${sid}`;
