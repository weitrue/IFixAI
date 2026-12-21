import React, { useEffect, useState } from 'react';
import { AudioClip, auditionClip, stopAudition } from './audio';
import { Icon } from './icons';

export type RowStatus = 'empty' | 'pending' | 'busy' | 'fresh' | 'stale' | 'failed' | 'manual';

export interface NarrationRow {
  id: string;
  index: number; // 在时间轴里的序号，从 1 开始
  thumb: string;
  text: string;
  status: RowStatus;
  error?: string;
  clip?: AudioClip;
  volume: number;
}

const STATUS_LABEL: Record<RowStatus, string> = {
  empty: '没有文字',
  pending: '待生成',
  busy: '生成中',
  fresh: '最新',
  stale: '已过期',
  failed: '失败',
  manual: '录音/上传',
};

export interface NarrationStats {
  withText: number; // 有旁白文字的镜头数（含片头片尾）
  imageWithText: number; // 有旁白文字的图片镜头数，用于“几个镜头有文字”
  needAudio: string[]; // 还没生成或已过期的 AI 配音镜头
  stale: string[]; // 已过期的 AI 配音镜头
  failed: string[]; // 最近一次生成失败的镜头
  regenAll: string[]; // 所有有文字的 AI 配音镜头
}

interface NarrationListProps {
  rows: NarrationRow[];
  disabled: boolean; // 语音引擎加载中或批量生成中，暂不能开始新的生成
  onGenerate: (ids: string[]) => void;
  onOpen: (id: string) => void;
}

/*NarrationList
 *@Description: 项目面板里的镜头配音清单: 每个镜头一行, 显示状态并提供生成、更新、重试、重新生成和试听
 */
const NarrationList: React.FC<NarrationListProps> = ({ rows, disabled, onGenerate, onOpen }) => {
  const [playingId, setPlayingId] = useState<string | null>(null);

  useEffect(() => () => stopAudition(), []);

  const play = (row: NarrationRow) => {
    if (!row.clip) return;
    if (playingId === row.id) {
      stopAudition();
      setPlayingId(null);
      return;
    }
    setPlayingId(row.id);
    auditionClip(row.clip, row.volume, () => setPlayingId((cur) => (cur === row.id ? null : cur)));
  };

  if (rows.length === 0) return null;

  return (
    <div className="vm-nlist">
      <div className="vm-nlist-title">镜头配音</div>
      <ul aria-label="镜头配音清单">
        {rows.map((row) => (
          <li key={row.id} className={`vm-nrow ${row.status}`} data-status={row.status}>
            <button type="button" className="vm-nrow-main" title={row.status === 'empty' ? '去这个镜头填写旁白文字' : '打开这个镜头的旁白设置'} onClick={() => onOpen(row.id)}>
              <span className="vm-nrow-thumb" style={row.thumb ? { backgroundImage: `url(${row.thumb})` } : undefined}>
                <i>{row.index}</i>
              </span>
              <span className="vm-nrow-body">
                <span className="vm-nrow-text">{row.text.trim() || '点击去填写旁白文字'}</span>
                {row.status === 'failed' && row.error && <span className="vm-nrow-err">{row.error}</span>}
              </span>
            </button>
            <span className="vm-nrow-chip">
              {row.status === 'busy' && <span className="dz-spinner vm-spin" aria-hidden="true" />}
              {STATUS_LABEL[row.status]}
            </span>
            <span className="vm-nrow-actions">
              {(row.status === 'fresh' || row.status === 'manual') && row.clip && (
                <button type="button" className="vm-icon-btn" aria-label={playingId === row.id ? '停止试听' : '试听'} title="试听" onClick={() => play(row)}>
                  <Icon name={playingId === row.id ? 'stop' : 'play'} size={14} />
                </button>
              )}
              {row.status === 'fresh' && (
                <button type="button" className="vm-icon-btn" aria-label="重新生成" title="重新生成这个镜头的配音" disabled={disabled} onClick={() => onGenerate([row.id])}>
                  <Icon name="refresh" size={15} />
                </button>
              )}
              {row.status === 'pending' && (
                <button type="button" className="vm-nrow-btn" disabled={disabled} onClick={() => onGenerate([row.id])}>
                  生成
                </button>
              )}
              {row.status === 'stale' && (
                <button type="button" className="vm-nrow-btn warn" disabled={disabled} onClick={() => onGenerate([row.id])}>
                  更新
                </button>
              )}
              {row.status === 'failed' && (
                <button type="button" className="vm-nrow-btn danger" disabled={disabled} onClick={() => onGenerate([row.id])}>
                  重试
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default NarrationList;
