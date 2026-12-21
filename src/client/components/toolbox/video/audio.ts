// 旁白音频：解码、波形、录音、预览播放与导出混音。音频本体只放内存，不进撤销历史

import { NarrationSpan } from './model';

export interface AudioClip {
  id: string;
  buffer: AudioBuffer;
  duration: number; // 秒
  peaks: Float32Array; // 波形：每格的峰值 0~1
}

export const MIX_SAMPLE_RATE = 48000;
const PEAK_BINS = 240;
const MAX_UPLOAD_MB = 30;
const MAX_CLIP_SECONDS = 120;
const FADE_SECONDS = 0.012; // 截断处做极短的淡出，避免爆音

let sharedContext: AudioContext | null = null;

// 预览播放与解码共用一个 AudioContext；浏览器要求在用户操作里 resume 后才能出声
export const audioContext = (): AudioContext => {
  if (!sharedContext) sharedContext = new AudioContext({ sampleRate: MIX_SAMPLE_RATE });
  return sharedContext;
};

const computePeaks = (buffer: AudioBuffer, bins = PEAK_BINS): Float32Array => {
  const data = buffer.getChannelData(0);
  const peaks = new Float32Array(bins);
  const step = Math.max(1, Math.floor(data.length / bins));
  let max = 0;
  for (let b = 0; b < bins; b++) {
    let peak = 0;
    const end = Math.min(data.length, (b + 1) * step);
    for (let i = b * step; i < end; i += 4) peak = Math.max(peak, Math.abs(data[i]));
    peaks[b] = peak;
    max = Math.max(max, peak);
  }
  if (max > 0) for (let b = 0; b < bins; b++) peaks[b] /= max;
  return peaks;
};

const toClip = (id: string, buffer: AudioBuffer): AudioClip => ({ id, buffer, duration: buffer.duration, peaks: computePeaks(buffer) });

/*clipFromSamples
 *@Description: AI 配音结果(单声道 Float32 PCM)转成音频片段, 首尾的静音去掉一部分, 让节奏更紧凑
 */
export const clipFromSamples = (id: string, samples: Float32Array, sampleRate: number): AudioClip => {
  const threshold = 0.004;
  const keep = Math.round(sampleRate * 0.06);
  let start = 0;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  let end = samples.length;
  while (end > start && Math.abs(samples[end - 1]) < threshold) end--;
  start = Math.max(0, start - keep);
  end = Math.min(samples.length, end + keep);
  const trimmed = end > start ? samples.subarray(start, end) : samples;
  const buffer = new AudioBuffer({ length: Math.max(1, trimmed.length), numberOfChannels: 1, sampleRate });
  buffer.copyToChannel(new Float32Array(trimmed), 0);
  return toClip(id, buffer);
};

/*clipFromBlob
 *@Description: 解码上传或录制的音频; 太大、太长或无法解码时抛出可直接展示给用户的错误
 */
export const clipFromBlob = async (id: string, blob: Blob): Promise<AudioClip> => {
  if (blob.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`音频超过 ${MAX_UPLOAD_MB} MB，请剪短后再上传`);
  let buffer: AudioBuffer;
  try {
    buffer = await audioContext().decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('无法读取这个音频文件，请换成 mp3、wav 或 m4a');
  }
  if (buffer.duration > MAX_CLIP_SECONDS) throw new Error(`单段旁白最长 ${MAX_CLIP_SECONDS / 60} 分钟，请剪短后再上传`);
  if (buffer.duration < 0.05) throw new Error('音频太短或没有声音');
  return toClip(id, buffer);
};

// ---------- 录音 ----------

export interface Recording {
  stop: () => Promise<Blob>;
  cancel: () => void;
  level: () => number; // 当前输入音量 0~1，用于界面上的电平条
}

const RECORDER_MIMES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

/*startRecording
 *@Description: 打开麦克风开始录音; 拒绝授权或没有麦克风时抛出中文错误
 */
