import React, { useEffect, useMemo, useRef, useState } from 'react';
import SegmentedControl, { SegmentedOption } from '../SegmentedControl';
import { Icon } from './icons';
import { MAX_NARRATION_CHARS } from './model';
import { MAX_SCRIPT_BYTES, ScriptMode, ScriptRow, decodeScript, planScript, splitScript } from './script';

export interface ScriptShotInfo {
  id: string;
  index: number; // 在时间轴里的序号，从 1 开始
  thumb: string;
  hasText: boolean;
}

interface ScriptImportProps {
  shots: ScriptShotInfo[]; // 只含图片镜头，按时间轴顺序
  onApply: (rows: ScriptRow[]) => void;
  onClose: () => void;
}

const MODE_OPTIONS: SegmentedOption<ScriptMode>[] = [
  { value: 'fill', label: '只填空白镜头' },
  { value: 'replace', label: '覆盖全部镜头' },
];

/*ScriptImport
 *@Description: 导入文稿: 粘贴或选择 txt, 按段落依次分配给镜头, 确认前可预览每个镜头会得到哪段文字
 */
const ScriptImport: React.FC<ScriptImportProps> = ({ shots, onApply, onClose }) => {
  const filled = shots.filter((s) => s.hasText).length;
  const [text, setText] = useState('');
  const [mode, setMode] = useState<ScriptMode>(filled > 0 && filled < shots.length ? 'fill' : 'replace');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const paragraphs = useMemo(() => splitScript(text), [text]);
  const plan = useMemo(() => planScript(paragraphs, shots.map((s) => ({ id: s.id, hasText: s.hasText })), mode), [paragraphs, shots, mode]);
  const shotById = useMemo(() => new Map(shots.map((s) => [s.id, s])), [shots]);
  const truncated = plan.rows.filter((r) => r.truncated).length;
  const overwritten = mode === 'replace' ? plan.rows.filter((r) => shotById.get(r.shotId)?.hasText).length : 0;

  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (file.size > MAX_SCRIPT_BYTES) {
      setError('文件超过 1 MB，请只保留旁白内容后再导入');
      return;
    }
    if (!/\.(txt|md|text)$/i.test(file.name) && !file.type.startsWith('text/')) {
      setError('暂时只支持 txt、md 文本文件，Word 文稿请复制内容后粘贴');
      return;
    }
    try {
      setText(decodeScript(await file.arrayBuffer()));
    } catch {
      setError('文件读取失败，请确认是文本文件');
    }
  };

  return (
    <div className="vm-modal-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vm-modal vm-script" role="dialog" aria-modal="true" aria-label="导入文稿">
        <div className="vm-modal-head">
          <div>
            <h3>导入文稿</h3>
            <p>按段落依次分配给镜头：有空行时按空行分段，没有空行时一行一段。</p>
          </div>
          <button type="button" className="vm-icon-btn" aria-label="关闭" onClick={onClose}>
            <Icon name="close" />
          </button>
        </div>

        <div className="vm-field">
          <span className="vm-label vm-label-row">
            文稿内容
            <button type="button" className="vm-link" onClick={() => fileRef.current?.click()}>
              <Icon name="upload" size={14} />
              选择 txt 文件
            </button>
          </span>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.text,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => {
              void pickFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <textarea className="vm-textarea vm-script-input" rows={6} placeholder="把解说词粘贴到这里，每个镜头一段" value={text} onChange={(e) => setText(e.target.value)} />
          {error && <div className="vm-error">{error}</div>}
        </div>

        {filled > 0 && <SegmentedControl size="sm" ariaLabel="分配方式" value={mode} options={MODE_OPTIONS} onChange={setMode} />}

        {paragraphs.length > 0 && (
          <div className="vm-script-preview">
            <div className="vm-script-summary">
              共 {paragraphs.length} 段，将填入 {plan.rows.length} 个镜头
            </div>
            <ul className="vm-script-list" aria-label="分配预览">
              {plan.rows.map((row) => {
                const shot = shotById.get(row.shotId);
                return (
                  <li key={row.shotId}>
                    <span className="vm-script-thumb" style={shot?.thumb ? { backgroundImage: `url(${shot.thumb})` } : undefined}>
                      <i>{shot?.index}</i>
                    </span>
                    <span className="vm-script-text">{row.text}</span>
                    {row.truncated && <em className="vm-script-flag">超过 {MAX_NARRATION_CHARS} 字，会截断</em>}
                  </li>
                );
              })}
            </ul>
            {plan.extra.length > 0 && <div className="rf-hint vm-hint-warn">还有 {plan.extra.length} 段文字没有镜头可放，不会导入。</div>}
            {plan.unfilled > 0 && <div className="rf-hint">还有 {plan.unfilled} 个镜头没有对应文字。</div>}
            {overwritten > 0 && <div className="rf-hint vm-hint-warn">会覆盖 {overwritten} 个镜头原有的旁白文字，已生成的配音会变为「已过期」，可用 Ctrl+Z 撤销。</div>}
            {truncated > 0 && <div className="rf-hint vm-hint-warn">{truncated} 段超过单镜头上限，建议拆短后再导入。</div>}
          </div>
        )}
        {paragraphs.length > 0 && plan.rows.length === 0 && <div className="vm-method warn">所有镜头都已有旁白文字，请切换到「覆盖全部镜头」。</div>}

        <div className="vm-modal-foot">
          <button type="button" className="ghost-btn" onClick={onClose}>
            取消
          </button>
          <button type="button" className="vm-primary" disabled={plan.rows.length === 0} onClick={() => onApply(plan.rows)}>
            {plan.rows.length > 0 ? `导入到 ${plan.rows.length} 个镜头` : '导入'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ScriptImport;
