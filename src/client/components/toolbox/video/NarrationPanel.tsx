import React, { useEffect, useRef, useState } from 'react';
import RangeField from '../RangeField';
import SegmentedControl, { SegmentedOption } from '../SegmentedControl';
import AIRewrite, { AIRewriteFn } from './AIRewrite';
import { AudioClip, Recording, auditionClip, startRecording, stopAudition } from './audio';
import { CB_DOCS_URL, CbState, MAX_REFERENCE_MB, cbSupportsChinese, resolveCbVoice } from './chatterbox';
import { Icon } from './icons';
import { MAX_NARRATION_CHARS, Narration, NarrationSource, Shot, TtsEngine, formatSeconds, narrationStale } from './model';
import { EngineState, MODEL_SIZE_HINT, ZH_VOICES } from './tts';

// 试听或生成时用到的声音：引擎、Kokoro 音色、Chatterbox 音色和语速
export interface VoiceSpec {
  engine: TtsEngine;
  voice: number;
  cbVoice: string;
  speed: number;
}

// 编辑器提供给旁白面板的能力：音频库、AI 配音队列、录音与上传入库
export interface NarrationApi {
  clips: Map<string, AudioClip>;
  engine: EngineState;
  busy: Set<string>; // 正在生成配音的镜头 id
  errors: Map<string, string>; // 镜头 id -> 最近一次失败原因
  batch: { done: number; total: number } | null;
  generate: (shotIds: string[]) => void;
  cancelBatch: () => void;
  loadEngine: () => void;
  previewVoice: (spec: VoiceSpec) => Promise<void>;
  cb: CbState; // Chatterbox 本地服务的连接状态与音色
  connectCb: (url?: string) => void;
  uploadReference: (file: File) => Promise<string>;
  attachBlob: (shotId: string, blob: Blob, source: 'record' | 'upload', fileName: string) => Promise<void>;
  removeAudio: (shotId: string) => void;
  aiRewrite: AIRewriteFn; // AI 写旁白 / 改写旁白
}

export type NarrationPatch = Partial<Narration>;

const SOURCE_OPTIONS: SegmentedOption<NarrationSource>[] = [
  { value: 'tts', label: 'AI 配音' },
  { value: 'record', label: '录音' },
  { value: 'upload', label: '上传音频' },
];

const FEMALE = ZH_VOICES.filter((v) => v.gender === 'female');
const MALE = ZH_VOICES.filter((v) => v.gender === 'male');

// ---------- 小部件 ----------

export const Waveform: React.FC<{ peaks: Float32Array; bars?: number; className?: string }> = ({ peaks, bars = 48, className = '' }) => {
  const step = peaks.length / bars;
  const items: number[] = [];
  for (let i = 0; i < bars; i++) {
    let p = 0;
    for (let k = Math.floor(i * step); k < Math.floor((i + 1) * step); k++) p = Math.max(p, peaks[k] ?? 0);
    items.push(p);
  }
  return (
    <span className={`vm-wave ${className}`} aria-hidden="true">
      {items.map((p, i) => (
        <i key={i} style={{ height: `${Math.max(8, p * 100)}%` }} />
      ))}
    </span>
  );
};

export const VoicePicker: React.FC<{
  value: number;
  disabled?: boolean;
  onChange: (sid: number) => void;
  onPreview: () => void;
  previewing: boolean;
}> = ({ value, disabled, onChange, onPreview, previewing }) => (
  <div className="vm-voice">
    <select className="vm-select" value={value} disabled={disabled} aria-label="音色" onChange={(e) => onChange(Number(e.target.value))}>
      <optgroup label={`女声（${FEMALE.length}）`}>
        {FEMALE.map((v) => (
          <option key={v.sid} value={v.sid}>
            {v.label}
          </option>
        ))}
      </optgroup>
      <optgroup label={`男声（${MALE.length}）`}>
        {MALE.map((v) => (
          <option key={v.sid} value={v.sid}>
            {v.label}
          </option>
        ))}
      </optgroup>
    </select>
    <button type="button" className="ghost-btn vm-voice-try" disabled={disabled || previewing} onClick={onPreview} title="用一句示例试听这个音色">
      {previewing ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="volume" size={16} />}
      试听
    </button>
  </div>
);

