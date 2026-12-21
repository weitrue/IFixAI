import React, { useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl, { SegmentedOption } from '../SegmentedControl';
import {
  ApplyParts,
  EMOTION_LABELS,
  MAX_AI_IMAGES,
  MAX_AI_SHOTS,
  StoryboardLength,
  StoryboardResp,
  getIncludeImages,
  isAbortError,
  requestStoryboard,
  setIncludeImages,
} from './aiAssist';
import { Icon } from './icons';
import { CaptionAnimation, CaptionReveal, MotionKind } from './model';

export interface AIShotInfo {
  index: number; // 在时间轴里的序号，从 1 开始
  thumb: string;
  narration: string;
  caption: string;
  tall: boolean;
}

interface AIStoryboardProps {
  shots: AIShotInfo[]; // 只含图片镜头，按时间轴顺序
  title: string;
  getImage: (index: number) => string; // 生成时才按需压缩画面
  onApply: (plan: StoryboardResp, picked: Set<number>, parts: ApplyParts) => void;
  onClose: () => void;
}

const LENGTH_OPTIONS: SegmentedOption<StoryboardLength>[] = [
  { value: 'short', label: '简短' },
  { value: 'medium', label: '适中' },
  { value: 'long', label: '详细' },
];

const GENRES = ['情感故事', '搞笑日常', '悬疑反转', '热血战斗', '知识科普', '好物种草'];
const TONES = ['轻松', '温暖', '幽默', '紧张', '深情', '激昂'];
const PLATFORMS = ['抖音', '快手', '视频号', 'B站', '小红书'];

const MOTION_LABELS: Record<MotionKind, string> = {
  none: '静止',
  zoomIn: '推近',
  zoomOut: '拉远',
  panLeft: '左移',
  panRight: '右移',
  panUp: '上移',
  panDown: '下移',
  scroll: '长图滚动',
  custom: '自定义',
};
const REVEAL_LABELS: Record<CaptionReveal, string> = { sentence: '整句', word: '逐词' };
const ANIMATION_LABELS: Record<CaptionAnimation, string> = { none: '无动画', fade: '淡入', rise: '上滑', bounce: '弹跳', zoom: '缩放' };

const PART_OPTIONS: { key: keyof ApplyParts; label: string }[] = [
  { key: 'narration', label: '旁白' },
  { key: 'motion', label: '运镜' },
  { key: 'caption', label: '字幕效果' },
  { key: 'title', label: '标题' },
];

const Chips: React.FC<{ label: string; options: string[]; value: string; onChange: (v: string) => void }> = ({ label, options, value, onChange }) => (
  <div className="vm-ai-chips" role="group" aria-label={label}>
    {options.map((o) => (
      <button key={o} type="button" className={value === o ? 'on' : ''} aria-pressed={value === o} onClick={() => onChange(value === o ? '' : o)}>
        {o}
      </button>
    ))}
  </div>
);

/*AIStoryboard
 *@Description: AI 制作方案: 填写主题和风格, 由 AI 为每个镜头写旁白并推荐运镜、字幕效果和标题; 预览后勾选应用, 可撤销
 */
const AIStoryboard: React.FC<AIStoryboardProps> = ({ shots, title, getImage, onApply, onClose }) => {
  const hasText = shots.some((s) => s.narration.trim());
  const [topic, setTopic] = useState(title);
  const [genre, setGenre] = useState('');
  const [tone, setTone] = useState('');
  const [platform, setPlatform] = useState('');
  const [length, setLength] = useState<StoryboardLength>('medium');
  const [keepExisting, setKeepExisting] = useState(hasText);
  const [withImages, setWithImages] = useState(getIncludeImages);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<StoryboardResp | null>(null);
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [parts, setParts] = useState<ApplyParts>({ narration: true, motion: true, caption: true, title: true });
  const abortRef = useRef<AbortController | null>(null);

  const sent = shots.slice(0, MAX_AI_SHOTS);
  const shotByIndex = useMemo(() => new Map(shots.map((s) => [s.index, s])), [shots]);

  useEffect(() => () => abortRef.current?.abort(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleImages = (on: boolean) => {
    setWithImages(on);
    setIncludeImages(on);
  };

  const generate = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const resp = await requestStoryboard(
        {
          topic: topic.trim(),
          genre,
          tone,
          platform,
          length,
          includeImages: withImages,
          keepExisting: hasText && keepExisting,
          shots: sent.map((s, i) => ({
            index: s.index,
            narration: s.narration,
            caption: s.caption,
            tall: s.tall,
            image: withImages && i < MAX_AI_IMAGES ? getImage(s.index) || undefined : undefined,
          })),
        },
        controller.signal
      );
      setPlan(resp);
      setPicked(new Set(resp.shots.map((p) => p.index)));
    } catch (e) {
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  };

  const togglePick = (index: number) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const anyPart = parts.narration || parts.motion || parts.caption;
  const canApply = !!plan && ((anyPart && picked.size > 0) || (parts.title && !!plan.title));

  const form = (
    <>
      <div className="vm-field">
        <span className="vm-label">主题 / 剧情说明</span>
        <textarea
          className="vm-textarea"
          rows={2}
          maxLength={300}
          placeholder="例如：小猫第一次见到雪，从害怕到玩得停不下来"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        />
      </div>
      <div className="vm-field">
        <span className="vm-label">题材</span>
        <Chips label="题材" options={GENRES} value={genre} onChange={setGenre} />
      </div>
      <div className="vm-field">
        <span className="vm-label">语气</span>
        <Chips label="语气" options={TONES} value={tone} onChange={setTone} />
      </div>
      <div className="vm-field">
        <span className="vm-label">发布平台</span>
        <Chips label="发布平台" options={PLATFORMS} value={platform} onChange={setPlatform} />
      </div>
      <div className="vm-field">
        <span className="vm-label">旁白长度</span>
        <SegmentedControl size="sm" ariaLabel="旁白长度" value={length} options={LENGTH_OPTIONS} onChange={setLength} />
      </div>
      {hasText && (
        <label className="vm-ai-check">
          <input type="checkbox" checked={keepExisting} onChange={(e) => setKeepExisting(e.target.checked)} />
          <span>已有旁白的镜头只润色，不重写</span>
        </label>
      )}
      <label className="vm-ai-check">
        <input type="checkbox" checked={withImages} onChange={(e) => toggleImages(e.target.checked)} />
        <span>
          发送镜头画面给 AI
          <small>会把压缩后的缩略图上传到 DeepSeek，AI 能看懂画面，但更慢、消耗更多 Token</small>
        </span>
      </label>
      {shots.length > MAX_AI_SHOTS && <div className="rf-hint vm-hint-warn">一次最多处理 {MAX_AI_SHOTS} 个镜头，只会为前 {MAX_AI_SHOTS} 个生成方案。</div>}
      {withImages && sent.length > MAX_AI_IMAGES && <div className="rf-hint vm-hint-warn">最多发送 {MAX_AI_IMAGES} 张画面，之后的镜头只按文字生成。</div>}
    </>
  );

  const preview = plan && (
    <div className="vm-ai-preview">
      <div className="vm-ai-parts" role="group" aria-label="应用哪些内容">
        <span>应用：</span>
        {PART_OPTIONS.map((o) => (
          <label key={o.key}>
            <input type="checkbox" checked={parts[o.key]} onChange={(e) => setParts((p) => ({ ...p, [o.key]: e.target.checked }))} />
            {o.label}
          </label>
        ))}
      </div>
      {plan.title && (
        <div className={`vm-ai-title${parts.title ? '' : ' off'}`}>
          <em>标题</em>
          <strong>{plan.title}</strong>
        </div>
      )}
      <ul className="vm-ai-list" aria-label="方案预览">
        {plan.shots.map((p) => {
          const shot = shotByIndex.get(p.index);
          const on = picked.has(p.index);
          return (
            <li key={p.index} className={on ? '' : 'off'}>
              <input type="checkbox" checked={on} aria-label={`应用镜头 ${p.index}`} onChange={() => togglePick(p.index)} />
              <span className="vm-script-thumb" style={shot?.thumb ? { backgroundImage: `url(${shot.thumb})` } : undefined}>
                <i>{p.index}</i>
              </span>
              <div className="vm-ai-body">
                {p.narration ? <span className={`vm-ai-text${parts.narration ? '' : ' muted'}`}>{p.narration}</span> : <span className="vm-ai-text muted">（旁白保持不变）</span>}
                {parts.narration && p.narration && shot?.narration.trim() && shot.narration.trim() !== p.narration && <s className="vm-ai-old">{shot.narration}</s>}
                <span className="vm-ai-tags">
                  {p.motion && <b className={parts.motion ? '' : 'muted'}>{MOTION_LABELS[p.motion]}</b>}
                  {p.captionReveal && <b className={parts.caption ? '' : 'muted'}>{REVEAL_LABELS[p.captionReveal]}</b>}
                  {p.captionAnimation && p.captionAnimation !== 'none' && <b className={parts.caption ? '' : 'muted'}>{ANIMATION_LABELS[p.captionAnimation]}</b>}
                  {p.emotion && <b className="emo">{EMOTION_LABELS[p.emotion]}</b>}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="vm-ai-meta">
        {plan.shots.length < sent.length && <span>有 {sent.length - plan.shots.length} 个镜头 AI 没有给出建议，会保持原样。</span>}
        <span>
          {plan.usage.model} · 输入 {plan.usage.promptTokens} / 输出 {plan.usage.completionTokens} Token
        </span>
      </div>
    </div>
  );

  return (
    <div className="vm-modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && !loading && onClose()}>
      <div className="vm-modal vm-ai" role="dialog" aria-modal="true" aria-label="AI 制作方案">
        <div className="vm-modal-head">
          <div>
            <h3>AI 制作方案</h3>
            <p>为 {Math.min(shots.length, MAX_AI_SHOTS)} 个镜头写旁白，推荐运镜和字幕效果。结果只是建议，确认后才会应用，可用 Ctrl+Z 撤销。</p>
          </div>
          <button type="button" className="vm-icon-btn" aria-label="关闭" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <div className="vm-ai-scroll">
          {plan ? preview : form}
          {error && <div className="vm-error">{error}</div>}
        </div>

        <div className="vm-modal-foot">
          {loading ? (
            <>
              <span className="vm-ai-wait">
                <span className="dz-spinner vm-spin" aria-hidden="true" />
                AI 正在生成方案{withImages ? '（带画面会慢一些）' : ''}…
              </span>
              <button type="button" className="ghost-btn" onClick={cancel}>
                取消
              </button>
            </>
          ) : plan ? (
            <>
              <button type="button" className="ghost-btn" onClick={() => setPlan(null)}>
                修改要求
              </button>
              <button type="button" className="ghost-btn" onClick={() => void generate()}>
                重新生成
              </button>
              <button type="button" className="vm-primary" disabled={!canApply} onClick={() => plan && onApply(plan, picked, parts)}>
                {anyPart && picked.size > 0 ? `应用到 ${picked.size} 个镜头` : '应用标题'}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="ghost-btn" onClick={onClose}>
                取消
              </button>
              <button type="button" className="vm-primary" disabled={shots.length === 0} onClick={() => void generate()}>
                <Icon name="sparkle" size={16} />
                生成方案
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default AIStoryboard;
