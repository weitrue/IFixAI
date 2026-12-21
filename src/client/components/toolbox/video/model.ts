// 图片转视频：项目数据模型、模板与时间轴计算。全部为纯函数，渲染与界面只读取这里的结构

import { CollageImage } from '../collage';

export type RatioKey = '9:16' | '3:4' | '1:1' | '16:9';
export type ResolutionKey = '1080' | '720';
export type FpsKey = '30' | '60';

// 原图上的矩形区域，坐标按原图宽高归一化到 0~1
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// 镜头取景：px、py 为取景在可移动范围内的位置（0~1，0.5 居中），zoom 为在适配基础上的放大倍数
export interface Camera {
  px: number;
  py: number;
  zoom: number;
}

export type MotionKind = 'none' | 'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight' | 'panUp' | 'panDown' | 'scroll' | 'custom';
export type FitKind = 'contain' | 'cover';
export type TransitionKind = 'none' | 'fade' | 'dipBlack' | 'flash' | 'slideLeft' | 'slideUp' | 'zoom';
export type CaptionPosition = 'top' | 'center' | 'bottom';
export type CaptionStyle = 'subtitle' | 'bubble' | 'title';
export type CaptionReveal = 'sentence' | 'word'; // 整句一次出现，或一个词一个词依次出现
export type CaptionAnimation = 'none' | 'fade' | 'rise' | 'bounce' | 'zoom'; // 入场动画，默认无动画
export type BackgroundKind = 'blur' | 'color' | 'gradient';
export type TemplateKey = 'fast' | 'immersive' | 'cinematic';
export type ReadingOrder = 'ltr' | 'rtl';

export interface Caption {
  text: string;
  position: CaptionPosition;
  style: CaptionStyle;
  followNarration: boolean; // 有旁白文字时，字幕改为按句显示旁白
  reveal: CaptionReveal;
  animation: CaptionAnimation;
}

export type NarrationSource = 'tts' | 'record' | 'upload';
export type TtsEngine = 'kokoro' | 'chatterbox'; // kokoro: 浏览器离线合成；chatterbox: 本机运行的 Chatterbox 服务

// 旁白：音频本体放在编辑器的音频库里（不进撤销历史），这里只存引用和生成参数
export interface Narration {
  source: NarrationSource;
  text: string; // 旁白文字：AI 配音的输入，也是“字幕跟随旁白”时显示的字幕
  voice: number; // Kokoro 音色（引擎 sid）
  engine: TtsEngine;
  cbVoice: string; // Chatterbox 音色：predefined:文件名（预设）或 clone:文件名（参考音频克隆）
  speed: number; // AI 配音语速，0.7~1.5
  volume: number; // 0~1.5
  audioId: string | null;
  audioKey: string; // 生成音频时的“文字|音色|语速”，与当前值不同即需要重新生成
  fileName: string; // 上传的文件名，或“录音”
}

interface ShotBase {
  id: string;
  duration: number; // 秒，含与下一个镜头重叠的转场时间
  autoDuration: boolean; // 有旁白音频时，时长跟随旁白长度
  transition: TransitionKind; // 切到下一个镜头的转场
  transitionDuration: number;
  narration: Narration;
}

export interface ImageShot extends ShotBase {
  kind: 'image';
  imageId: string;
  crop: Rect; // 这个镜头使用的原图区域（一格漫画）
  fit: FitKind;
  motion: MotionKind;
  motionAmount: number; // 预设运动的放大幅度，0.05~0.4
  customStart: Camera; // 自定义运动的起止取景
  customEnd: Camera;
  caption: Caption;
}

export interface CardShot extends ShotBase {
  kind: 'card';
  role: 'intro' | 'outro';
  title: string;
  subtitle: string;
  note: string;
  background: CardBackground;
  backdropImageId: string | null; // 模糊背景用哪张图
  cover: CardCover;
}

export type CardBackground = 'blur' | 'gradient' | 'cover';
export type CoverFit = 'cover' | 'contain';
export type CardTextPosition = 'center' | 'bottom' | 'none';

