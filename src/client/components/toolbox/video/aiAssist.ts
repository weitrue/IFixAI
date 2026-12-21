// AI 创作辅助：调用服务端的分镜方案、旁白改写接口；结果只作为建议，由用户确认后写入
import { api, apiFetch } from '../../../utils/api';
import { CollageImage } from '../collage';
import { CaptionAnimation, CaptionReveal, Doc, MAX_NARRATION_CHARS, MotionKind, Rect, Shot } from './model';

export type StoryboardLength = 'short' | 'medium' | 'long';
export type RewriteMode = 'write' | 'polish' | 'shorten' | 'casual';
export type Emotion = 'calm' | 'warm' | 'funny' | 'tense' | 'sad' | 'exciting';

export interface AIUsage {
  model: string;
  promptTokens: number;
  completionTokens: number;
}

export interface StoryboardShotInput {
  index: number; // 在时间轴里的序号，从 1 开始
  narration: string;
  caption: string;
  image?: string; // 缩略图 data URL，只在开启「发送画面」时带上
  tall: boolean;
}

export interface StoryboardReq {
  topic: string;
  genre: string;
  tone: string;
  platform: string;
  length: StoryboardLength;
  includeImages: boolean;
  keepExisting: boolean;
  shots: StoryboardShotInput[];
}

export interface StoryboardShotPlan {
  index: number;
  narration: string;
  motion: MotionKind | '';
  captionReveal: CaptionReveal | '';
  captionAnimation: CaptionAnimation | '';
  emotion: Emotion | '';
}

export interface StoryboardResp {
  title: string;
  shots: StoryboardShotPlan[];
  usage: AIUsage;
}

export interface RewriteReq {
  mode: RewriteMode;
  text: string;
  topic: string;
  prev: string;
  next: string;
  image?: string;
  includeImage: boolean;
}

export interface RewriteResp {
  candidates: string[];
  usage: AIUsage;
}

export const REWRITE_MODES: { value: RewriteMode; label: string }[] = [
  { value: 'write', label: '写旁白' },
  { value: 'polish', label: '润色' },
  { value: 'shorten', label: '缩短' },
  { value: 'casual', label: '口语化' },
];

export const EMOTION_LABELS: Record<Emotion, string> = {
  calm: '平静',
  warm: '温暖',
  funny: '搞笑',
  tense: '紧张',
  sad: '伤感',
  exciting: '燃',
};

export const MAX_AI_SHOTS = 80; // 与服务端一次最多处理的镜头数一致
export const MAX_AI_IMAGES = 24; // 开启发送画面时最多发送的图片数

export const isAbortError = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

const postTask = async <T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> => {
  let res: Response;
  try {
    res = await apiFetch(api(path), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (isAbortError(e)) throw e;
    throw new Error('无法连接服务端，请在「设置 → 服务端连接」检查地址');
  }
  const data = (await res.json().catch(() => null)) as { message?: string; data?: T } | null;
  if (res.status === 401) throw new Error('访问口令不正确，请在「设置 → 服务端连接」填写');
  if (res.status === 404) throw new Error('服务端版本过旧，还不支持 AI 创作，请更新 ifix-service');
  if (!res.ok || !data?.data) throw new Error(data?.message || `AI 请求失败（${res.status}）`);
  return data.data;
};

export const requestStoryboard = (req: StoryboardReq, signal?: AbortSignal) => postTask<StoryboardResp>('api/ai/storyboard', req, signal);

export const requestRewrite = (req: RewriteReq, signal?: AbortSignal) => postTask<RewriteResp>('api/ai/rewrite', req, signal);

const INCLUDE_IMAGES_KEY = 'ifixai.ai.includeImages';

// 「发送镜头画面给 AI」开关，默认关闭
export const getIncludeImages = (): boolean => {
  try {
    return window.localStorage.getItem(INCLUDE_IMAGES_KEY) === '1';
  } catch {
    return false;
  }
};

export const setIncludeImages = (on: boolean): void => {
  try {
    window.localStorage.setItem(INCLUDE_IMAGES_KEY, on ? '1' : '0');
  } catch {
    // 无痕模式等无法保存时只在本次生效
  }
};

/*cropToDataUrl
 *@Description: 把镜头画面压成长边不超过 maxSide 的 JPEG, 用于发送给 AI; 特别长的格只取上部, 避免图片过窄看不清
 *@param image 预览图
 *@param crop 镜头使用的区域
 *@param maxSide 长边像素
 *@return data URL, 画布不可用时返回空字符串
 */
export const cropToDataUrl = (image: CollageImage, crop: Rect, maxSide = 512): string => {
  const sw = Math.max(1, crop.w * image.width);
  const sh = Math.max(1, Math.min(crop.h * image.height, sw * 3));
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image.source, crop.x * image.width, crop.y * image.height, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
};

export interface ApplyParts {
  narration: boolean;
  motion: boolean;
  caption: boolean;
  title: boolean;
}

export interface ApplyPlanReq {
  plan: StoryboardResp;
  picked: Set<number>; // 勾选的镜头 index
  parts: ApplyParts;
  scrollSeconds: (shot: Shot) => number | undefined; // 改为长图滚动时的镜头时长
}

/*applyStoryboardPlan
 *@Description: 把勾选的方案写入文档; 按 index(时间轴序号) 对应镜头, 只改勾选的类别, 空建议保持原样
 *@param doc 当前文档
 *@param req 方案、勾选的镜头与类别
 *@return 新文档与实际修改的镜头数
 */
export const applyStoryboardPlan = (doc: Doc, req: ApplyPlanReq): { doc: Doc; changed: number } => {
  const byIndex = new Map(req.plan.shots.filter((p) => req.picked.has(p.index)).map((p) => [p.index, p]));
  let changed = 0;
  const shots = doc.shots.map((s, i) => {
    const p = byIndex.get(i + 1);
    if (!p || s.kind !== 'image') return s;
    let next = s;
    const text = p.narration.slice(0, MAX_NARRATION_CHARS);
    if (req.parts.narration && text && text !== s.narration.text) next = { ...next, narration: { ...next.narration, text } };
    if (req.parts.motion && p.motion && p.motion !== s.motion) {
      const seconds = p.motion === 'scroll' ? req.scrollSeconds(s) : undefined;
      next = { ...next, motion: p.motion, ...(seconds ? { duration: seconds } : {}) };
    }
    if (req.parts.caption) {
      const reveal = p.captionReveal || s.caption.reveal;
      const animation = p.captionAnimation || s.caption.animation;
      if (reveal !== s.caption.reveal || animation !== s.caption.animation) next = { ...next, caption: { ...next.caption, reveal, animation } };
    }
    if (next !== s) changed++;
    return next;
  });
  const title = req.parts.title ? req.plan.title.trim() : '';
  const titleChanged = !!title && title !== doc.settings.title;
  if (changed === 0 && !titleChanged) return { doc, changed: 0 };
  const withTitle = titleChanged
    ? shots.map((s, i) => (i === 0 && s.kind === 'card' && s.role === 'intro' ? { ...s, title } : s))
    : shots;
  return {
    doc: { ...doc, shots: withTitle, settings: titleChanged ? { ...doc.settings, title } : doc.settings },
    changed,
  };
};
