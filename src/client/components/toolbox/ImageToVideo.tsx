import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ImageDropzone from './ImageDropzone';
import SegmentedControl, { SegmentedOption } from './SegmentedControl';
import { CollageImage } from './collage';
import { downloadBlob, formatBytes } from './imageUtils';
import {
  AudioClip,
  PlaybackHandle,
  auditionClip,
  clipFromBlob,
  clipFromSamples,
  mixNarration,
  playNarration,
  stopAudition,
} from './video/audio';
import { ExportCancelledError, ExportMethod, ExportResult, VideoQuality, detectExportMethod, exportVideo } from './video/encode';
import { Icon } from './video/icons';
import { CbState, cbState, connectCb, subscribeCb, synthesizeCb, uploadCbReference } from './video/chatterbox';
import { NarrationApi, VoiceSpec } from './video/NarrationPanel';
import { ApplyParts, StoryboardResp, applyStoryboardPlan, cropToDataUrl, requestRewrite } from './video/aiAssist';
import AIStoryboard, { AIShotInfo } from './video/AIStoryboard';
import { EngineState, VOICE_SAMPLE_TEXT, engineState, ensureEngine, subscribeEngine, synthesize } from './video/tts';
import {
  CardInspector,
  CardPatch,
  FocusRequest,
  ImagePatch,
  ProjectPanel,
  ShotInspector,
  TemplatePicker,
  secondsPerScreenOf,
} from './video/Inspector';
import {
  Doc,
  DEFAULT_SETTINGS,
  FULL_RECT,
  FpsKey,
  ImageShot,
  MAX_DURATION,
  ProjectSettings,
  RatioKey,
  Rect,
  ResolutionKey,
  Shot,
  SourceImage,
  TemplateKey,
  applyTemplate,
  compareFileName,
  computeTimeline,
  fitNarratedDurations,
  formatDuration,
  isImageShot,
  isTallPanel,
  itemIndexAt,
  makeCard,
  makeImageShots,
  Narration,
  narrationKey,
  narrationSpans,
  narrationStale,
  newId,
  outputSize,
  scrollDuration,
  settledTime,
  templateOf,
} from './video/model';
import { NarrationRow, NarrationStats, RowStatus } from './video/NarrationList';
import PanelEditor from './video/PanelEditor';
import { detectPanels } from './video/panels';
import { RenderScene, drawFrame, shotThumb } from './video/render';
import ScriptImport, { ScriptShotInfo } from './video/ScriptImport';
import { ScriptRow } from './video/script';
import Timeline, { FocusSection, SelectMode } from './video/Timeline';
import '../../styles/components/ImageToVideo.css';

const MAX_IMAGES = 200;
const MAX_FILE_MB = 50;
const MAX_FILE_SIZE = MAX_FILE_MB * 1024 * 1024;
const PREVIEW_COLUMN = 480; // 预览副本宽度上限：按宽度缩小，长条漫画不会被压窄
const PREVIEW_MAX_SIDE = 16000; // 浏览器单边画布上限约 16384
const PREVIEW_LONG = 960; // 预览画布的长边像素
const HISTORY_LIMIT = 60;
const MERGE_WINDOW_MS = 800; // 同一控件连续修改（如拖动滑块）合并为一步撤销
const NOTICE_MS = 4500;

const RATIO_OPTIONS: SegmentedOption<RatioKey>[] = [
  { value: '9:16', label: '9:16' },
  { value: '3:4', label: '3:4' },
  { value: '1:1', label: '1:1' },
  { value: '16:9', label: '16:9' },
];

const RESOLUTION_OPTIONS: SegmentedOption<ResolutionKey>[] = [
  { value: '1080', label: '1080P' },
  { value: '720', label: '720P' },
];

const FPS_OPTIONS: SegmentedOption<FpsKey>[] = [
  { value: '30', label: '30 帧' },
  { value: '60', label: '60 帧' },
];

const QUALITY_OPTIONS: SegmentedOption<VideoQuality>[] = [
  { value: 'high', label: '高清' },
  { value: 'medium', label: '标准（体积更小）' },
];

const TAB_OPTIONS: SegmentedOption<'shot' | 'project'>[] = [
  { value: 'shot', label: '镜头' },
  { value: 'project', label: '项目' },
];

interface History {
  past: Doc[];
  present: Doc;
  future: Doc[];
}

interface Notice {
  type: 'error' | 'info';
  text: string;
  undo?: boolean;
}

type ExportPhase = 'idle' | 'running' | 'done' | 'error';

const toMessage = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error));

const loadSourceImage = (file: File, id: string): Promise<SourceImage> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (!w || !h) {
        URL.revokeObjectURL(url);
        reject(new Error(`${file.name}：无法读取图片尺寸`));
        return;
      }
      const scale = Math.min(1, PREVIEW_COLUMN / w, PREVIEW_MAX_SIDE / h);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('当前浏览器不支持 Canvas'));
        return;
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({
        id,
        name: file.name,
        url,
        full: { source: img, width: w, height: h },
        preview: { source: canvas, width: canvas.width, height: canvas.height },
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`${file.name}：图片解码失败`));
    };
    img.src = url;
  });

const useMediaQuery = (query: string): boolean => {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatch(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return match;
};

// 新镜头插在片尾之前
const insertBeforeOutro = (shots: Shot[], added: Shot[]): Shot[] => {
  const last = shots[shots.length - 1];
  if (last && last.kind === 'card' && last.role === 'outro') return [...shots.slice(0, -1), ...added, last];
  return [...shots, ...added];
};

/*rebuildImage
 *@Description: 按新的分格重建一张图的镜头, 插在原来第一个镜头的位置; 字幕和旁白按顺序沿用
 */
const rebuildImage = (doc: Doc, image: SourceImage, rects: Rect[]): Doc => {
  const old = doc.shots.filter((s): s is ImageShot => s.kind === 'image' && s.imageId === image.id);
  const at = doc.shots.findIndex((s) => s.kind === 'image' && s.imageId === image.id);
  const startIndex = doc.shots.slice(0, Math.max(0, at)).filter(isImageShot).length;
  const fresh = makeImageShots({
    image,
    rects,
    template: doc.settings.template,
    frame: outputSize(doc.settings.ratio, doc.settings.resolution),
    startIndex,
    voice: doc.settings,
  }).map((shot, i) => (old[i] ? { ...shot, caption: old[i].caption, narration: old[i].narration, autoDuration: old[i].autoDuration } : shot));
  const rest = doc.shots.filter((s) => !(s.kind === 'image' && s.imageId === image.id));
  if (at < 0) return { ...doc, shots: insertBeforeOutro(rest, fresh) };
  const insertAt = doc.shots.slice(0, at).filter((s) => !(s.kind === 'image' && s.imageId === image.id)).length;
  return { ...doc, shots: [...rest.slice(0, insertAt), ...fresh, ...rest.slice(insertAt)] };
};

const safeFileName = (title: string): string => (title.trim() || '漫画视频').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60);