// 片头片尾封面：用户上传或从素材里选的图，作为整张卡片的画面
export interface CardCover {
  imageId: string | null;
  fit: CoverFit; // cover 铺满画面（会裁剪），contain 完整显示（空白处垫模糊背景）
  dim: number; // 叠加的暗化程度 0~0.8，保证文字看得清
  textPosition: CardTextPosition; // none 时不显示文字（封面上已有标题）
}

export const DEFAULT_COVER: CardCover = { imageId: null, fit: 'cover', dim: 0.35, textPosition: 'bottom' };

export type Shot = ImageShot | CardShot;

export interface ProjectSettings {
  title: string;
  ratio: RatioKey;
  resolution: ResolutionKey;
  fps: FpsKey;
  template: TemplateKey;
  background: BackgroundKind;
  backgroundColor: string;
  letterbox: boolean; // 电影遮幅：上下黑边
  autoSplit: boolean; // 新添加的图片自动分格
  readingOrder: ReadingOrder; // 同一行多格时的阅读方向
  voice: number; // 新镜头与批量生成默认使用的 Kokoro 音色
  engine: TtsEngine; // 新镜头默认的配音引擎
  cbVoice: string; // 新镜头默认的 Chatterbox 音色
  speed: number; // 默认语速
}

export interface SourceImage {
  id: string;
  name: string;
  url: string; // 缩略图地址，移除时 revoke
  full: CollageImage; // 导出用原图
  preview: CollageImage; // 预览、分格检测用的缩小副本
}

export interface Doc {
  shots: Shot[];
  settings: ProjectSettings;
}

export const FULL_RECT: Rect = { x: 0, y: 0, w: 1, h: 1 };
export const CENTER_CAMERA: Camera = { px: 0.5, py: 0.5, zoom: 1 };
export const MIN_SHOT_SECONDS = 0.5;
export const MAX_SHOT_SECONDS = 20; // 手动设置时长的上限
export const MAX_NARRATED_SECONDS = 60; // 时长跟随旁白时的上限
export const MAX_DURATION = 600; // 单个视频最长 10 分钟，避免内存占用过大
export const SCROLL_HOLD_SECONDS = 1.2; // 长格滚动时首尾合计的停留时间
export const NARRATION_LEAD = 0.25; // 画面完全出现后，再过这么久开始念旁白
export const NARRATION_TAIL = 0.6; // 念完后留一点空白再切下一个镜头
export const DEFAULT_VOICE = 3; // 中文女声 zf_001
export const MAX_NARRATION_CHARS = 300;

export const DEFAULT_CAPTION: Caption = { text: '', position: 'bottom', style: 'subtitle', followNarration: true, reveal: 'sentence', animation: 'none' };

export const DEFAULT_NARRATION: Narration = {
  source: 'tts',
  text: '',
  voice: DEFAULT_VOICE,
  engine: 'kokoro',
  cbVoice: '',
  speed: 1,
  volume: 1,
  audioId: null,
  audioKey: '',
  fileName: '',
};

export const narrationKey = (n: Pick<Narration, 'text' | 'voice' | 'speed' | 'engine' | 'cbVoice'>): string =>
  n.engine === 'chatterbox' ? `${n.text.trim()}|cb:${n.cbVoice}|${n.speed.toFixed(2)}` : `${n.text.trim()}|${n.voice}|${n.speed.toFixed(2)}`;

// AI 配音的音频与当前文字、音色、语速不一致时需要重新生成
export const narrationStale = (n: Narration): boolean => n.source === 'tts' && !!n.audioId && n.audioKey !== narrationKey(n);

export const newNarration = (settings: Pick<ProjectSettings, 'voice' | 'speed' | 'engine' | 'cbVoice'>): Narration => ({
  ...DEFAULT_NARRATION,
  voice: settings.voice,
  engine: settings.engine,
  cbVoice: settings.cbVoice,
  speed: settings.speed,
});

export const DEFAULT_SETTINGS: ProjectSettings = {
  title: '',
  ratio: '9:16',
  resolution: '1080',
  fps: '30',
  template: 'immersive',
  background: 'blur',
  backgroundColor: '#0f172a',
  letterbox: false,
  autoSplit: true,
  readingOrder: 'ltr',
  voice: DEFAULT_VOICE,
  engine: 'kokoro',
  cbVoice: '',
  speed: 1,
};

