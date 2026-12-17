// 视频地址解析：按链接识别平台并分发；目前只支持抖音

import { ResolveError, ResolvedMedia, resolveDouyin } from './douyin';

export { ResolveError };
export type { ResolvedMedia };

export const SUPPORTED_PLATFORMS = ['抖音'];

/*resolveVideo
 *@Description: 解析分享文案或链接, 返回视频直链与作品信息; 不支持的平台抛出 ResolveError(400)
 */
export const resolveVideo = async (text: string): Promise<ResolvedMedia> => {
  const input = String(text ?? '').trim();
  if (!input) throw new ResolveError('请粘贴分享文案或链接', 400, 'bad_input');
  if (input.length > 2000) throw new ResolveError('内容太长，请只粘贴分享文案', 400, 'bad_input');
  if (/douyin\.com|iesdouyin\.com/i.test(input)) return resolveDouyin(input);
  throw new ResolveError(`暂时只支持${SUPPORTED_PLATFORMS.join('、')}的分享链接`, 400, 'bad_input');
};
