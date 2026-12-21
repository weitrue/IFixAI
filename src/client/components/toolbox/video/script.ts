import { MAX_NARRATION_CHARS } from './model';

export type ScriptMode = 'fill' | 'replace';

export interface ScriptTarget {
  id: string;
  hasText: boolean; // 镜头现在是否已有旁白文字
}

export interface ScriptRow {
  shotId: string;
  text: string;
  truncated: boolean; // 原文超过上限，已截断
}

export interface ScriptPlan {
  rows: ScriptRow[];
  extra: string[]; // 没有镜头可放的多余段落
  unfilled: number; // 没有文字可放的镜头数
}

export const MAX_SCRIPT_BYTES = 1024 * 1024;

const CJK = /[\u3400-\u9fff]/;

// 段内换行：中文直接连接，其他语言补空格
const joinLines = (block: string): string => {
  const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.reduce((acc, line) => (acc ? acc + (CJK.test(acc.slice(-1)) || CJK.test(line[0]) ? '' : ' ') + line : line), '');
};

/*splitScript
 *@Description: 把文稿拆成段落: 有空行时按空行分段(段内换行并成一句), 没有空行时一行一段
 *@param raw 文稿原文
 *@return 非空段落列表
 */
export const splitScript = (raw: string): string[] => {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!text) return [];
  const blocks = text.split(/\n\s*\n/);
  const parts = blocks.length > 1 ? blocks.map(joinLines) : text.split('\n').map((line) => line.trim());
  return parts.filter(Boolean);
};

/*planScript
 *@Description: 把段落按顺序分配给镜头: fill 只填还没有文字的镜头, replace 覆盖全部镜头
 *@param paragraphs 段落列表
 *@param targets 按时间轴顺序排列的可填镜头
 *@param mode 分配方式
 *@return 分配结果、多余段落数和空缺镜头数
 */
export const planScript = (paragraphs: string[], targets: ScriptTarget[], mode: ScriptMode): ScriptPlan => {
  const eligible = mode === 'fill' ? targets.filter((t) => !t.hasText) : targets;
  const rows = paragraphs.slice(0, eligible.length).map((text, i) => ({
    shotId: eligible[i].id,
    text: text.slice(0, MAX_NARRATION_CHARS),
    truncated: text.length > MAX_NARRATION_CHARS,
  }));
  return {
    rows,
    extra: paragraphs.slice(eligible.length),
    unfilled: Math.max(0, eligible.length - rows.length),
  };
};

/*decodeScript
 *@Description: 读取 txt 内容: 优先 UTF-8, 失败再按 GBK 解码(国内常见的记事本旧编码)
 *@param buffer 文件字节
 *@return 文本
 */
export const decodeScript = (buffer: ArrayBuffer): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('gbk').decode(buffer);
  }
};
