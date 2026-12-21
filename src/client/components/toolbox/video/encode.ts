// 视频导出：优先 WebCodecs 逐帧编码并封装成 MP4（比实时快），不支持时退回 MediaRecorder 实时录制

import {
  AudioBufferSource,
  AudioCodec,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoCodec,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';

export type VideoQuality = 'medium' | 'high';

export interface RenderJob {
  width: number;
  height: number;
  fps: number;
  duration: number; // 秒
  draw: (ctx: CanvasRenderingContext2D, t: number) => void;
  audio: AudioBuffer | null; // 已混好的旁白音轨，与视频等长
}

const AUDIO_BITRATE: Record<VideoQuality, number> = { medium: 96_000, high: 160_000 };

// MP4 优先 AAC，兼容性最好；浏览器不支持时用 Opus（MP4 也能装，主流播放器可放）
const pickAudioCodec = async (buffer: AudioBuffer, quality: VideoQuality): Promise<AudioCodec> => {
  const codec = await getFirstEncodableAudioCodec(['aac', 'opus'], {
    numberOfChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
    quality: new Quality({ bitrate: AUDIO_BITRATE[quality] }),
  });
  if (!codec) throw new Error('当前浏览器无法编码音频，请使用最新版 Chrome 或 Edge');
  return codec;
};

export type ExportMethod =
  | { kind: 'webcodecs'; codec: VideoCodec }
  | { kind: 'recorder'; mime: string }
  | { kind: 'none' };

export interface ExportOptions {
  quality: VideoQuality;
  onProgress: (ratio: number) => void; // 0 到 1
  isCancelled: () => boolean;
}

export interface ExportResult {
  blob: Blob;
  ext: string;
  codec: string;
}

export class ExportCancelledError extends Error {
  constructor() {
    super('已取消导出');
    this.name = 'ExportCancelledError';
  }
}

const RECORDER_MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
const RECORDER_BITRATE: Record<VideoQuality, number> = { medium: 4_000_000, high: 8_000_000 };
const YIELD_INTERVAL_MS = 40; // 编码循环每隔这么久让出主线程，进度条和取消按钮才能响应

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

const canRecord = (): boolean =>
  typeof MediaRecorder !== 'undefined' && typeof HTMLCanvasElement !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;

/*detectExportMethod
 *@Description: 按画面尺寸选择导出方式: WebCodecs(H.264 > VP9 > AV1, 封装为 MP4) 优先, 否则 MediaRecorder
 */
export const detectExportMethod = async (width: number, height: number, quality: VideoQuality): Promise<ExportMethod> => {
  try {
    if (typeof VideoEncoder !== 'undefined') {
      const codec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], { width, height, quality: new Quality(quality) });
      if (codec) return { kind: 'webcodecs', codec };
    }
  } catch {
    // 检测失败按不支持处理，继续尝试录制方式
  }
  if (canRecord()) {
    const mime = RECORDER_MIMES.find((item) => MediaRecorder.isTypeSupported(item));
    if (mime) return { kind: 'recorder', mime };
  }
  return { kind: 'none' };
};

const createCanvas = (job: RenderJob): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } => {
  const canvas = document.createElement('canvas');
  canvas.width = job.width;
  canvas.height = job.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');
  return { canvas, ctx };
};

const nextTick = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 0));

