// Chatterbox 本地语音服务（devnen/Chatterbox-TTS-Server）的浏览器端客户端
// 服务由用户在本机自行运行，默认 http://localhost:8004，已开放跨域；文字只发送到用户填写的这个地址

export type CbStatus = 'idle' | 'checking' | 'ready' | 'error';

export interface CbVoice {
  id: string; // predefined:文件名 或 clone:文件名
  label: string;
  kind: 'predefined' | 'clone';
}

export interface CbState {
  status: CbStatus;
  error: string;
  baseUrl: string;
  modelType: string; // original / turbo / multilingual
  device: string;
  languages: string[]; // 当前模型支持的语言代码
  voices: CbVoice[];
}

export const CB_DEFAULT_URL = 'http://localhost:8004';
export const CB_DOCS_URL = 'https://github.com/devnen/Chatterbox-TTS-Server';
export const CB_LANGUAGE = 'zh';
export const MAX_REFERENCE_MB = 10;

const URL_KEY = 'ifixai.chatterbox.url';
const CHECK_TIMEOUT_MS = 8000;
const SYNTH_TIMEOUT_MS = 5 * 60 * 1000;
const PREDEFINED = 'predefined';
const CLONE = 'clone';

const listeners = new Set<(state: CbState) => void>();

const savedUrl = (): string => {
  try {
    return window.localStorage.getItem(URL_KEY) || CB_DEFAULT_URL;
  } catch {
    return CB_DEFAULT_URL;
  }
};

let state: CbState = { status: 'idle', error: '', baseUrl: savedUrl(), modelType: '', device: '', languages: [], voices: [] };

const setState = (patch: Partial<CbState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
};

export const cbState = (): CbState => state;

export const subscribeCb = (listener: (s: CbState) => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const cbSupportsChinese = (s: CbState): boolean => s.languages.includes(CB_LANGUAGE);

/*normalizeBaseUrl
 *@Description: 整理用户填写的服务地址: 补全协议、去掉末尾斜杠, 只允许 http/https
 *@param raw 用户输入
 *@return 规范化后的地址; 不合法时抛出可展示的错误
 */
export const normalizeBaseUrl = (raw: string): string => {
  const text = raw.trim();
  if (!text) throw new Error('请填写服务地址，例如 http://localhost:8004');
  const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `http://${text}`);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('服务地址只支持 http 或 https');
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
};

export const makeVoiceId = (kind: CbVoice['kind'], filename: string): string => `${kind}:${filename}`;

export const parseVoiceId = (id: string): { kind: CbVoice['kind']; filename: string } | null => {
  const at = id.indexOf(':');
  if (at <= 0) return null;
  const kind = id.slice(0, at);
  const filename = id.slice(at + 1);
  if ((kind !== PREDEFINED && kind !== CLONE) || !filename) return null;
  return { kind, filename };
};

/*resolveCbVoice
 *@Description: 取实际使用的音色: 已选的音色还在服务里就用它, 否则退回服务里的第一个音色
 */
export const resolveCbVoice = (id: string, voices: CbVoice[]): string => (voices.some((v) => v.id === id) ? id : (voices[0]?.id ?? ''));

export const cbVoiceLabel = (id: string, voices: CbVoice[]): string => voices.find((v) => v.id === id)?.label ?? parseVoiceId(id)?.filename ?? '未选择';

const withTimeout = async (url: string, init: RequestInit, ms: number): Promise<Response> => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('Chatterbox 服务响应超时');
    throw new Error(`连不上 Chatterbox 服务（${new URL(url).origin}），请确认服务已启动、地址正确`);
  } finally {
    window.clearTimeout(timer);
  }
};

const errorText = async (res: Response): Promise<string> => {
  try {
    const data = (await res.json()) as { detail?: unknown; message?: unknown };
    const detail = data.detail ?? data.message;
    if (typeof detail === 'string' && detail) return detail;
    if (detail) return JSON.stringify(detail);
  } catch {
    // 响应不是 JSON，使用状态码
  }
  return `服务返回 ${res.status}`;
};

const toVoices = (predefined: unknown, references: unknown): CbVoice[] => {
  const list: CbVoice[] = [];
  if (Array.isArray(predefined)) {
    for (const item of predefined as { display_name?: unknown; filename?: unknown }[]) {
      if (typeof item?.filename !== 'string' || !item.filename) continue;
      const label = typeof item.display_name === 'string' && item.display_name ? item.display_name : item.filename;
      list.push({ id: makeVoiceId(PREDEFINED, item.filename), label, kind: PREDEFINED });
    }
  }
  if (Array.isArray(references)) {
    for (const name of references) {
      if (typeof name === 'string' && name) list.push({ id: makeVoiceId(CLONE, name), label: name, kind: CLONE });
    }
  }
  return list;
};

/*connectCb
 *@Description: 连接 Chatterbox 服务: 读取模型信息、预设音色和已上传的参考音频; 成功后记住地址
 *@param baseUrl 服务地址, 不传则沿用上一次的地址
 */