export const EngineNotice: React.FC<{ engine: EngineState; onLoad: () => void }> = ({ engine, onLoad }) => {
  if (engine.status === 'ready') return null;
  if (engine.status === 'loading') {
    const pct = engine.total > 0 ? Math.round((engine.loaded / engine.total) * 100) : 0;
    return (
      <div className="vm-engine">
        <div className="vm-engine-row">
          <span>{engine.phase === 'init' ? '正在初始化语音引擎…' : `正在下载语音模型 ${pct}%`}</span>
          {engine.phase !== 'init' && engine.total > 0 && (
            <span className="vm-engine-size">
              {(engine.loaded / 1024 / 1024).toFixed(0)} / {(engine.total / 1024 / 1024).toFixed(0)} MB
            </span>
          )}
        </div>
        <div className="vm-progress thin">
          <span style={{ width: `${engine.phase === 'init' ? 100 : pct}%` }} />
        </div>
      </div>
    );
  }
  if (engine.status === 'error') {
    return (
      <div className="vm-engine error">
        <span>{engine.error}</span>
        <button type="button" className="vm-link" onClick={onLoad}>
          重试
        </button>
      </div>
    );
  }
  return (
    <div className="vm-engine">
      <span>AI 配音在本机浏览器里合成，首次使用需下载语音模型（{MODEL_SIZE_HINT}），之后保存在浏览器中。</span>
      <button type="button" className="vm-link" onClick={onLoad}>
        现在下载
      </button>
    </div>
  );
};

const ENGINE_OPTIONS: SegmentedOption<TtsEngine>[] = [
  { value: 'kokoro', label: 'Kokoro（离线）' },
  { value: 'chatterbox', label: 'Chatterbox（本地服务）' },
];

const CB_MODEL_LABEL: Record<string, string> = { multilingual: '多语言', original: '英文原版', turbo: 'Turbo（英文）' };

interface ChatterboxPickerProps {
  cbVoice: string;
  api: NarrationApi;
  previewing: boolean;
  onPick: (id: string) => void;
  onPreview: () => void;
}