export const startRecording = async (): Promise<Recording> => {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('当前浏览器不支持录音，请使用最新版 Chrome 或 Edge');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError') throw new Error('没有麦克风权限，请在浏览器地址栏左侧允许使用麦克风');
    if (name === 'NotFoundError') throw new Error('没有检测到麦克风');
    throw new Error('无法打开麦克风');
  }
  const mimeType = RECORDER_MIMES.find((m) => MediaRecorder.isTypeSupported(m));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const ctx = audioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  source.connect(analyser);
  const levels = new Float32Array(analyser.fftSize);

  const release = () => {
    source.disconnect();
    stream.getTracks().forEach((track) => track.stop());
  };

  recorder.start(250);
  return {
    stop: () =>
      new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          release();
          resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
        };
        recorder.stop();
      }),
    cancel: () => {
      recorder.onstop = release;
      if (recorder.state !== 'inactive') recorder.stop();
      else release();
    },
    level: () => {
      analyser.getFloatTimeDomainData(levels);
      let peak = 0;
      for (const v of levels) peak = Math.max(peak, Math.abs(v));
      return Math.min(1, peak * 1.6);
    },
  };
};

// ---------- 预览播放 ----------

export interface PlaybackHandle {
  stop: () => void;
}

const scheduleSpan = (ctx: BaseAudioContext, destination: AudioNode, clip: AudioClip, span: NarrationSpan, at: number, from: number): AudioBufferSourceNode | null => {
  // from：从视频的哪个时刻开始播放；at：在 ctx 时钟上对应的时刻
  const offset = Math.max(0, from - span.start);
  const playable = span.duration - offset;
  if (playable <= 0.01) return null;
  const node = ctx.createBufferSource();
  node.buffer = clip.buffer;
  const gain = ctx.createGain();
  const startAt = at + Math.max(0, span.start - from);
  const endAt = startAt + playable;
  gain.gain.setValueAtTime(span.volume, startAt);
  // 旁白比镜头长被截断时，最后做极短淡出
  if (playable < clip.duration - offset - 0.001) {
    gain.gain.setValueAtTime(span.volume, Math.max(startAt, endAt - FADE_SECONDS));
    gain.gain.linearRampToValueAtTime(0, endAt);
  }
  node.connect(gain).connect(destination);
  node.start(startAt, offset, playable);
  return node;
};

/*playNarration
 *@Description: 从视频的 from 秒开始播放全部旁白; 返回句柄用于暂停或拖动进度时停止
 */
export const playNarration = (spans: NarrationSpan[], clips: Map<string, AudioClip>, from: number): PlaybackHandle => {
  const ctx = audioContext();
  void ctx.resume();
  const at = ctx.currentTime + 0.03;
  const nodes = spans
    .filter((s) => s.start + s.duration > from)
    .map((s) => {
      const clip = clips.get(s.audioId);
      return clip ? scheduleSpan(ctx, ctx.destination, clip, s, at, from) : null;
    })
    .filter((n): n is AudioBufferSourceNode => n !== null);
  return {
    stop: () =>
      nodes.forEach((n) => {
        try {
          n.stop();
        } catch {
          // 已经播完的节点 stop 会抛错，忽略
        }
      }),
  };
};

let auditionHandle: PlaybackHandle | null = null;

// 试听单段音频；再次试听会先停掉上一段
export const auditionClip = (clip: AudioClip, volume = 1, onEnd?: () => void): PlaybackHandle => {
  auditionHandle?.stop();
  const ctx = audioContext();
  void ctx.resume();
  const node = ctx.createBufferSource();
  node.buffer = clip.buffer;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  node.connect(gain).connect(ctx.destination);
  node.onended = () => onEnd?.();
  node.start();
  const handle = {
    stop: () => {
      try {
        node.stop();
      } catch {
        // 已结束
      }
    },
  };
  auditionHandle = handle;
  return handle;
};

export const stopAudition = (): void => {
  auditionHandle?.stop();
  auditionHandle = null;
};

// ---------- 导出混音 ----------

/*mixNarration
 *@Description: 把全部旁白按时间点混成一条与视频等长的双声道音轨; 没有旁白时返回 null
 */
export const mixNarration = async (spans: NarrationSpan[], clips: Map<string, AudioClip>, duration: number): Promise<AudioBuffer | null> => {
  const usable = spans.filter((s) => clips.has(s.audioId) && s.duration > 0);
  if (usable.length === 0 || duration <= 0) return null;
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(duration * MIX_SAMPLE_RATE), sampleRate: MIX_SAMPLE_RATE });
  // 多段叠加或音量调高时可能削波，加一个压限器兜底
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  limiter.connect(ctx.destination);
  for (const span of usable) {
    const clip = clips.get(span.audioId);
    if (clip) scheduleSpan(ctx, limiter, clip, span, 0, 0);
  }
  return ctx.startRendering();
};