/*usePinnedAncestors
 *@Description: 编辑器外层是 overflow:hidden 的布局容器, 本不该滚动; 浏览器在聚焦被裁掉的元素时仍会滚动它们, 整个页面就被顶走
 *  这里在编辑器打开期间把这些容器的滚动立即复位, 兜住开关、隐藏输入框等所有聚焦场景
 */
const usePinnedAncestors = (root: HTMLElement | null): void => {
  useEffect(() => {
    if (!root) return;
    const pinned: HTMLElement[] = [];
    for (let el = root.parentElement; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el);
      if (/hidden|clip/.test(style.overflowY) || /hidden|clip/.test(style.overflowX)) pinned.push(el);
    }
    const reset = (e: Event) => {
      const el = e.currentTarget as HTMLElement;
      if (el.scrollTop !== 0) el.scrollTop = 0;
      if (el.scrollLeft !== 0) el.scrollLeft = 0;
    };
    pinned.forEach((el) => {
      el.scrollTop = 0;
      el.scrollLeft = 0;
      el.addEventListener('scroll', reset);
    });
    return () => pinned.forEach((el) => el.removeEventListener('scroll', reset));
  }, [root]);
};

const ImageToVideo: React.FC = () => {
  const compact = useMediaQuery('(max-width: 899px)');
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  usePinnedAncestors(rootEl);

  const [images, setImages] = useState<SourceImage[]>([]);
  const [history, setHistory] = useState<History>({ past: [], present: { shots: [], settings: DEFAULT_SETTINGS }, future: [] });
  const doc = history.present;
  const { settings } = doc;

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [tab, setTab] = useState<'shot' | 'project'>('project');
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(48);
  const [safeArea, setSafeArea] = useState(false);
  const [splitFor, setSplitFor] = useState<string | null>(null);
  const [loadingCount, setLoadingCount] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [phase, setPhase] = useState<ExportPhase>('idle');
  const [quality, setQuality] = useState<VideoQuality>('high');
  const [method, setMethod] = useState<ExportMethod | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<(ExportResult & { name: string }) | null>(null);
  const [exportError, setExportError] = useState('');

  // 旁白：音频库与 AI 配音状态（音频不进撤销历史，撤销只改变镜头引用的音频）
  const [clips, setClips] = useState<Map<string, AudioClip>>(() => new Map());
  const [engine, setEngine] = useState<EngineState>(engineState);
  const [cb, setCb] = useState<CbState>(cbState);
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  const [narrationErrors, setNarrationErrors] = useState<Map<string, string>>(() => new Map());
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [scriptOpen, setScriptOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const clipsRef = useRef<Map<string, AudioClip>>(clips);
  const batchCancelRef = useRef(false);
  const voicePreviewRef = useRef<Map<string, AudioClip>>(new Map());

  const inputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef(doc);
  const imagesRef = useRef<SourceImage[]>([]);
  const lastCommitRef = useRef<{ key: string; at: number } | null>(null);
  const anchorRef = useRef<string | null>(null);
  const timeRef = useRef(0);
  const idRef = useRef(0);
  const loadingRef = useRef(false);
  const cancelRef = useRef(false);
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => undefined);

  docRef.current = doc;
  imagesRef.current = images;
  timeRef.current = time;

  const imageMap = useMemo(() => new Map(images.map((img) => [img.id, img])), [images]);
  const frame = outputSize(settings.ratio, settings.resolution);
  const timeline = useMemo(() => computeTimeline(doc.shots), [doc.shots]);
  const duration = timeline.duration;
  const tooLong = duration > MAX_DURATION;
  const clipDuration = useCallback((id: string) => clipsRef.current.get(id)?.duration, []);
  const spans = useMemo(() => narrationSpans(timeline, (id) => clips.get(id)?.duration), [timeline, clips]);

  useEffect(() => subscribeEngine(setEngine), []);
  useEffect(() => subscribeCb(setCb), []);

  const addClip = useCallback((clip: AudioClip) => {
    const next = new Map(clipsRef.current);
    next.set(clip.id, clip);
    clipsRef.current = next; // 先同步更新引用，紧接着的提交就能按新音频计算时长
    setClips(next);
  }, []);

  const previewScale = Math.min(1, PREVIEW_LONG / Math.max(frame.width, frame.height));
  const previewW = Math.max(2, Math.round(frame.width * previewScale));
  const previewH = Math.max(2, Math.round(frame.height * previewScale));
  const previewScene: RenderScene = useMemo(
    () => ({
      width: previewW,
      height: previewH,
      settings,
      timeline,
      images: new Map<string, CollageImage>(images.map((img) => [img.id, img.preview])),
      clipDuration: (id: string) => clips.get(id)?.duration,
    }),
    [previewW, previewH, settings, timeline, images, clips]
  );

  const selectedShots = useMemo(() => doc.shots.filter((s) => selected.has(s.id)), [doc.shots, selected]);
  const selectedImages = selectedShots.filter(isImageShot);
  const selectedCard = selectedShots.length === 1 && selectedShots[0].kind === 'card' ? selectedShots[0] : null;
  const hasIntro = doc.shots[0]?.kind === 'card' && doc.shots[0].role === 'intro';
  const lastShot = doc.shots[doc.shots.length - 1];
  const hasOutro = lastShot?.kind === 'card' && lastShot.role === 'outro';
  const currentIndex = timeline.items.length > 0 ? itemIndexAt(timeline, time) : -1;

  // ---------- 撤销历史 ----------

  const commit = useCallback((update: (d: Doc) => Doc, key?: string) => {
    const now = performance.now();
    const last = lastCommitRef.current;
    const merge = !!key && !!last && last.key === key && now - last.at < MERGE_WINDOW_MS;
    lastCommitRef.current = key ? { key, at: now } : null;
    setHistory((h) => {
      const updated = update(h.present);
      if (updated === h.present) return h;
      // 每次修改后都重新对齐“时长跟随旁白”的镜头，转场、音频、开关怎么变都保持一致
      const fitted = fitNarratedDurations(updated.shots, clipDuration);
      const next = fitted === updated.shots ? updated : { ...updated, shots: fitted };
      return { past: merge ? h.past : [...h.past.slice(-HISTORY_LIMIT + 1), h.present], present: next, future: [] };
    });
  }, [clipDuration]);

  const undo = useCallback(() => {
    lastCommitRef.current = null;
    setHistory((h) => (h.past.length === 0 ? h : { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }));
  }, []);

  const redo = useCallback(() => {
    lastCommitRef.current = null;
    setHistory((h) => (h.future.length === 0 ? h : { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }));
  }, []);

  const showNotice = useCallback((next: Notice) => setNotice(next), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(
    () => () => {
      cancelRef.current = true;
      imagesRef.current.forEach((img) => URL.revokeObjectURL(img.url));
    },
    []
  );

  useEffect(() => {
    if (time > duration) setTime(duration);
  }, [duration, time]);

  // ---------- 预览绘制与播放 ----------

  useEffect(() => {
    if (playing) return;
    const canvas = previewRef.current;
    if (!canvas) return;
    const frameId = window.requestAnimationFrame(() => {
      canvas.width = previewScene.width;
      canvas.height = previewScene.height;
      const ctx = canvas.getContext('2d');
      if (ctx) drawFrame(ctx, previewScene, time, { safeArea });
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [playing, previewScene, time, safeArea, compact, images.length]);

  useEffect(() => {
    if (!playing) return;
    const canvas = previewRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    canvas.width = previewScene.width;
    canvas.height = previewScene.height;
    stopAudition();
    // 画面和旁白都从同一时刻起播；编辑导致场景变化时会重新起播，两者保持同步
    const audio: PlaybackHandle = playNarration(spans, clipsRef.current, timeRef.current);
    const startAt = performance.now() - timeRef.current * 1000;
    let frameId = 0;
    const tick = () => {
      const t = Math.min(previewScene.timeline.duration, (performance.now() - startAt) / 1000);
      drawFrame(ctx, previewScene, t, { safeArea });
      setTime(t);
      if (t >= previewScene.timeline.duration) {
        setPlaying(false);
        return;
      }
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(frameId);
      audio.stop();
    };
  }, [playing, previewScene, safeArea, spans]);

  const togglePlay = useCallback(() => {
    if (duration <= 0) return;
    setPlaying((p) => {
      if (!p && timeRef.current >= duration - 0.01) {
        timeRef.current = 0;
        setTime(0);
      }
      return !p;
    });
  }, [duration]);

  const seek = useCallback((t: number) => {
    setPlaying(false);
    setTime(t);
  }, []);

  const jump = (dir: -1 | 1) => {
    if (currentIndex < 0) return;
    const settled = settledTime(timeline, currentIndex);
    let target = currentIndex + dir;
    if (dir < 0 && time > settled + 0.05) target = currentIndex;
    target = Math.min(timeline.items.length - 1, Math.max(0, target));
    seek(settledTime(timeline, target));
  };

  // ---------- 素材 ----------

  const addFiles = useCallback(
    async (files: File[]) => {
      if (loadingRef.current || files.length === 0) return;
      const usable = files.filter((file) => file.type.startsWith('image/') && file.type !== 'image/svg+xml');
      const tooBig = usable.filter((file) => file.size > MAX_FILE_SIZE).length;
      const sized = usable.filter((file) => file.size <= MAX_FILE_SIZE).sort((a, b) => compareFileName(a.name, b.name));
      const room = Math.max(0, MAX_IMAGES - imagesRef.current.length);
      const accepted = sized.slice(0, room);
      const problems: string[] = [];
      if (files.length - usable.length > 0) problems.push(`${files.length - usable.length} 个文件不是位图，已跳过`);
      if (tooBig > 0) problems.push(`${tooBig} 张超过 ${MAX_FILE_MB} MB，已跳过`);
      if (sized.length > accepted.length) problems.push(`最多 ${MAX_IMAGES} 张，多出的 ${sized.length - accepted.length} 张已忽略`);

      loadingRef.current = true;
      setLoadingCount(accepted.length);
      const loaded: SourceImage[] = [];
      for (const file of accepted) {
        try {
          idRef.current += 1;
          loaded.push(await loadSourceImage(file, `img-${idRef.current}`));
        } catch (error) {
          problems.push(toMessage(error));
        }
        setLoadingCount(accepted.length - loaded.length);
      }

      // 分格比较耗时，放在提交之外，避免 React 重复调用更新函数时重复计算
      const current = docRef.current;
      const frameNow = outputSize(current.settings.ratio, current.settings.resolution);
      let index = current.shots.filter(isImageShot).length;
      let split = 0;
      const added = loaded.flatMap((image) => {
        const rects = current.settings.autoSplit ? detectPanels(image.preview, current.settings.readingOrder) : [FULL_RECT];
        if (rects.length > 1) split += 1;
        const shots = makeImageShots({ image, rects, template: current.settings.template, frame: frameNow, startIndex: index, voice: current.settings });
        index += shots.length;
        return shots;
      });

      setImages((prev) => [...prev, ...loaded]);
      if (added.length > 0) commit((d) => ({ ...d, shots: insertBeforeOutro(d.shots, added) }));
      setLoadingCount(0);
      loadingRef.current = false;

      if (problems.length > 0) showNotice({ type: 'error', text: problems.join('；') });
      else if (loaded.length > 0)
        showNotice({
          type: 'info',
          text: `已添加 ${loaded.length} 张图片，生成 ${added.length} 个镜头${split > 0 ? `（${split} 张自动分格）` : ''}`,
        });
    },
    [commit, showNotice]
  );

  const pickFiles = () => inputRef.current?.click();

  const clearProject = () => {
    setPlaying(false);
    batchCancelRef.current = true;
    stopAudition();
    imagesRef.current.forEach((img) => URL.revokeObjectURL(img.url));
    setImages([]);
    clipsRef.current = new Map();
    setClips(clipsRef.current);
    setNarrationErrors(new Map());
    setHistory({ past: [], present: { shots: [], settings: { ...docRef.current.settings } }, future: [] });
    setSelected(new Set());
    setTab('project');
    setTime(0);
    setNotice(null);
  };

  // ---------- 选择与编辑 ----------

  const select = (id: string, mode: SelectMode) => {
    const ids = doc.shots.map((s) => s.id);
    setSelected((prev) => {
      if (mode === 'toggle') {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }
      if (mode === 'range' && anchorRef.current && ids.includes(anchorRef.current)) {
        const a = ids.indexOf(anchorRef.current);
        const b = ids.indexOf(id);
        return new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
      }
      return new Set([id]);
    });
    if (mode !== 'range') anchorRef.current = id;
    setTab('shot');
    setFocus(null);
    if (mode === 'single') {
      const index = ids.indexOf(id);
      if (index >= 0) seek(settledTime(timeline, index));
    }
  };

  const focusShot = (id: string, section: FocusSection) => {
    select(id, 'single');
    setFocus({ section, nonce: Date.now() });
  };

  const selectionKey = [...selected].sort().join(',');

  const patchImages = (patch: ImagePatch | ((shot: ImageShot) => ImagePatch), key?: string) => {
    const ids = new Set(selectedImages.map((s) => s.id));
    commit(
      (d) => ({
        ...d,
        shots: d.shots.map((s) => (s.kind === 'image' && ids.has(s.id) ? { ...s, ...(typeof patch === 'function' ? patch(s) : patch) } : s)),
      }),
      key ? `${key}:${selectionKey}` : undefined
    );
  };

  const patchCard = (id: string, patch: CardPatch, key?: string) =>
    commit((d) => ({ ...d, shots: d.shots.map((s) => (s.kind === 'card' && s.id === id ? { ...s, ...patch } : s)) }), key ? `${key}:${id}` : undefined);

  const patchSettings = (patch: Partial<ProjectSettings>, key?: string) =>
    commit((d) => ({ ...d, settings: { ...d.settings, ...patch } }), key ? `settings-${key}` : undefined);

  const duplicateSelected = () => {
    if (selectedImages.length === 0) return;
    // 副本在更新函数之外生成，React 重复调用更新函数时 id 保持一致
    const copies = new Map<string, ImageShot>(selectedImages.map((s) => [s.id, { ...s, id: newId('shot'), caption: { ...s.caption } }]));
    commit((d) => ({
      ...d,
      shots: d.shots.flatMap((s) => {
        const copy = copies.get(s.id);
        return copy ? [s, copy] : [s];
      }),
    }));
    setSelected(new Set([...copies.values()].map((c) => c.id)));
  };

  const deleteSelected = () => {
    if (selected.size === 0) return;
    const ids = new Set(selected);
    commit((d) => ({ ...d, shots: d.shots.filter((s) => !ids.has(s.id)) }));
    setSelected(new Set());
    setTab('project');
    showNotice({ type: 'info', text: `已删除 ${ids.size} 个镜头`, undo: true });
  };

  const moveShot = (from: number, to: number) =>
    commit((d) => {
      const lo = d.shots[0]?.kind === 'card' ? 1 : 0;
      const last = d.shots[d.shots.length - 1];
      const hi = d.shots.length - 1 - (last?.kind === 'card' && last.role === 'outro' ? 1 : 0);
      const target = Math.min(hi, Math.max(lo, to));
      if (from === target || d.shots[from]?.kind !== 'image') return d;
      const next = d.shots.slice();
      const [picked] = next.splice(from, 1);
      next.splice(target, 0, picked);
      return { ...d, shots: next };
    });

  const toggleCard = (role: 'intro' | 'outro', on: boolean) => {
    const card = on ? makeCard(role, docRef.current.settings, imagesRef.current[0]?.id ?? null) : null;
    commit((d) => {
      const rest = d.shots.filter((s) => !(s.kind === 'card' && s.role === role));
      if (!card) return { ...d, shots: rest };
      return { ...d, shots: role === 'intro' ? [card, ...rest] : [...rest, card] };
    });
  };

  const applyTemplateKey = (key: TemplateKey) => {
    commit((d) => applyTemplate(d, key, imageMap));
    showNotice({ type: 'info', text: `已套用「${templateOf(key).name}」到全部镜头`, undo: true });
  };

  const resplitAll = () => {
    const current = docRef.current;
    const plan = imagesRef.current
      .filter((img) => current.shots.some((s) => s.kind === 'image' && s.imageId === img.id))
      .map((img) => ({ img, rects: detectPanels(img.preview, current.settings.readingOrder) }));
    commit((d) => plan.reduce((acc, { img, rects }) => rebuildImage(acc, img, rects), d));
    showNotice({ type: 'info', text: `已重新分格 ${plan.length} 张图片`, undo: true });
  };

  const applySplit = (rects: Rect[]) => {
    const image = splitFor ? imageMap.get(splitFor) : undefined;
    setSplitFor(null);
    if (!image) return;
    commit((d) => rebuildImage(d, image, rects));
    setSelected(new Set());
    showNotice({ type: 'info', text: `${image.name} 已分为 ${rects.length} 个镜头`, undo: true });
  };

  // ---------- 旁白配音 ----------

  const patchNarration = useCallback(
    (shotId: string, patch: Partial<Narration>) =>
      commit((d) => ({ ...d, shots: d.shots.map((s) => (s.id === shotId ? { ...s, narration: { ...s.narration, ...patch } } : s)) })),
    [commit]
  );

  const setShotError = useCallback((shotId: string, message: string | null) => {
    setNarrationErrors((prev) => {
      if (!message && !prev.has(shotId)) return prev;
      const next = new Map(prev);
      if (message) next.set(shotId, message);
      else next.delete(shotId);
      return next;
    });
  }, []);

  // 封面图读入图片库（不生成镜头），返回图片 id 供片头片尾引用
  const uploadCover = useCallback(async (file: File): Promise<string> => {
    if (file.size > MAX_FILE_SIZE) throw new Error(`图片超过 ${MAX_FILE_MB} MB，请压缩后再上传`);
    idRef.current += 1;
    const image = await loadSourceImage(file, `img-${idRef.current}`);
    imagesRef.current = [...imagesRef.current, image];
    setImages(imagesRef.current);
    return image.id;
  }, []);

  const loadEngine = useCallback(() => {
    void ensureEngine().catch(() => undefined); // 失败信息已写进引擎状态，由界面展示
  }, []);

  /*generateNarration
   *@Description: 按顺序为镜头生成 AI 配音; 多个镜头时显示批量进度, 可在两段之间停止; 合成时读取镜头的最新文字
   */
  const generateNarration = useCallback(
    async (shotIds: string[]) => {
      const ids = shotIds.filter((id) => !busy.has(id));
      if (ids.length === 0) return;
      const isBatch = ids.length > 1;
      if (isBatch) {
        batchCancelRef.current = false;
        setBatch({ done: 0, total: ids.length });
      }
      setBusy((prev) => new Set([...prev, ...ids]));
      let done = 0;
      let failed = 0;
      for (const id of ids) {
        if (isBatch && batchCancelRef.current) break;
        const shot = docRef.current.shots.find((s) => s.id === id);
        const text = shot?.narration.text.trim() ?? '';
        try {
          if (!shot || !text) throw new Error('旁白文字为空');
          const n = shot.narration;
          const key = narrationKey(n);
          let clip: AudioClip;
          if (n.engine === 'chatterbox') {
            clip = await clipFromBlob(newId('aud'), await synthesizeCb({ text, voiceId: n.cbVoice, speed: n.speed }));
          } else {
            const res = await synthesize({ text, sid: n.voice, speed: n.speed });
            if (res.samples.length === 0) throw new Error('没有合成出声音，请检查文字内容');
            clip = clipFromSamples(newId('aud'), res.samples, res.sampleRate);
          }
          addClip(clip);
          patchNarration(id, { audioId: clip.id, audioKey: key, source: 'tts', fileName: '' });
          setShotError(id, null);
        } catch (error) {
          failed += 1;
          setShotError(id, `配音失败：${toMessage(error)}`);
        } finally {
          done += 1;
          setBusy((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          if (isBatch) setBatch({ done, total: ids.length });
        }
      }
      if (isBatch) {
        setBatch(null);
        setBusy((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        const stopped = batchCancelRef.current && done < ids.length;
        showNotice({
          type: failed > 0 ? 'error' : 'info',
          text: stopped ? `已停止，完成 ${done} / ${ids.length} 个镜头` : failed > 0 ? `${done - failed} 个镜头配音完成，${failed} 个失败` : `${done} 个镜头配音完成`,
        });
      }
    },
    [busy, addClip, patchNarration, setShotError, showNotice]
  );

  const previewVoice = useCallback(async (spec: VoiceSpec) => {
    const key = spec.engine === 'chatterbox' ? `cb|${spec.cbVoice}|${spec.speed.toFixed(2)}` : `${spec.voice}|${spec.speed.toFixed(2)}`;
    let clip = voicePreviewRef.current.get(key);
    if (!clip) {
      if (spec.engine === 'chatterbox') {
        clip = await clipFromBlob(`preview-${key}`, await synthesizeCb({ text: VOICE_SAMPLE_TEXT, voiceId: spec.cbVoice, speed: spec.speed }));
      } else {
        const res = await synthesize({ text: VOICE_SAMPLE_TEXT, sid: spec.voice, speed: spec.speed });
        clip = clipFromSamples(`preview-${key}`, res.samples, res.sampleRate);
      }
      voicePreviewRef.current.set(key, clip);
    }
    auditionClip(clip);
  }, []);

  const attachBlob = useCallback(
    async (shotId: string, blob: Blob, source: 'record' | 'upload', fileName: string) => {
      const clip = await clipFromBlob(newId('aud'), blob);
      addClip(clip);
      patchNarration(shotId, { audioId: clip.id, audioKey: '', source, fileName });
      setShotError(shotId, null);
    },
    [addClip, patchNarration, setShotError]
  );

  const narrationApi: NarrationApi = {
    clips,
    engine,
    busy,
    errors: narrationErrors,
    batch,
    generate: (ids) => void generateNarration(ids),
    cancelBatch: () => {
      batchCancelRef.current = true;
    },
    loadEngine,
    previewVoice: (spec) => previewVoice(spec).catch((error) => showNotice({ type: 'error', text: `试听失败：${toMessage(error)}` })),
    cb,
    connectCb: (url) => void connectCb(url),
    uploadReference: uploadCbReference,
    attachBlob,
    removeAudio: (shotId) => {
      stopAudition();
      patchNarration(shotId, { audioId: null, audioKey: '', fileName: '' });
    },
    aiRewrite: (shotId, mode, includeImage, signal) => {
      // 上下文取请求时的最新文档：前后镜头的旁白和视频标题，帮助 AI 写得连贯
      const { shots, settings: s } = docRef.current;
      const i = shots.findIndex((x) => x.id === shotId);
      const shot = shots[i];
      if (!shot) return Promise.reject(new Error('镜头已被删除'));
      let image = '';
      if (includeImage && shot.kind === 'image') {
        const src = imagesRef.current.find((img) => img.id === shot.imageId);
        if (src) image = cropToDataUrl(src.preview, shot.crop);
      }
      return requestRewrite(
        {
          mode,
          text: shot.narration.text,
          topic: s.title,
          prev: shots[i - 1]?.narration.text ?? '',
          next: shots[i + 1]?.narration.text ?? '',
          image: image || undefined,
          includeImage: !!image,
        },
        signal
      );
    },
  };

  const narrationStats = useMemo<NarrationStats>(() => {
    const withText = doc.shots.filter((s) => s.narration.text.trim());
    const tts = withText.filter((s) => s.narration.source === 'tts');
    const missing = (s: Shot) => !s.narration.audioId || !clips.has(s.narration.audioId);
    return {
      withText: withText.length,
      imageWithText: withText.filter((s) => s.kind === 'image').length,
      needAudio: tts.filter((s) => missing(s) || narrationStale(s.narration)).map((s) => s.id),
      stale: tts.filter((s) => !missing(s) && narrationStale(s.narration)).map((s) => s.id),
      failed: tts.filter((s) => narrationErrors.has(s.id)).map((s) => s.id),
      regenAll: tts.map((s) => s.id),
    };
  }, [doc.shots, clips, narrationErrors]);

  // 项目面板的镜头配音清单：每个镜头一行，状态从文字、音频和生成结果推出来
  const narrationRows = useMemo<NarrationRow[]>(
    () =>
      doc.shots.flatMap((s, i) => {
        const n = s.narration;
        const clip = n.audioId ? clips.get(n.audioId) : undefined;
        const hasText = n.text.trim().length > 0;
        if (s.kind === 'card' && !hasText && !clip) return [];
        let status: RowStatus;
        if (busy.has(s.id)) status = 'busy';
        else if (n.source !== 'tts') status = 'manual';
        else if (!hasText) status = 'empty';
        else if (narrationErrors.has(s.id)) status = 'failed';
        else if (!clip) status = 'pending';
        else status = narrationStale(n) ? 'stale' : 'fresh';
        const image = s.kind === 'image' ? imageMap.get(s.imageId) : undefined;
        return [
          {
            id: s.id,
            index: i + 1,
            thumb: image && s.kind === 'image' ? shotThumb(image.preview, s.crop) : '',
            text: n.text,
            status,
            error: narrationErrors.get(s.id),
            clip,
            volume: n.volume,
          },
        ];
      }),
    [doc.shots, clips, busy, narrationErrors, imageMap]
  );

  const scriptShots = useMemo<ScriptShotInfo[]>(
    () =>
      doc.shots.flatMap((s, i) => {
        if (s.kind !== 'image') return [];
        const image = imageMap.get(s.imageId);
        return [{ id: s.id, index: i + 1, thumb: image ? shotThumb(image.preview, s.crop) : '', hasText: s.narration.text.trim().length > 0 }];
      }),
    [doc.shots, imageMap]
  );

  const importScript = (rows: ScriptRow[]) => {
    const byId = new Map(rows.map((r) => [r.shotId, r.text]));
    commit((d) => ({
      ...d,
      shots: d.shots.map((s) => {
        const text = byId.get(s.id);
        return text === undefined ? s : { ...s, narration: { ...s.narration, text } };
      }),
    }));
    setScriptOpen(false);
    showNotice({ type: 'info', text: `已导入 ${rows.length} 段文稿，接下来选好声音就可以生成配音`, undo: true });
  };

  // AI 制作方案只处理图片镜头，index 是时间轴序号（含片头卡），应用时按序号对回镜头
  const aiShots = useMemo<AIShotInfo[]>(
    () =>
      aiOpen
        ? doc.shots.flatMap((s, i) => {
          if (s.kind !== 'image') return [];
          const image = imageMap.get(s.imageId);
          return [
            {
              index: i + 1,
              thumb: image ? shotThumb(image.preview, s.crop) : '',
              narration: s.narration.text,
              caption: s.caption.text,
              tall: !!image && isTallPanel(image.full, s.crop, frame),
            },
          ];
        })
        : [],
    [aiOpen, doc.shots, imageMap, frame]
  );

  const aiShotImage = (index: number): string => {
    const shot = docRef.current.shots[index - 1];
    if (!shot || shot.kind !== 'image') return '';
    const image = imagesRef.current.find((img) => img.id === shot.imageId);
    return image ? cropToDataUrl(image.preview, shot.crop) : '';
  };

  const applyAIPlan = (plan: StoryboardResp, picked: Set<number>, parts: ApplyParts) => {
    const secondsPerScreen = secondsPerScreenOf(docRef.current.settings.template);
    const scrollSeconds = (shot: Shot) => {
      if (shot.kind !== 'image') return undefined;
      const image = imagesRef.current.find((img) => img.id === shot.imageId);
      return image ? scrollDuration(image.full, shot.crop, frame, secondsPerScreen) : undefined;
    };
    // 先在更新函数外算好结果，React 重复调用更新函数时结果一致
    const { doc: next, changed } = applyStoryboardPlan(docRef.current, { plan, picked, parts, scrollSeconds });
    setAiOpen(false);
    if (next === docRef.current) {
      showNotice({ type: 'info', text: 'AI 方案与当前内容一致，没有需要修改的地方' });
      return;
    }
    commit(() => next);
    const audioHint = parts.narration ? '，改过旁白的镜头需要重新生成配音' : '';
    showNotice({ type: 'info', text: `已应用 AI 方案到 ${changed} 个镜头${audioHint}`, undo: true });
  };

  const applyVoiceToAll = () => {
    const { voice, speed, engine: ttsEngine, cbVoice } = docRef.current.settings;
    commit((d) => ({
      ...d,
      shots: d.shots.map((s) => (s.narration.source === 'tts' ? { ...s, narration: { ...s.narration, voice, speed, engine: ttsEngine, cbVoice } } : s)),
    }));
    showNotice({ type: 'info', text: '已应用到所有 AI 配音镜头，需要重新生成配音才会生效', undo: true });
  };

  useEffect(
    () => () => {
      batchCancelRef.current = true;
      stopAudition();
    },
    []
  );

  // ---------- 导出 ----------

  const openExport = () => {
    if (duration <= 0) return;
    setPlaying(false);
    setPhase('idle');
    setResult(null);
    setExportError('');
    setExportOpen(true);
  };

  useEffect(() => {
    if (!exportOpen || phase === 'running') return;
    let stale = false;
    setMethod(null);
    void detectExportMethod(frame.width, frame.height, quality).then((m) => {
      if (!stale) setMethod(m);
    });
    return () => {
      stale = true;
    };
  }, [exportOpen, frame.width, frame.height, quality]); // eslint-disable-line react-hooks/exhaustive-deps

  const startExport = async () => {
    if (tooLong) {
      setPhase('error');
      setExportError(`视频时长 ${formatDuration(duration)} 超过 ${formatDuration(MAX_DURATION)} 上限，请删减镜头或缩短时长后分段导出`);
      return;
    }
    cancelRef.current = false;
    setPhase('running');
    setProgress(0);
    setExportError('');
    try {
      const detected = method ?? (await detectExportMethod(frame.width, frame.height, quality));
      const scene: RenderScene = {
        width: frame.width,
        height: frame.height,
        settings,
        timeline,
        images: new Map<string, CollageImage>(images.map((img) => [img.id, img.full])),
        clipDuration,
      };
      const audio = await mixNarration(spans, clipsRef.current, duration);
      const out = await exportVideo(
        { width: frame.width, height: frame.height, fps: Number(settings.fps), duration, draw: (ctx, t) => drawFrame(ctx, scene, t), audio },
        detected,
        { quality, onProgress: setProgress, isCancelled: () => cancelRef.current }
      );
      const name = `${safeFileName(settings.title)}-${frame.width}x${frame.height}.${out.ext}`;
      downloadBlob(out.blob, name);
      setResult({ ...out, name });
      setPhase('done');
    } catch (error) {
      if (error instanceof ExportCancelledError) {
        setPhase('idle');
        return;
      }
      setExportError(toMessage(error));
      setPhase('error');
    }
  };

  // ---------- 快捷键 ----------

  keyHandlerRef.current = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    if (splitFor || exportOpen || aiOpen || compact || images.length === 0) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      redo();
    } else if (mod && key === 'd') {
      e.preventDefault();
      duplicateSelected();
    } else if (e.key === ' ') {
      e.preventDefault();
      togglePlay();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selected.size > 0) {
        e.preventDefault();
        deleteSelected();
      }
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      jump(e.key === 'ArrowLeft' ? -1 : 1);
    } else if (e.key === 'Escape') {
      setSelected(new Set());
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------- 渲染 ----------

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif"
      style={{ display: 'none' }}
      onChange={(e) => {
        void addFiles(Array.from(e.target.files || []));
        e.target.value = '';
      }}
    />
  );

  const noticeEl = notice && (
    <div className={`vm-toast ${notice.type}`} role="status">
      <span>{notice.text}</span>
      {notice.undo && (
        <button
          type="button"
          onClick={() => {
            undo();
            setNotice(null);
          }}
        >
          撤销
        </button>
      )}
    </div>
  );

  if (images.length === 0) {
    return (
      <div className="vm vm-empty" ref={setRootEl}>
        {fileInput}
        <div className="vm-hero">
          <h2>把漫画变成短视频</h2>
          <p>导入一话漫画，自动拆成一格一格的镜头，配上运镜、转场和字幕，导出 MP4。</p>
        </div>
        <ImageDropzone
          multiple
          loading={loadingCount > 0}
          hasError={notice?.type === 'error'}
          maxMb={MAX_FILE_MB}
          onPick={pickFiles}
          onFiles={(files) => void addFiles(files)}
        />
        {notice?.type === 'error' && <div className="vm-error">{notice.text}</div>}
        <div className="vm-features">
          <div>
            <Icon name="split" size={20} />
            <strong>自动分格</strong>
            <span>按格间留白拆分长条漫画，每格一个镜头，可手动微调</span>
          </div>
          <div>
            <Icon name="film" size={20} />
            <strong>逐镜头编辑</strong>
            <span>单独设置时长、推拉摇移、转场和字幕，支持多选批量修改</span>
          </div>
          <div>
            <Icon name="check" size={20} />
            <strong>一键模板</strong>
            <span>快节奏、沉浸阅读、电影感，套用后仍可逐个调整</span>
          </div>
        </div>
      </div>
    );
  }

  const stage = (
    <div className="vm-stage">
      <div className="vm-canvas-wrap">
        <canvas ref={previewRef} className="vm-canvas" onClick={togglePlay} aria-label="视频预览，点击播放或暂停" />
      </div>
      <div className="vm-transport">
        <div className="vm-transport-left">
          <span className="vm-timecode">
            {formatDuration(time)}
            <em> / {formatDuration(duration)}</em>
          </span>
        </div>
        <div className="vm-transport-center">
          <button type="button" className="vm-icon-btn" aria-label="上一个镜头" title="上一个镜头（←）" onClick={() => jump(-1)}>
            <Icon name="prev" />
          </button>
          <button type="button" className="vm-play" aria-label={playing ? '暂停' : '播放'} title="播放 / 暂停（空格）" onClick={togglePlay}>
            <Icon name={playing ? 'pause' : 'play'} size={20} />
          </button>
          <button type="button" className="vm-icon-btn" aria-label="下一个镜头" title="下一个镜头（→）" onClick={() => jump(1)}>
            <Icon name="next" />
          </button>
        </div>
        <div className="vm-transport-right">
          {currentIndex >= 0 && (
            <span className="vm-shot-pos">
              镜头 {currentIndex + 1} / {timeline.items.length}
            </span>
          )}
          <button
            type="button"
            className={`vm-icon-btn ${safeArea ? 'on' : ''}`}
            aria-pressed={safeArea}
            title="显示字幕安全区（避开平台界面遮挡）"
            aria-label="安全区"
            onClick={() => setSafeArea((v) => !v)}
          >
            <Icon name="safe" />
          </button>
        </div>
      </div>
      {compact && (
        <input
          className="rf-slider vm-scrub"
          type="range"
          min={0}
          max={Math.max(0.01, duration)}
          step={0.01}
          value={Math.min(time, duration)}
          aria-label="播放进度"
          style={{ '--rf-pct': `${duration > 0 ? (Math.min(time, duration) / duration) * 100 : 0}%` } as React.CSSProperties}
          onChange={(e) => seek(Number(e.target.value))}
        />
      )}
      {noticeEl}
    </div>
  );

  const exportButton = (
    <button type="button" className="vm-primary" onClick={openExport} disabled={duration <= 0}>
      <Icon name="download" size={16} />
      导出视频
    </button>
  );

  const titleInput = (
    <label className="vm-title">
      <Icon name="film" size={18} />
      <input
        value={settings.title}
        maxLength={40}
        placeholder="未命名视频"
        aria-label="视频标题"
        onChange={(e) => patchSettings({ title: e.target.value }, 'title')}
      />
    </label>
  );

  const ratioControl = <SegmentedControl size="sm" ariaLabel="画面比例" value={settings.ratio} options={RATIO_OPTIONS} onChange={(v) => patchSettings({ ratio: v })} />;

  const exportModal = exportOpen && (
    <div className="vm-modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && phase !== 'running' && setExportOpen(false)}>
      <div className="vm-modal vm-export" role="dialog" aria-modal="true" aria-label="导出视频">
        <div className="vm-modal-head">
          <div>
            <h3>导出视频</h3>
            <p>
              {frame.width} × {frame.height} · {settings.fps} 帧 · {formatDuration(duration)} · {timeline.items.length} 个镜头
              {spans.length > 0 ? ` · ${spans.length} 段旁白` : ' · 无声音'}
            </p>
          </div>
          {phase !== 'running' && (
            <button type="button" className="vm-icon-btn" aria-label="关闭" onClick={() => setExportOpen(false)}>
              <Icon name="close" />
            </button>
          )}
        </div>

        {phase === 'done' && result ? (
          <div className="vm-export-done">
            <span className="vm-export-ok">
              <Icon name="check" size={28} />
            </span>
            <strong>导出完成，已开始下载</strong>
            <span>
              {result.name} · {result.codec} · {formatBytes(result.blob.size)}
            </span>
            <div className="vm-modal-foot">
              <button type="button" className="ghost-btn" onClick={() => downloadBlob(result.blob, result.name)}>
                再次下载
              </button>
              <button type="button" className="vm-primary" onClick={() => setExportOpen(false)}>
                完成
              </button>
            </div>
          </div>
        ) : phase === 'running' ? (
          <div className="vm-export-run">
            <div className="vm-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}>
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="vm-export-row">
              <span>
                {method?.kind === 'recorder' ? '正在实时录制' : '正在编码'} · {Math.round(progress * 100)}%
              </span>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  cancelRef.current = true;
                }}
              >
                取消
              </button>
            </div>
            <div className="rf-hint">导出期间请保持本页在前台。</div>
          </div>
        ) : (
          <>
            <div className="vm-export-grid">
              <div className="vm-field">
                <span className="vm-label">清晰度</span>
                <SegmentedControl size="sm" ariaLabel="清晰度" value={settings.resolution} options={RESOLUTION_OPTIONS} onChange={(v) => patchSettings({ resolution: v })} />
              </div>
              <div className="vm-field">
                <span className="vm-label">帧率</span>
                <SegmentedControl size="sm" ariaLabel="帧率" value={settings.fps} options={FPS_OPTIONS} onChange={(v) => patchSettings({ fps: v })} />
              </div>
            </div>
            <div className="vm-field">
              <span className="vm-label">画质</span>
              <SegmentedControl size="sm" ariaLabel="画质" value={quality} options={QUALITY_OPTIONS} onChange={setQuality} />
            </div>
            <div className={`vm-method ${method?.kind === 'none' ? 'warn' : ''}`}>
              {method === null
                ? '正在检测浏览器的视频编码能力…'
                : method.kind === 'webcodecs'
                  ? `使用 ${method.codec.toUpperCase()} 硬件编码，导出比播放快，结果为 MP4。`
                  : method.kind === 'recorder'
                    ? `浏览器不支持快速编码，将按实时速度录制，约需 ${formatDuration(duration)}。`
                    : '当前浏览器无法导出视频，请使用最新版 Chrome 或 Edge。'}
            </div>
            {narrationStats.needAudio.length > 0 && (
              <div className="vm-method warn">
                还有 {narrationStats.needAudio.length} 个镜头的 AI 配音未生成或已过期，导出的视频里这些镜头没有声音或是旧的配音。
                <button
                  type="button"
                  className="vm-link"
                  disabled={!!batch}
                  onClick={() => {
                    setExportOpen(false);
                    setTab('project');
                    void generateNarration(narrationStats.needAudio);
                  }}
                >
                  先去生成
                </button>
              </div>
            )}
            {phase === 'error' && <div className="vm-error">导出失败：{exportError}</div>}
            <div className="vm-modal-foot">
              <button type="button" className="ghost-btn" onClick={() => setExportOpen(false)}>
                取消
              </button>
              <button type="button" className="vm-primary" disabled={!method || method.kind === 'none'} onClick={() => void startExport()}>
                开始导出
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );

  if (compact) {
    return (
      <div className="vm vm-compact" ref={setRootEl}>
        {fileInput}
        <div className="vm-topbar">
          {titleInput}
          {exportButton}
        </div>
        {stage}
        <div className="vm-compact-panel">
          <div className="vm-field">
            <span className="vm-label">画面比例</span>
            {ratioControl}
          </div>
          <div className="vm-field">
            <span className="vm-label">模板</span>
            <TemplatePicker value={settings.template} onApply={applyTemplateKey} />
          </div>
          <button type="button" className="ghost-btn vm-block-btn" onClick={pickFiles} disabled={loadingCount > 0}>
            <Icon name="plus" size={16} />
            {loadingCount > 0 ? `正在读取 ${loadingCount} 张…` : '继续添加图片'}
          </button>
          <div className="rf-hint">逐镜头编辑（时长、运镜、字幕、分格）请在电脑上使用。</div>
        </div>
        {exportModal}
      </div>
    );
  }

  const primary = selectedImages[0];
  const primaryIndex = primary ? doc.shots.indexOf(primary) : -1;
  const shotMeta = (() => {
    if (!primary) return '';
    if (selectedImages.length > 1) return '修改会同时应用到所有选中的镜头';
    const image = imageMap.get(primary.imageId);
    const siblings = doc.shots.filter((s) => s.kind === 'image' && s.imageId === primary.imageId);
    return `${image?.name ?? '图片'} · 第 ${siblings.indexOf(primary) + 1} / ${siblings.length} 格`;
  })();

  const shotTab = selectedCard ? (
    <CardInspector
      card={selectedCard}
      isLast={selectedCard === lastShot}
      images={images}
      focus={focus}
      onPatch={(patch, key) => patchCard(selectedCard.id, patch, key)}
      onRemove={() => {
        toggleCard(selectedCard.role, false);
        setSelected(new Set());
      }}
      narration={narrationApi}
      fps={Number(settings.fps)}
      onUploadCover={uploadCover}
    />
  ) : primary ? (
    <ShotInspector
      key={selectionKey}
      shots={selectedImages}
      label={selectedImages.length > 1 ? `已选 ${selectedImages.length} 个镜头` : `镜头 ${primaryIndex + 1}`}
      meta={shotMeta}
      lastSelected={selectedImages.some((s) => s === lastShot)}
      images={imageMap}
      frame={frame}
      secondsPerScreen={secondsPerScreenOf(settings.template)}
      focus={focus}
      onPatch={patchImages}
      onDuplicate={duplicateSelected}
      onDelete={deleteSelected}
      onEditPanels={() => setSplitFor(primary.imageId)}
      narration={narrationApi}
      fps={Number(settings.fps)}
    />
  ) : (
    <div className="vm-insp-empty">
      <Icon name="film" size={28} />
      <strong>选择一个镜头开始编辑</strong>
      <span>在下方时间轴点击镜头；按住 Ctrl 多选、Shift 连选，可批量修改。</span>
      {doc.shots.length > 0 && (
        <button type="button" className="ghost-btn" onClick={() => select(doc.shots[0].id, 'single')}>
          编辑第一个镜头
        </button>
      )}
    </div>
  );

  const splitImage = splitFor ? imageMap.get(splitFor) : undefined;

  return (
    <div className="vm" ref={setRootEl}>
      {fileInput}
      <header className="vm-topbar">
        {titleInput}
        {/* 顶栏只放影响构图的画面比例；清晰度、帧率属于输出参数，放在导出窗口 */}
        <div className="vm-topbar-center">{ratioControl}</div>
        <div className="vm-topbar-right">
          <button type="button" className="vm-icon-btn" title="撤销（Ctrl+Z）" aria-label="撤销" disabled={history.past.length === 0} onClick={undo}>
            <Icon name="undo" />
          </button>
          <button type="button" className="vm-icon-btn" title="重做（Ctrl+Shift+Z）" aria-label="重做" disabled={history.future.length === 0} onClick={redo}>
            <Icon name="redo" />
          </button>
          <span className="vm-divider" />
          {exportButton}
        </div>
      </header>

      <main className="vm-main">
        {stage}
        <aside className="vm-side">
          <div className="vm-side-tabs">
            <SegmentedControl size="sm" ariaLabel="面板" value={tab} options={TAB_OPTIONS} onChange={setTab} />
          </div>
          <div className="vm-side-body">
            {tab === 'shot' ? (
              shotTab
            ) : (
              <>
                <ProjectPanel
                  settings={settings}
                  hasIntro={hasIntro}
                  hasOutro={hasOutro}
                  onSettings={patchSettings}
                  onApplyTemplate={applyTemplateKey}
                  onToggleCard={toggleCard}
                  onResplitAll={resplitAll}
                  narration={narrationApi}
                  narrationStats={narrationStats}
                  narrationRows={narrationRows}
                  shotCount={scriptShots.length}
                  onApplyVoiceToAll={applyVoiceToAll}
                  onImportScript={() => setScriptOpen(true)}
                  onOpenShot={(id) => focusShot(id, 'narration')}
                  onOpenAI={() => setAiOpen(true)}
                />
                <button type="button" className="vm-danger-link" onClick={clearProject}>
                  清空项目，重新开始
                </button>
              </>
            )}
          </div>
        </aside>
      </main>

      <Timeline
        timeline={timeline}
        images={imageMap}
        clips={clips}
        busy={busy}
        fps={Number(settings.fps)}
        selected={selected}
        time={time}
        pps={pps}
        follow={playing}
        disabled={false}
        onPpsChange={setPps}
        onSelect={select}
        onSeek={seek}
        onMove={moveShot}
        onFocus={focusShot}
        actions={
          <>
            <button type="button" className="vm-tool" onClick={pickFiles} disabled={loadingCount > 0}>
              {loadingCount > 0 ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="plus" size={16} />}
              {loadingCount > 0 ? `读取中 ${loadingCount}` : '添加图片'}
            </button>
            <span className="vm-divider" />
            <button
              type="button"
              className="vm-tool"
              disabled={selectedImages.length !== 1}
              title="调整这张图的分格"
              onClick={() => primary && setSplitFor(primary.imageId)}
            >
              <Icon name="split" size={16} />
              调整分格
            </button>
            <button type="button" className="vm-tool" disabled={selectedImages.length === 0} title="复制（Ctrl+D）" onClick={duplicateSelected}>
              <Icon name="copy" size={16} />
              复制
            </button>
            <button type="button" className="vm-tool" disabled={selected.size === 0} title="删除（Delete）" onClick={deleteSelected}>
              <Icon name="trash" size={16} />
              删除
            </button>
            {tooLong && <span className="vm-warn-chip">超过 {formatDuration(MAX_DURATION)} 上限</span>}
          </>
        }
      />

      {splitImage && (
        <PanelEditor
          image={splitImage}
          rects={doc.shots.filter((s): s is ImageShot => s.kind === 'image' && s.imageId === splitImage.id).map((s) => s.crop)}
          order={settings.readingOrder}
          onApply={applySplit}
          onClose={() => setSplitFor(null)}
        />
      )}
      {exportModal}
      {scriptOpen && <ScriptImport shots={scriptShots} onApply={importScript} onClose={() => setScriptOpen(false)} />}
      {aiOpen && <AIStoryboard shots={aiShots} title={settings.title} getImage={aiShotImage} onApply={applyAIPlan} onClose={() => setAiOpen(false)} />}
    </div>
  );
};

export default ImageToVideo;
