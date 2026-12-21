import React, { useEffect, useRef, useState } from 'react';
import { REWRITE_MODES, RewriteMode, RewriteResp, getIncludeImages, isAbortError, setIncludeImages } from './aiAssist';
import { Icon } from './icons';

export type AIRewriteFn = (shotId: string, mode: RewriteMode, includeImage: boolean, signal: AbortSignal) => Promise<RewriteResp>;

interface AIRewriteProps {
  shotId: string;
  text: string;
  canSendImage: boolean; // 片头片尾卡没有镜头画面
  rewrite: AIRewriteFn;
  onPick: (text: string) => void;
  onClose: () => void;
}

/*AIRewrite
 *@Description: 单镜头旁白 AI 助手: 写旁白/润色/缩短/口语化, 给出 3 个候选, 点击候选替换旁白(可撤销)
 */
const AIRewrite: React.FC<AIRewriteProps> = ({ shotId, text, canSendImage, rewrite, onPick, onClose }) => {
  const [mode, setMode] = useState<RewriteMode | null>(null);
  const [withImage, setWithImage] = useState(getIncludeImages);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [candidates, setCandidates] = useState<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const empty = !text.trim();

  useEffect(() => () => abortRef.current?.abort(), []);

  // 切换镜头时清掉上一个镜头的结果
  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setCandidates([]);
    setError('');
    setMode(null);
  }, [shotId]);

  const run = async (next: RewriteMode) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setMode(next);
    setLoading(true);
    setError('');
    setCandidates([]);
    try {
      const resp = await rewrite(shotId, next, canSendImage && withImage, controller.signal);
      setCandidates(resp.candidates);
    } catch (e) {
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const toggleImage = (on: boolean) => {
    setWithImage(on);
    setIncludeImages(on);
  };

  return (
    <div className="vm-ai-rewrite" role="group" aria-label="AI 旁白助手">
      <div className="vm-ai-rewrite-head">
        <div className="vm-ai-modes">
          {REWRITE_MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              className={mode === m.value ? 'on' : ''}
              disabled={loading || (m.value !== 'write' && empty)}
              title={m.value !== 'write' && empty ? '先输入旁白文字' : undefined}
              onClick={() => void run(m.value)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <button type="button" className="vm-icon-btn sm" aria-label="收起 AI 助手" onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {canSendImage && (
        <label className="vm-ai-check sm">
          <input type="checkbox" checked={withImage} onChange={(e) => toggleImage(e.target.checked)} />
          <span>发送镜头画面给 AI（上传缩略图到 DeepSeek）</span>
        </label>
      )}
      {loading && (
        <div className="vm-ai-wait">
          <span className="dz-spinner vm-spin" aria-hidden="true" />
          AI 正在写…
          <button type="button" className="vm-link" onClick={() => abortRef.current?.abort()}>
            取消
          </button>
        </div>
      )}
      {error && <div className="vm-error">{error}</div>}
      {candidates.length > 0 && (
        <ul className="vm-ai-cands" aria-label="候选旁白">
          {candidates.map((c) => (
            <li key={c}>
              <button type="button" title="使用这句（可 Ctrl+Z 撤销）" onClick={() => onPick(c)}>
                {c}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && !error && candidates.length === 0 && <div className="rf-hint">{empty ? '点「写旁白」让 AI 根据前后镜头写一句。' : '选择一种方式，AI 会给出 3 个候选。'}</div>}
    </div>
  );
};

export default AIRewrite;