// Chatterbox：连接本机服务、选择预设音色或上传参考音频克隆自己的声音
const ChatterboxPicker: React.FC<ChatterboxPickerProps> = ({ cbVoice, api, previewing, onPick, onPreview }) => {
  const { cb } = api;
  const [url, setUrl] = useState(cb.baseUrl);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cb.status === 'idle') api.connectCb();
  }, [cb.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setUrl(cb.baseUrl), [cb.baseUrl]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    setUploading(true);
    try {
      onPick(await api.uploadReference(file));
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const connectRow = (
    <div className="vm-cb-conn">
      <input
        className="vm-input"
        value={url}
        aria-label="Chatterbox 服务地址"
        placeholder="http://localhost:8004"
        spellCheck={false}
        onChange={(e) => setUrl(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && api.connectCb(url)}
      />
      <button type="button" className="ghost-btn" onClick={() => api.connectCb(url)}>
        连接
      </button>
    </div>
  );

  if (cb.status === 'checking') {
    return (
      <div className="vm-engine">
        <span className="vm-engine-row">
          <span className="dz-spinner vm-spin" aria-hidden="true" />
          正在连接 Chatterbox 服务…
        </span>
      </div>
    );
  }

  if (cb.status !== 'ready') {
    return (
      <div className={`vm-engine ${cb.status === 'error' ? 'error' : ''}`}>
        <span>{cb.status === 'error' ? cb.error : '需要先在本机运行 Chatterbox 服务，文字只会发送到下面这个地址。'}</span>
        {connectRow}
        <a className="vm-link vm-link-left" href={CB_DOCS_URL} target="_blank" rel="noreferrer noopener">
          还没有服务？查看安装说明
        </a>
      </div>
    );
  }

  const value = resolveCbVoice(cbVoice, cb.voices);
  const predefined = cb.voices.filter((v) => v.kind === 'predefined');
  const clones = cb.voices.filter((v) => v.kind === 'clone');
  return (
    <div className="vm-cb">
      {!cbSupportsChinese(cb) && (
        <div className="vm-error">服务当前加载的是{CB_MODEL_LABEL[cb.modelType] ?? cb.modelType}模型，不支持中文。请在服务的网页界面把引擎切换到 Multilingual。</div>
      )}
      {cb.voices.length === 0 ? (
        <div className="rf-hint">服务里还没有音色：上传一段参考音频，或在服务的 voices 目录放入音色文件。</div>
      ) : (
        <div className="vm-voice">
          <select className="vm-select" value={value} aria-label="Chatterbox 音色" onChange={(e) => onPick(e.target.value)}>
            {predefined.length > 0 && (
              <optgroup label={`预设音色（${predefined.length}）`}>
                {predefined.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
            )}
            {clones.length > 0 && (
              <optgroup label={`我的参考音色（${clones.length}）`}>
                {clones.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <button type="button" className="ghost-btn vm-voice-try" disabled={previewing} onClick={onPreview} title="用一句示例试听这个音色">
            {previewing ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="volume" size={16} />}
            试听
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".wav,.mp3,audio/wav,audio/mpeg"
        style={{ display: 'none' }}
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <button type="button" className="ghost-btn vm-block-btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
        {uploading ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="upload" size={16} />}
        上传参考音频，克隆这个声音
      </button>
      <div className="rf-hint">建议 5～15 秒、安静环境下单人说话的 wav 或 mp3（不超过 {MAX_REFERENCE_MB} MB）。只克隆你自己或已获得授权的声音。</div>
      {uploadError && <div className="vm-error">{uploadError}</div>}
      <div className="vm-cb-status">
        <span>
          已连接 · {CB_MODEL_LABEL[cb.modelType] ?? cb.modelType} · {cb.device || '本机'}
        </span>
        <button type="button" className="vm-link" onClick={() => setEditing((v) => !v)}>
          {editing ? '收起' : '更换地址'}
        </button>
      </div>
      {editing && connectRow}
    </div>
  );
};

interface VoiceSelectorProps {
  spec: Pick<VoiceSpec, 'engine' | 'voice' | 'cbVoice'>;
  api: NarrationApi;
  previewing: boolean;
  onPatch: (patch: { engine?: TtsEngine; voice?: number; cbVoice?: string }) => void;
  onPreview: () => void;
}

/*VoiceSelector
 *@Description: 选择配音引擎和音色: Kokoro(浏览器离线, 100 个中文音色) 或 Chatterbox(本机服务, 预设音色或克隆参考音频)
 */
export const VoiceSelector: React.FC<VoiceSelectorProps> = ({ spec, api, previewing, onPatch, onPreview }) => (
  <div className="vm-voicesel">
    <SegmentedControl size="sm" ariaLabel="配音引擎" value={spec.engine} options={ENGINE_OPTIONS} onChange={(engine) => onPatch({ engine })} />
    {spec.engine === 'kokoro' ? (
      <>
        <EngineNotice engine={api.engine} onLoad={api.loadEngine} />
        <VoicePicker value={spec.voice} onChange={(sid) => onPatch({ voice: sid })} previewing={previewing} onPreview={onPreview} />
      </>
    ) : (
      <ChatterboxPicker cbVoice={spec.cbVoice} api={api} previewing={previewing} onPick={(id) => onPatch({ cbVoice: id })} onPreview={onPreview} />
    )}
  </div>
);
// 录音：开始后显示电平和计时，停止后交给编辑器解码入库
const Recorder: React.FC<{ onDone: (blob: Blob) => Promise<void>; disabled: boolean }> = ({ onDone, disabled }) => {
  const [rec, setRec] = useState<Recording | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const recRef = useRef<Recording | null>(null);

  useEffect(() => {
    if (!rec) return;
    const started = performance.now();
    let frame = 0;
    const tick = () => {
      setElapsed((performance.now() - started) / 1000);
      setLevel(rec.level());
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [rec]);

  // 切换镜头或关闭面板时丢弃未完成的录音并关闭麦克风
  useEffect(
    () => () => {
      recRef.current?.cancel();
    },
    []
  );

  const start = async () => {
    setError('');
    try {
      stopAudition();
      const r = await startRecording();
      recRef.current = r;
      setRec(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const stop = async () => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    setRec(null);
    setSaving(true);
    try {
      await onDone(await r.stop());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    recRef.current?.cancel();
    recRef.current = null;
    setRec(null);
  };

  if (rec) {
    return (
      <div className="vm-rec on">
        <span className="vm-rec-dot" aria-hidden="true" />
        <span className="vm-rec-time">{formatSeconds(elapsed)}</span>
        <span className="vm-rec-level" aria-hidden="true">
          <i style={{ width: `${Math.round(level * 100)}%` }} />
        </span>
        <button type="button" className="vm-rec-stop" onClick={() => void stop()}>
          <Icon name="stop" size={14} />
          完成
        </button>
        <button type="button" className="vm-link" onClick={cancel}>
          取消
        </button>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="vm-rec-start" disabled={disabled || saving} onClick={() => void start()}>
        <span className="vm-rec-dot" aria-hidden="true" />
        {saving ? '正在保存…' : '开始录音'}
      </button>
      {error && <div className="vm-error">{error}</div>}
    </>
  );
};

// ---------- 单个镜头的旁白 ----------

interface NarrationPanelProps {
  shot: Shot;
  api: NarrationApi;
  onPatch: (patch: NarrationPatch, key?: string) => void;
  onAutoDuration: (on: boolean) => void;
}

export const NarrationPanel: React.FC<NarrationPanelProps> = ({ shot, api, onPatch, onAutoDuration }) => {
  const n = shot.narration;
  const clip = n.audioId ? api.clips.get(n.audioId) : undefined;
  const busy = api.busy.has(shot.id);
  const error = api.errors.get(shot.id);
  const stale = narrationStale(n);
  const [playing, setPlaying] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [aiOpen, setAiOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => stopAudition(), []);

  const play = () => {
    if (!clip) return;
    if (playing) {
      stopAudition();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    auditionClip(clip, n.volume, () => setPlaying(false));
  };

  const preview = async () => {
    setPreviewing(true);
    try {
      await api.previewVoice(n);
    } finally {
      setPreviewing(false);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setUploadError('');
    try {
      await api.attachBlob(shot.id, file, 'upload', file.name);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : String(e));
    }
  };

  const engineLoading = n.engine === 'kokoro' ? api.engine.status === 'loading' : api.cb.status === 'checking';
  const canGenerate = n.text.trim().length > 0 && !busy && !engineLoading;
  const generateLabel = busy ? '正在生成…' : stale ? '更新配音' : '生成配音';
  const needsGenerate = !clip || stale;

  return (
    <>
      <SegmentedControl size="sm" ariaLabel="旁白来源" value={n.source} options={SOURCE_OPTIONS} onChange={(v) => onPatch({ source: v })} />
      <div className="vm-field">
        <span className="vm-label vm-label-row">
          旁白文字
          <span className="vm-label-tail">
            <button type="button" className={`vm-ai-btn${aiOpen ? ' on' : ''}`} aria-expanded={aiOpen} onClick={() => setAiOpen((v) => !v)}>
              <Icon name="sparkle" size={13} />
              {n.text.trim() ? 'AI 改写' : 'AI 写旁白'}
            </button>
            <em>
              {n.text.length} / {MAX_NARRATION_CHARS}
            </em>
          </span>
        </span>
        <textarea
          className="vm-textarea"
          rows={3}
          maxLength={MAX_NARRATION_CHARS}
          placeholder={n.source === 'tts' ? '输入这一格的解说词，AI 会按文字配音' : '输入旁白内容，用作按句显示的字幕（可选）'}
          value={n.text}
          onChange={(e) => onPatch({ text: e.target.value }, `narration-text-${shot.id}`)}
        />
        {aiOpen && (
          <AIRewrite
            shotId={shot.id}
            text={n.text}
            canSendImage={shot.kind === 'image'}
            rewrite={api.aiRewrite}
            onPick={(text) => onPatch({ text })}
            onClose={() => setAiOpen(false)}
          />
        )}
      </div>

      {n.source === 'tts' && (
        <>
          <div className="vm-field">
            <span className="vm-label">音色</span>
            <VoiceSelector spec={n} api={api} previewing={previewing} onPatch={onPatch} onPreview={() => void preview()} />
          </div>
          <RangeField
            label="语速"
            value={Math.round(n.speed * 100)}
            min={70}
            max={150}
            step={5}
            unit="%"
            onChange={(v) => onPatch({ speed: v / 100 }, `narration-speed-${shot.id}`)}
          />
          {(needsGenerate || (busy && !clip)) && (
            <button type="button" className="vm-gen primary" disabled={!canGenerate} onClick={() => api.generate([shot.id])}>
              {busy ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="sparkle" size={16} />}
              {generateLabel}
            </button>
          )}
          {!n.text.trim() && <div className="rf-hint">先输入旁白文字再生成。</div>}
        </>
      )}

      {n.source === 'record' && <Recorder disabled={busy} onDone={(blob) => api.attachBlob(shot.id, blob, 'record', '录音')} />}

      {n.source === 'upload' && (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.webm"
            style={{ display: 'none' }}
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <button type="button" className="ghost-btn vm-block-btn" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={16} />
            选择音频文件
          </button>
          <div className="rf-hint">支持 mp3、wav、m4a，单段不超过 2 分钟。</div>
          {uploadError && <div className="vm-error">{uploadError}</div>}
        </>
      )}

      {error && (
        <div className="vm-error vm-error-row">
          <span>{error}</span>
          {n.source === 'tts' && n.text.trim() && (
            <button type="button" className="vm-link" disabled={!canGenerate} onClick={() => api.generate([shot.id])}>
              重试
            </button>
          )}
        </div>
      )}

      {clip && (
        <div className={`vm-clipcard ${stale ? 'stale' : ''}`}>
          <button type="button" className="vm-clip-play" aria-label={playing ? '停止试听' : '试听旁白'} onClick={play}>
            <Icon name={playing ? 'stop' : 'play'} size={14} />
          </button>
          <Waveform peaks={clip.peaks} />
          <span className="vm-clip-meta">
            <strong>{formatSeconds(clip.duration)}</strong>
            <span>{n.fileName || (n.source === 'tts' ? 'AI 配音' : '旁白')}</span>
          </span>
          {n.source === 'tts' && (
            <button type="button" className="vm-icon-btn" aria-label="重新生成配音" title="重新生成配音" disabled={!canGenerate} onClick={() => api.generate([shot.id])}>
              {busy ? <span className="dz-spinner vm-spin" aria-hidden="true" /> : <Icon name="refresh" size={16} />}
            </button>
          )}
          <button type="button" className="vm-icon-btn danger" aria-label="删除旁白音频" title="删除旁白音频" onClick={() => api.removeAudio(shot.id)}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      )}
      {clip && stale && <div className="rf-hint vm-hint-warn">文字、音色或语速改过了，当前音频是旧的，点「更新配音」或右侧的刷新按钮。</div>}

      {clip && (
        <RangeField label="旁白音量" value={Math.round(n.volume * 100)} min={0} max={150} step={5} unit="%" onChange={(v) => onPatch({ volume: v / 100 }, `narration-vol-${shot.id}`)} />
      )}
      <label className="vm-switch">
        <span className="vm-switch-text">
          <span>时长跟随旁白</span>
          <small>{clip ? (shot.autoDuration ? `念完留白后切下一个镜头，当前 ${formatSeconds(shot.duration)}` : '已手动设置时长，旁白可能被截断') : '有旁白音频后生效'}</small>
        </span>
        <input type="checkbox" role="switch" checked={shot.autoDuration} onChange={(e) => onAutoDuration(e.target.checked)} />
        <span className="vm-switch-ui" aria-hidden="true" />
      </label>
    </>
  );
};

// ---------- 多选：批量设置 ----------

interface BatchNarrationProps {
  shots: Shot[];
  api: NarrationApi;
  onPatch: (patch: NarrationPatch, key?: string) => void;
}

export const BatchNarrationPanel: React.FC<BatchNarrationProps> = ({ shots, api, onPatch }) => {
  const [previewing, setPreviewing] = useState(false);
  const first = shots[0].narration; // 选中镜头的声音不一致时，以第一个为准，修改后统一
  const withText = shots.filter((s) => s.narration.text.trim());
  const speed = shots[0].narration.speed;
  return (
    <>
      <div className="vm-field">
        <span className="vm-label">统一音色</span>
        <VoiceSelector
          spec={first}
          api={api}
          previewing={previewing}
          onPatch={(patch) => onPatch({ ...patch, source: 'tts' })}
          onPreview={() => {
            setPreviewing(true);
            void api.previewVoice({ ...first, speed }).finally(() => setPreviewing(false));
          }}
        />
      </div>
      <RangeField label="统一语速" value={Math.round(speed * 100)} min={70} max={150} step={5} unit="%" onChange={(v) => onPatch({ speed: v / 100 }, 'batch-speed')} />
      <button type="button" className="vm-gen primary" disabled={withText.length === 0 || api.engine.status === 'loading' || !!api.batch} onClick={() => api.generate(withText.map((s) => s.id))}>
        <Icon name="sparkle" size={16} />为选中的 {withText.length} 个镜头生成配音
      </button>
      {withText.length < shots.length && <div className="rf-hint">{shots.length - withText.length} 个镜头没有旁白文字，会跳过；文字请逐个镜头填写。</div>}
    </>
  );
};