const encodeWithWebCodecs = async (job: RenderJob, codec: VideoCodec, options: ExportOptions): Promise<ExportResult> => {
  const { canvas, ctx } = createCanvas(job);
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec, quality: new Quality(options.quality), keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: job.fps });
  let audioSource: AudioBufferSource | null = null;
  let audioCodec: AudioCodec | null = null;
  if (job.audio) {
    audioCodec = await pickAudioCodec(job.audio, options.quality);
    audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality({ bitrate: AUDIO_BITRATE[options.quality] }) });
    output.addAudioTrack(audioSource);
  }

  const frames = Math.max(1, Math.round(job.duration * job.fps));
  try {
    await output.start();
    // 音轨一次性写入后立即关闭，封装器就不必等待音频再交错写入
    if (audioSource && job.audio) {
      await audioSource.add(job.audio);
      audioSource.close();
    }
    let lastYield = performance.now();
    for (let f = 0; f < frames; f++) {
      if (options.isCancelled()) throw new ExportCancelledError();
      const t = f / job.fps;
      job.draw(ctx, t);
      await source.add(t, 1 / job.fps);
      if (performance.now() - lastYield > YIELD_INTERVAL_MS) {
        options.onProgress((f + 1) / frames);
        await nextTick();
        lastYield = performance.now();
      }
    }
    source.close();
    await output.finalize();
  } catch (error) {
    if (output.state !== 'canceled' && output.state !== 'finalized') {
      await output.cancel().catch(() => undefined);
    }
    throw error;
  }

  const buffer = output.target.buffer;
  if (!buffer) throw new Error('视频封装失败，请重试');
  options.onProgress(1);
  const label = audioCodec ? `${codec.toUpperCase()} + ${audioCodec.toUpperCase()}` : codec.toUpperCase();
  return { blob: new Blob([buffer], { type: 'video/mp4' }), ext: 'mp4', codec: label };
};

const recordRealtime = (job: RenderJob, mime: string, options: ExportOptions): Promise<ExportResult> => {
  const { canvas, ctx } = createCanvas(job);
  job.draw(ctx, 0);
  const stream = canvas.captureStream(job.fps);
  // 旁白通过 Web Audio 输出到一路媒体流，与画面一起录制
  let audioCtx: AudioContext | null = null;
  let audioNode: AudioBufferSourceNode | null = null;
  if (job.audio) {
    audioCtx = new AudioContext({ sampleRate: job.audio.sampleRate });
    const dest = audioCtx.createMediaStreamDestination();
    audioNode = audioCtx.createBufferSource();
    audioNode.buffer = job.audio;
    audioNode.connect(dest);
    dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  }
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: RECORDER_BITRATE[options.quality] });
  const chunks: Blob[] = [];
  let cancelled = false;
  const release = () => {
    stream.getTracks().forEach((track) => track.stop());
    try {
      audioNode?.stop();
    } catch {
      // 未开始或已结束
    }
    void audioCtx?.close();
  };

  return new Promise<ExportResult>((resolve, reject) => {
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onerror = () => {
      release();
      reject(new Error('录制失败，请换用最新版 Chrome 或 Edge'));
    };
    recorder.onstop = () => {
      release();
      if (cancelled) {
        reject(new ExportCancelledError());
        return;
      }
      const type = mime.split(';')[0];
      resolve({ blob: new Blob(chunks, { type }), ext: type === 'video/mp4' ? 'mp4' : 'webm', codec: type === 'video/mp4' ? 'H.264' : 'VP9/VP8' });
    };

    recorder.start(1000);
    if (audioCtx && audioNode) {
      void audioCtx.resume();
      audioNode.start();
    }
    const start = performance.now();
    const tick = () => {
      if (options.isCancelled()) {
        cancelled = true;
        recorder.stop();
        return;
      }
      const t = (performance.now() - start) / 1000;
      job.draw(ctx, Math.min(t, job.duration));
      options.onProgress(clamp01(t / job.duration));
      if (t >= job.duration) {
        recorder.stop();
        return;
      }
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });
};

/*exportVideo
 *@Description: 按 detectExportMethod 的结果导出视频; 取消时抛出 ExportCancelledError
 */
export const exportVideo = (job: RenderJob, method: ExportMethod, options: ExportOptions): Promise<ExportResult> => {
  if (job.duration <= 0) return Promise.reject(new Error('请先添加图片'));
  if (method.kind === 'webcodecs') return encodeWithWebCodecs(job, method.codec, options);
  if (method.kind === 'recorder') return recordRealtime(job, method.mime, options);
  return Promise.reject(new Error('当前浏览器无法导出视频，请使用最新版 Chrome 或 Edge'));
};