export const connectCb = async (baseUrl?: string): Promise<void> => {
  let url: string;
  try {
    url = normalizeBaseUrl(baseUrl ?? state.baseUrl);
  } catch (error) {
    setState({ status: 'error', error: error instanceof Error ? error.message : String(error) });
    return;
  }
  setState({ status: 'checking', error: '', baseUrl: url });
  try {
    const [infoRes, voiceRes, refRes] = await Promise.all([
      withTimeout(`${url}/api/model-info`, {}, CHECK_TIMEOUT_MS),
      withTimeout(`${url}/get_predefined_voices`, {}, CHECK_TIMEOUT_MS),
      withTimeout(`${url}/get_reference_files`, {}, CHECK_TIMEOUT_MS),
    ]);
    if (!infoRes.ok) throw new Error(`这不是 Chatterbox 服务，或版本太旧（/api/model-info 返回 ${infoRes.status}）`);
    const info = (await infoRes.json()) as { loaded?: boolean; type?: string; device?: string; supported_languages?: Record<string, string> };
    if (info.loaded === false) throw new Error('Chatterbox 服务还没有加载完模型，请稍等片刻后重试');
    const voices = toVoices(voiceRes.ok ? await voiceRes.json() : [], refRes.ok ? await refRes.json() : []);
    setState({
      status: 'ready',
      error: '',
      modelType: info.type ?? '',
      device: info.device ?? '',
      languages: Object.keys(info.supported_languages ?? {}),
      voices,
    });
    try {
      window.localStorage.setItem(URL_KEY, url);
    } catch {
      // 浏览器禁用存储时只是不记住地址
    }
  } catch (error) {
    setState({ status: 'error', error: error instanceof Error ? error.message : String(error), voices: [], languages: [] });
  }
};

export interface CbSynthReq {
  text: string;
  voiceId: string; // 已保存的音色 id，为空或已不在服务里时改用第一个音色
  speed: number;
}

/*synthesizeCb
 *@Description: 调用 Chatterbox 的 /tts 合成一段中文语音, 返回 wav 音频
 *@param req 文字、音色和语速
 *@return wav 音频
 */
export const synthesizeCb = async (req: CbSynthReq): Promise<Blob> => {
  if (state.status !== 'ready') await connectCb();
  if (state.status !== 'ready') throw new Error(state.error || '无法连接 Chatterbox 服务');
  if (!cbSupportsChinese(state)) {
    throw new Error(`Chatterbox 服务当前加载的是${state.modelType || '英文'}模型，不支持中文；请在服务的网页界面把引擎切换到 Multilingual`);
  }
  const voice = parseVoiceId(resolveCbVoice(req.voiceId, state.voices));
  if (!voice) throw new Error('还没有选择 Chatterbox 音色');
  const body: Record<string, unknown> = {
    text: req.text,
    output_format: 'wav',
    split_text: true,
    chunk_size: 120,
    speed_factor: req.speed,
    language: CB_LANGUAGE,
  };
  if (voice.kind === CLONE) {
    body.voice_mode = 'clone';
    body.reference_audio_filename = voice.filename;
  } else {
    body.voice_mode = 'predefined';
    body.predefined_voice_id = voice.filename;
  }
  const res = await withTimeout(`${state.baseUrl}/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, SYNTH_TIMEOUT_MS);
  if (!res.ok) throw new Error(await errorText(res));
  const blob = await res.blob();
  if (blob.size < 64) throw new Error('Chatterbox 没有返回有效的音频');
  return blob;
};

/*uploadCbReference
 *@Description: 上传一段参考音频(wav/mp3)到 Chatterbox 服务, 用来克隆这个声音; 成功后刷新音色列表
 *@param file 参考音频, 建议 5~15 秒、安静环境的单人说话
 *@return 新音色的 id
 */
export const uploadCbReference = async (file: File): Promise<string> => {
  if (!/\.(wav|mp3)$/i.test(file.name)) throw new Error('参考音频只支持 wav 或 mp3');
  if (file.size > MAX_REFERENCE_MB * 1024 * 1024) throw new Error(`参考音频不能超过 ${MAX_REFERENCE_MB} MB，请剪成 5~15 秒的片段`);
  if (state.status !== 'ready') await connectCb();
  if (state.status !== 'ready') throw new Error(state.error || '无法连接 Chatterbox 服务');
  const form = new FormData();
  form.append('files', file);
  const res = await withTimeout(`${state.baseUrl}/upload_reference`, { method: 'POST', body: form }, CHECK_TIMEOUT_MS * 3);
  const data = (await res.json().catch(() => ({}))) as { uploaded_files?: string[]; errors?: { error?: string }[] };
  const name = data.uploaded_files?.[0];
  if (!res.ok || !name) throw new Error(data.errors?.[0]?.error || `上传失败（${res.status}）`);
  await connectCb();
  return makeVoiceId(CLONE, name);
};
