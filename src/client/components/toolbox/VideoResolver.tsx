import React, { useEffect, useRef, useState } from 'react';
import '../../styles/components/VideoResolver.css';

// 与服务端 src/services/video-resolver/douyin.ts 的 ResolvedMedia 一致
interface ResolvedMedia {
  platform: 'douyin';
  id: string;
  kind: 'video' | 'images';
  title: string;
  author: string;
  authorAvatar: string;
  cover: string;
  createdAt: number | null;
  shareUrl: string;
  video: {
    url: string;
    sourceUrl: string;
    expiresAt: number | null;
    width: number;
    height: number;
    duration: number;
    watermark: boolean;
  } | null;
  images: { url: string; width: number; height: number }[];
  music: { title: string; author: string; url: string } | null;
}

const EXAMPLE = '复制抖音里的「分享 → 复制链接」，整段粘贴到这里，例如：\n4.35 S@y.Tl 11/27 复制打开抖音，看看【xxx的作品】… https://v.douyin.com/xxxxxxx/';

const formatDuration = (s: number): string => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

const formatDate = (ts: number | null): string => {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// 直链剩余有效时间，每秒刷新
const useCountdown = (expiresAt: number | null): string => {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return '';
  const left = Math.round(expiresAt - now);
  if (left <= 0) return '已过期，请重新解析';
  const m = Math.floor(left / 60);
  return m >= 1 ? `约 ${m} 分钟后过期` : `${left} 秒后过期`;
};

const CopyButton: React.FC<{ text: string; label?: string }> = ({ text, label = '复制' }) => {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className="vr-btn"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? '已复制' : label}
    </button>
  );
};

const LinkRow: React.FC<{ label: string; url: string; hint?: string }> = ({ label, url, hint }) => (
  <div className="vr-link">
    <div className="vr-link-head">
      <span className="vr-link-label">{label}</span>
      {hint && <span className="vr-link-hint">{hint}</span>}
    </div>
    <div className="vr-link-body">
      <input className="vr-link-input" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label={label} />
      <CopyButton text={url} />
      <a className="vr-btn" href={url} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer">
        打开
      </a>
    </div>
  </div>
);

const escapeAttr = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/*PreviewPlayer
 *@Description: 抖音 CDN 有防盗链, 带本站 Referer 的请求会返回 403; <video> 不能单独设置 referrerPolicy,
 *  所以放进一个声明了 no-referrer 的独立 iframe 文档里播放; iframe 不开放脚本权限
 */
const PreviewPlayer: React.FC<{ url: string; poster: string; ratio: number }> = ({ url, poster, ratio }) => {
  const doc = `<!doctype html><html><head><meta name="referrer" content="no-referrer"><style>html,body{margin:0;height:100%;background:#000}video{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><video src="${escapeAttr(url)}"${poster ? ` poster="${escapeAttr(poster)}"` : ''} controls preload="metadata" playsinline></video></body></html>`;
  // 竖屏视频限制高度，横屏按宽度铺满
  const style = { aspectRatio: String(Math.max(0.4, Math.min(2.4, ratio))) } as React.CSSProperties;
  return <iframe className="vr-player" title="视频预览" srcDoc={doc} sandbox="" allow="fullscreen" allowFullScreen style={style} referrerPolicy="no-referrer" />;
};