// ---------- 模板 ----------

export interface TemplateDef {
  key: TemplateKey;
  name: string;
  desc: string;
  duration: number;
  motions: MotionKind[]; // 按镜头顺序循环使用
  motionAmount: number;
  transition: TransitionKind;
  transitionDuration: number;
  secondsPerScreen: number; // 长格滚动速度
  background: BackgroundKind;
  backgroundColor: string;
  letterbox: boolean;
}

export const TEMPLATES: TemplateDef[] = [
  {
    key: 'fast',
    name: '快节奏',
    desc: '短停留、滑动转场，适合剧情高能片段',
    duration: 1.8,
    motions: ['zoomIn', 'panLeft', 'zoomOut', 'panRight'],
    motionAmount: 0.16,
    transition: 'slideLeft',
    transitionDuration: 0.3,
    secondsPerScreen: 2.2,
    background: 'blur',
    backgroundColor: '#0f172a',
    letterbox: false,
  },
  {
    key: 'immersive',
    name: '沉浸阅读',
    desc: '每格停留更久，缓慢推近，像在读漫画',
    duration: 3.6,
    motions: ['zoomIn', 'zoomOut'],
    motionAmount: 0.08,
    transition: 'fade',
    transitionDuration: 0.6,
    secondsPerScreen: 4,
    background: 'blur',
    backgroundColor: '#0f172a',
    letterbox: false,
  },
  {
    key: 'cinematic',
    name: '电影感',
    desc: '黑场过渡、上下遮幅，平移运镜',
    duration: 3.2,
    motions: ['panRight', 'zoomIn', 'panLeft', 'zoomOut'],
    motionAmount: 0.12,
    transition: 'dipBlack',
    transitionDuration: 0.9,
    secondsPerScreen: 3.5,
    background: 'color',
    backgroundColor: '#000000',
    letterbox: true,
  },
];

export const templateOf = (key: TemplateKey): TemplateDef => TEMPLATES.find((item) => item.key === key) ?? TEMPLATES[1];

// ---------- 画面尺寸 ----------

export interface FrameSize {
  width: number;
  height: number;
}

const even = (v: number): number => Math.max(2, Math.round(v / 2) * 2);

// 短边为分辨率，长边按比例换算；H.264 要求宽高为偶数
export const outputSize = (ratio: RatioKey, resolution: ResolutionKey): FrameSize => {
  const short = Number(resolution);
  if (ratio === '9:16') return { width: short, height: even((short * 16) / 9) };
  if (ratio === '3:4') return { width: short, height: even((short * 4) / 3) };
  if (ratio === '16:9') return { width: even((short * 16) / 9), height: short };
  return { width: short, height: short };
};

// ---------- 镜头生成 ----------