const VideoResolver: React.FC = () => {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ResolvedMedia | null>(null);
  const countdown = useCountdown(result?.video?.expiresAt ?? null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const resolve = async (input = text) => {
    if (!input.trim() || loading) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/video/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: input }),
        signal: ctrl.signal,
      });
      const body = (await res.json().catch(() => ({}))) as ResolvedMedia & { error?: string };
      if (!res.ok) throw new Error(body.error || `解析失败（${res.status}）`);
      setResult(body);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === ctrl) setLoading(false);
    }
  };

  const pasteAndResolve = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setError('剪贴板是空的');
        return;
      }
      setText(clip);
      void resolve(clip);
    } catch {
      setError('浏览器不允许读取剪贴板，请手动粘贴到输入框');
    }
  };

  const v = result?.video;

  return (
    <div className="vr">
      <div className="vr-hero">
        <h2>视频地址解析</h2>
        <p>粘贴抖音分享文案，解析出视频直链、封面和作品信息。目前只支持抖音。</p>
      </div>

      <div className="vr-card">
        <textarea
          className="vr-input"
          rows={4}
          maxLength={2000}
          placeholder={EXAMPLE}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void resolve();
          }}
          aria-label="分享文案或链接"
        />
        <div className="vr-actions">
          <span className="vr-tip">Ctrl + Enter 解析</span>
          <button type="button" className="vr-btn" onClick={() => void pasteAndResolve()} disabled={loading}>
            粘贴并解析
          </button>
          <button type="button" className="vr-primary" onClick={() => void resolve()} disabled={loading || !text.trim()}>
            {loading ? <span className="vr-spin" aria-hidden="true" /> : null}
            {loading ? '解析中…' : '解析'}
          </button>
        </div>
        {error && (
          <div className="vr-error" role="alert">
            {error}
          </div>
        )}
      </div>

      {result && (
        <div className="vr-card vr-result">
          <div className="vr-meta">
            {result.cover && <img className="vr-cover" src={result.cover} alt="封面" referrerPolicy="no-referrer" />}
            <div className="vr-meta-body">
              <div className="vr-title" title={result.title}>
                {result.title || '（无标题）'}
              </div>
              <div className="vr-author">
                {result.authorAvatar && <img src={result.authorAvatar} alt="" referrerPolicy="no-referrer" />}
                <span>{result.author || '未知作者'}</span>
                {result.createdAt && <span className="vr-dim">· {formatDate(result.createdAt)}</span>}
              </div>
              <div className="vr-chips">
                <span className="vr-chip">{result.kind === 'video' ? '视频' : `图集 · ${result.images.length} 张`}</span>
                {v && v.duration > 0 && <span className="vr-chip">{formatDuration(v.duration)}</span>}
                {v && v.width > 0 && (
                  <span className="vr-chip">
                    {v.width} × {v.height}
                  </span>
                )}
                {v && (v.watermark ? <span className="vr-chip warn">带抖音水印</span> : <span className="vr-chip">无水印</span>)}
                <span className="vr-chip">ID {result.id}</span>
              </div>
            </div>
          </div>

          {v && (
            <>
              <PreviewPlayer url={v.url} poster={result.cover} ratio={v.width && v.height ? v.width / v.height : 16 / 9} />
              <LinkRow label="视频直链" url={v.url} hint={countdown || '有效期以平台为准'} />
              <LinkRow label="播放地址（直链过期后可用它重新跳转）" url={v.sourceUrl} />
            </>
          )}

          {result.kind === 'images' && (
            <div className="vr-images">
              {result.images.map((img, i) => (
                <a key={img.url} className="vr-image" href={img.url} target="_blank" rel="noreferrer noopener" referrerPolicy="no-referrer" title={`第 ${i + 1} 张`}>
                  <img src={img.url} alt={`第 ${i + 1} 张`} referrerPolicy="no-referrer" loading="lazy" />
                  <span>{i + 1}</span>
                </a>
              ))}
            </div>
          )}

          {result.music && <LinkRow label={`背景音乐 · ${result.music.title}`} url={result.music.url} />}
          <LinkRow label="分享页" url={result.shareUrl} />
        </div>
      )}

      <div className="vr-notice">
        <strong>使用说明</strong>
        <ul>
          <li>只读取作品公开分享页里的数据，私密、已删除或仅好友可见的作品无法解析。</li>
          <li>视频直链带签名，约 1 小时后失效，失效后重新解析即可；优先返回无水印版本，拿不到时回退为带水印版本。</li>
          <li>仅限个人学习参考。下载他人作品后再发布或二次剪辑可能侵犯著作权，请先取得作者授权。</li>
        </ul>
      </div>
    </div>
  );
};

export default VideoResolver;