let idSeq = 0;
export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(idSeq++).toString(36)}`;

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const round1 = (v: number): number => Math.round(v * 10) / 10;

/*scrollTravel
 *@Description: 长格按列宽铺开后需要滚动的距离与一屏高度之比; 0 表示一屏放得下, 不需要滚动
 */
export const scrollTravel = (image: { width: number; height: number }, crop: Rect, frame: FrameSize): number => {
  const sw = crop.w * image.width;
  const sh = crop.h * image.height;
  if (sw <= 0 || sh <= 0) return 0;
  const column = Math.min(frame.width, frame.height);
  return Math.max(0, (sh * column) / sw - frame.height) / frame.height;
};

// 适配后比画面高出 25% 以上的格子才用滚动，否则推拉更好看
export const isTallPanel = (image: { width: number; height: number }, crop: Rect, frame: FrameSize): boolean =>
  scrollTravel(image, crop, frame) > 0.25;

export const scrollDuration = (image: { width: number; height: number }, crop: Rect, frame: FrameSize, secondsPerScreen: number): number =>
  round1(clamp(scrollTravel(image, crop, frame) * secondsPerScreen + SCROLL_HOLD_SECONDS, 2, MAX_SHOT_SECONDS));

interface ShotStyle {
  duration: number;
  motion: MotionKind;
  motionAmount: number;
  transition: TransitionKind;
  transitionDuration: number;
}

const styleFor = (tpl: TemplateDef, index: number, image: { width: number; height: number }, crop: Rect, frame: FrameSize): ShotStyle => {
  if (isTallPanel(image, crop, frame)) {
    return {
      duration: scrollDuration(image, crop, frame, tpl.secondsPerScreen),
      motion: 'scroll',
      motionAmount: tpl.motionAmount,
      transition: tpl.transition,
      transitionDuration: tpl.transitionDuration,
    };
  }
  return {
    duration: tpl.duration,
    motion: tpl.motions[index % tpl.motions.length],
    motionAmount: tpl.motionAmount,
    transition: tpl.transition,
    transitionDuration: tpl.transitionDuration,
  };
};

export interface MakeShotsReq {
  image: SourceImage;
  rects: Rect[];
  template: TemplateKey;
  frame: FrameSize;
  startIndex: number; // 在全部图片镜头中的序号，用来轮换运动方式
  voice: Pick<ProjectSettings, 'voice' | 'speed' | 'engine' | 'cbVoice'>; // 新镜头旁白的默认引擎、音色与语速
}

/*makeImageShots
 *@Description: 按分格结果为一张图生成镜头, 时长、运动、转场取自模板
 */
export const makeImageShots = (req: MakeShotsReq): ImageShot[] => {
  const tpl = templateOf(req.template);
  const rects = req.rects.length > 0 ? req.rects : [FULL_RECT];
  return rects.map((crop, i) => ({
    kind: 'image',
    id: newId('shot'),
    imageId: req.image.id,
    crop,
    fit: 'contain',
    ...styleFor(tpl, req.startIndex + i, req.image.full, crop, req.frame),
    customStart: { ...CENTER_CAMERA },
    customEnd: { ...CENTER_CAMERA, zoom: 1.2 },
    caption: { ...DEFAULT_CAPTION },
    autoDuration: true,
    narration: newNarration(req.voice),
  }));
};

export const makeCard = (role: 'intro' | 'outro', settings: ProjectSettings, backdropImageId: string | null): CardShot => {
  const tpl = templateOf(settings.template);
  return {
    kind: 'card',
    id: newId(role),
    role,
    title: role === 'intro' ? settings.title || '第 1 话' : '感谢观看',
    subtitle: role === 'intro' ? '' : '下一话更精彩',
    note: role === 'intro' ? '' : '关注我，追更不迷路',
    background: backdropImageId ? 'blur' : 'gradient',
    backdropImageId,
    cover: { ...DEFAULT_COVER },
    duration: 2.5,
    autoDuration: true,
    transition: tpl.transition === 'none' ? 'fade' : tpl.transition,
    transitionDuration: Math.max(0.4, tpl.transitionDuration),
    narration: newNarration(settings),
  };
};

/*applyTemplate
 *@Description: 把模板的节奏与效果套用到全部镜头; 分格、字幕、片头片尾文字保持不变
 */
export const applyTemplate = (doc: Doc, key: TemplateKey, images: Map<string, SourceImage>): Doc => {
  const tpl = templateOf(key);
  const settings: ProjectSettings = {
    ...doc.settings,
    template: key,
    background: tpl.background,
    backgroundColor: tpl.backgroundColor,
    letterbox: tpl.letterbox,
  };
  const frame = outputSize(settings.ratio, settings.resolution);
  let index = 0;
  const shots = doc.shots.map((shot): Shot => {
    if (shot.kind === 'card') {
      return { ...shot, transition: tpl.transition === 'none' ? 'fade' : tpl.transition, transitionDuration: Math.max(0.4, tpl.transitionDuration) };
    }
    const image = images.get(shot.imageId);
    if (!image) return shot;
    const next: ImageShot = { ...shot, ...styleFor(tpl, index, image.full, shot.crop, frame) };
    index += 1;
    return next;
  });
  return { shots, settings };
};

// ---------- 时间轴 ----------

export interface TimedShot {
  shot: Shot;
  index: number;
  start: number;
  end: number;
  transOut: number; // 与下一个镜头重叠（转场）的秒数
}

export interface Timeline {
  items: TimedShot[];
  duration: number;
}

export const shotSeconds = (shot: Shot): number => clamp(shot.duration, MIN_SHOT_SECONDS, MAX_NARRATED_SECONDS);

/*computeTimeline
 *@Description: 计算每个镜头的起止时间; 转场与下一个镜头重叠, 时长不超过相邻两个镜头较短者的一半
 */
export const computeTimeline = (shots: Shot[]): Timeline => {
  const items: TimedShot[] = [];
  let start = 0;
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i];
    const dur = shotSeconds(shot);
    const next = shots[i + 1];
    const transOut =
      next && shot.transition !== 'none' ? Math.max(0, Math.min(shot.transitionDuration, dur / 2, shotSeconds(next) / 2)) : 0;
    items.push({ shot, index: i, start, end: start + dur, transOut });
    start += dur - transOut;
  }
  const last = items[items.length - 1];
  return { items, duration: last ? last.end : 0 };
};

const CARD_REVEAL_SECONDS = 0.9; // 片头片尾文字入场动画结束的时刻

// 镜头完全显示（上一个转场结束；片头片尾为文字入场后）的时刻，点击镜头时跳到这里
export const settledTime = (timeline: Timeline, index: number): number => {
  const item = timeline.items[index];
  if (!item) return 0;
  const prev = timeline.items[index - 1];
  const settled = prev ? Math.min(item.end, prev.end) : item.start;
  if (item.shot.kind !== 'card') return settled;
  return Math.min(item.end - item.transOut, Math.max(settled, item.start + CARD_REVEAL_SECONDS));
};

export const itemIndexAt = (timeline: Timeline, t: number): number => {
  const { items } = timeline;
  for (let i = items.length - 1; i >= 0; i--) {
    if (items[i].start <= t) return i;
  }
  return 0;
};

// ---------- 旁白时间 ----------

export type ClipDuration = (audioId: string) => number | undefined;

// 旁白开始的时刻（相对整个视频）：上一个转场结束后再停顿一下
export const narrationStart = (timeline: Timeline, index: number): number => {
  const item = timeline.items[index];
  if (!item) return 0;
  const prev = timeline.items[index - 1];
  return item.start + (prev ? prev.transOut : 0) + NARRATION_LEAD;
};

export interface NarrationSpan {
  index: number;
  shotId: string;
  audioId: string;
  start: number;
  duration: number;
  volume: number;
}

/*narrationSpans
 *@Description: 列出所有有音频的旁白在视频里的起止时间; 超出镜头结束的部分在混音时截断
 */
export const narrationSpans = (timeline: Timeline, clipDuration: ClipDuration): NarrationSpan[] =>
  timeline.items.flatMap((item, index) => {
    const { audioId, volume } = item.shot.narration;
    const dur = audioId ? clipDuration(audioId) : undefined;
    if (!audioId || !dur) return [];
    const start = narrationStart(timeline, index);
    return [{ index, shotId: item.shot.id, audioId, start, duration: Math.max(0, Math.min(dur, item.end - start)), volume }];
  });

const transitionUpper = (shot: Shot | undefined): number => (shot && shot.transition !== 'none' ? shot.transitionDuration : 0);

/*fitNarratedDurations
 *@Description: 时长跟随旁白的镜头: 时长 = 进场转场 + 停顿 + 旁白 + 留白 + 出场转场; 没有变化时返回原数组
 */
export const fitNarratedDurations = (shots: Shot[], clipDuration: ClipDuration): Shot[] => {
  let changed = false;
  const next = shots.map((shot, i) => {
    const audioId = shot.narration.audioId;
    const audio = audioId ? clipDuration(audioId) : undefined;
    if (!shot.autoDuration || !audio) return shot;
    const lead = transitionUpper(shots[i - 1]) + NARRATION_LEAD;
    const tail = NARRATION_TAIL + (shots[i + 1] ? transitionUpper(shot) : 0);
    const fitted = clamp(Math.ceil((lead + audio + tail) * 10) / 10, MIN_SHOT_SECONDS, MAX_NARRATED_SECONDS);
    if (Math.abs(fitted - shot.duration) < 0.001) return shot;
    changed = true;
    return { ...shot, duration: fitted };
  });
  return changed ? next : shots;
};

export interface CaptionCue {
  text: string;
  start: number; // 相对镜头开始的秒数
  end: number;
}

const CUE_MAX_CHARS = 18; // 一条字幕最多约 18 个字，超出按逗号再拆

// 按句号、问号等拆句，太长的句子再按逗号拆；句末标点保留，句中逗号去掉更像字幕
const splitCues = (text: string): string[] => {
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[。！？!?；;…\n])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return sentences.flatMap((s) => {
    if (s.length <= CUE_MAX_CHARS) return [s];
    const parts = s.split(/(?<=[，,、：:])/u).map((p) => p.trim()).filter(Boolean);
    const out: string[] = [];
    let line = '';
    for (const part of parts) {
      if (line && (line + part).length > CUE_MAX_CHARS) {
        out.push(line);
        line = part;
      } else {
        line += part;
      }
    }
    if (line) out.push(line);
    return out;
  });
};

export const cueWeight = (s: string): number => Math.max(1, s.replace(/[\s，。！？、；：,.!?;:…“”"'（）()]/gu, '').length);

interface WordSegmenter {
  segment: (text: string) => Iterable<{ segment: string; isWordLike?: boolean }>;
}

let wordSegmenter: WordSegmenter | null | undefined;
const wordCache = new Map<string, string[]>();

const createSegmenter = (): WordSegmenter | null => {
  const ctor = (Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: 'word' }) => WordSegmenter }).Segmenter;
  try {
    return ctor ? new ctor('zh', { granularity: 'word' }) : null;
  } catch {
    return null;
  }
};

/*splitWords
 *@Description: 把一行字幕拆成词, 标点和空格并入前一个词; 浏览器不支持 Intl.Segmenter 时中文按单字、英文按单词拆
 *@param text 一行字幕文字
 *@return 词列表, 拼起来等于原文
 */
export const splitWords = (text: string): string[] => {
  if (!text) return [];
  const cached = wordCache.get(text);
  if (cached) return cached;
  if (wordSegmenter === undefined) wordSegmenter = createSegmenter();
  const pieces = wordSegmenter
    ? Array.from(wordSegmenter.segment(text), (s) => ({ text: s.segment, word: !!s.isWordLike }))
    : (text.match(/[A-Za-z0-9'’]+|\s+|./gu) ?? []).map((t) => ({ text: t, word: /[\p{L}\p{N}]/u.test(t) }));
  const words: string[] = [];
  let lead = '';
  for (const piece of pieces) {
    if (piece.word) {
      words.push(lead + piece.text);
      lead = '';
    } else if (words.length > 0) {
      words[words.length - 1] += piece.text;
    } else {
      lead += piece.text;
    }
  }
  if (lead) words.push(lead);
  if (wordCache.size > 300) wordCache.clear();
  wordCache.set(text, words);
  return words;
};
/*captionCues
 *@Description: 把旁白文字拆成按句出现的字幕; 每句的显示时间按字数比例分配在 [start, end] 内
 */
export const captionCues = (text: string, start: number, end: number): CaptionCue[] => {
  const parts = splitCues(text);
  if (parts.length === 0 || end <= start) return [];
  const total = parts.reduce((s, p) => s + cueWeight(p), 0);
  let t = start;
  return parts.map((p) => {
    const d = ((end - start) * cueWeight(p)) / total;
    const cue = { text: p.replace(/[，,、]$/u, ''), start: t, end: t + d };
    t += d;
    return cue;
  });
};

// ---------- 其他 ----------

// 按文件名自然排序：2.jpg 排在 10.jpg 前面
export const compareFileName = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export const formatDuration = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const formatSeconds = (seconds: number): string => `${(Math.round(seconds * 10) / 10).toFixed(1)}s`;

// 时长以秒保存；按帧编辑时换算并对齐到帧，改项目帧率时秒数不变、帧数随之换算
export const toFrames = (seconds: number, fps: number): number => Math.round(seconds * fps);
export const fromFrames = (frames: number, fps: number): number => frames / fps;
export const snapToFrame = (seconds: number, fps: number): number => fromFrames(toFrames(seconds, fps), fps);

export const isImageShot = (shot: Shot): shot is ImageShot => shot.kind === 'image';
