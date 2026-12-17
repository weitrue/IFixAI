// 抖音分享链接解析（服务端运行）：分享文案 → 短链 → 作品 ID → 公开分享页数据 → 播放地址 → CDN 直链
// 只读取公开分享页已经给出的数据，不做去水印、不逆向网页接口签名；每一跳只允许抖音相关域名，防止被当作任意地址代理（SSRF）

export type ResolvedKind = 'video' | 'images';

export interface ResolvedMedia {
  platform: 'douyin';
  id: string;
  kind: ResolvedKind;
  title: string;
  author: string;
  authorAvatar: string;
  cover: string;
  createdAt: number | null; // 秒级时间戳
  shareUrl: string; // 规范化后的分享页地址
  video: {
    url: string; // CDN 直链（优先无水印版本，失败时为带水印版本）
    sourceUrl: string; // 分享页给出的播放地址，跳转后得到 url
    expiresAt: number | null; // 直链过期时间（秒级时间戳），从地址里解析，解析不到为 null
    width: number;
    height: number;
    duration: number; // 秒
    watermark: boolean;
  } | null;
  images: { url: string; width: number; height: number }[];
  music: { title: string; author: string; url: string } | null;
}

export class ResolveError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: 'bad_input' | 'not_found' | 'upstream' | 'blocked'
  ) {
    super(message);
    this.name = 'ResolveError';
  }
}

const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const TIMEOUT_MS = 10_000;
const MAX_HTML_BYTES = 3 * 1024 * 1024;
const MAX_HOPS = 5;

// 每一跳允许访问的域名：分享短链、分享页、播放跳转、视频 CDN
const PAGE_HOSTS = ['v.douyin.com', 'www.douyin.com', 'm.douyin.com', 'www.iesdouyin.com', 'iesdouyin.com'];
const PLAY_HOSTS = ['aweme.snssdk.com', 'api.amemv.com', 'aweme.amemv.com'];
const CDN_SUFFIXES = ['.douyinvod.com', '.zjcdn.com', '.bytecdn.cn', '.douyincdn.com', '.amemv.com', '.bytevcloudcdn.com', '.byteimg.com'];

const hostOk = (host: string, exact: string[], suffixes: string[] = []): boolean =>
  exact.includes(host) || suffixes.some((s) => host.endsWith(s));

const assertHost = (url: URL, exact: string[], suffixes: string[] = []): void => {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new ResolveError('链接协议不支持', 400, 'bad_input');
  if (!hostOk(url.hostname.toLowerCase(), exact, suffixes)) {
    throw new ResolveError(`跳转到了非抖音域名（${url.hostname}），已停止`, 502, 'blocked');
  }
};

const fetchWithTimeout = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { 'User-Agent': MOBILE_UA, 'Accept-Language': 'zh-CN,zh;q=0.9', ...(init.headers ?? {}) },
    });
  } catch (error) {
    if (ctrl.signal.aborted) throw new ResolveError('请求抖音超时，请稍后重试', 504, 'upstream');
    throw new ResolveError(`无法连接抖音：${error instanceof Error ? error.message : String(error)}`, 502, 'upstream');
  } finally {
    clearTimeout(timer);
  }
};

// 读取响应体时限制大小，避免异常响应占满内存
const readText = async (res: Response, limit: number): Promise<string> => {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (; ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ResolveError('分享页内容异常（过大）', 502, 'upstream');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
};

/*extractShareUrl
 *@Description: 从分享文案里取出抖音链接; 支持 v.douyin.com 短链、douyin.com/video/ID、iesdouyin.com/share/xxx/ID、带 modal_id 的网页链接
 */
export const extractShareUrl = (text: string): string => {
  const raw = String(text ?? '').slice(0, 2000);
  const m = raw.match(/https?:\/\/[^\s"'<>，。！？、]+/gi) ?? [];
  const url = m.map((u) => u.replace(/[)\]】」』,.;!?]+$/u, '')).find((u) => /(^|\.)(douyin|iesdouyin)\.com\//i.test(u));
  if (!url) throw new ResolveError('没有找到抖音链接，请粘贴完整的分享文案或 https://v.douyin.com/... 链接', 400, 'bad_input');
  return url;
};

const ID_PATTERNS = [/\/(?:share\/)?(?:video|note|slides)\/(\d{8,24})/, /[?&](?:modal_id|aweme_id|item_ids)=(\d{8,24})/];

const idFromUrl = (url: string): string | null => {
  for (const p of ID_PATTERNS) {
    const m = url.match(p);
    if (m) return m[1];
  }
  return null;
};

/*resolveAwemeId
 *@Description: 拿到作品 ID: 链接里已有就直接用, 否则手动跟随短链跳转(每一跳校验域名), 从最终地址里取
 */
const resolveAwemeId = async (shareUrl: string): Promise<string> => {
  const direct = idFromUrl(shareUrl);
  if (direct) return direct;
  let url = new URL(shareUrl);
  for (let i = 0; i < MAX_HOPS; i++) {
    assertHost(url, PAGE_HOSTS);
    const res = await fetchWithTimeout(url.toString(), { redirect: 'manual' });
    const loc = res.headers.get('location');
    const id = idFromUrl(url.toString()) ?? (loc ? idFromUrl(loc) : null);
    if (id) return id;
    if (!loc || res.status < 300 || res.status >= 400) break;
    url = new URL(loc, url);
  }
  throw new ResolveError('短链接已失效，或不是作品分享链接', 404, 'not_found');
};

interface RawItem {
  aweme_id?: string;
  desc?: string;
  create_time?: number;
  aweme_type?: number;
  author?: { nickname?: string; avatar_thumb?: { url_list?: string[] } };
  video?: {
    play_addr?: { url_list?: string[] };
    cover?: { url_list?: string[] };
    width?: number;
    height?: number;
    duration?: number;
  };
  images?: { url_list?: string[]; width?: number; height?: number }[] | null;
  music?: { title?: string; author?: string; play_url?: { url_list?: string[] } };
}

interface VideoInfoRes {
  item_list?: RawItem[];
  filter_list?: { filter_reason?: string; detail_msg?: string; notice?: string }[];
}

// 分享页把数据放在 window._ROUTER_DATA 里，作品在 loaderData 中名字形如 "video_(id)/page" / "note_(id)/page" 的条目下
const parseRouterData = (html: string): VideoInfoRes => {
  const m = html.match(/window\._ROUTER_DATA\s*=\s*(\{[\s\S]*?\})\s*<\/script>/);
  if (!m) throw new ResolveError('抖音分享页结构已变化，暂时无法解析', 502, 'upstream');
  let data: { loaderData?: Record<string, { videoInfoRes?: VideoInfoRes } | null> };
  try {
    data = JSON.parse(m[1]);
  } catch {
    throw new ResolveError('抖音分享页数据无法读取', 502, 'upstream');
  }
  const entry = Object.values(data.loaderData ?? {}).find((v) => v && v.videoInfoRes);
  if (!entry?.videoInfoRes) throw new ResolveError('分享页里没有作品数据', 502, 'upstream');
  return entry.videoInfoRes;
};

const first = (list?: string[] | null): string => (list && list.length > 0 ? list[0] : '');

// 地址形如 https://xxx.douyinvod.com/{签名}/{十六进制过期时间}/video/...，过期时间在第二段
const parseExpiry = (cdnUrl: string): number | null => {
  try {
    const seg = new URL(cdnUrl).pathname.split('/').filter(Boolean)[1] ?? '';
    if (!/^[0-9a-f]{8}$/i.test(seg)) return null;
    const ts = parseInt(seg, 16);
    const now = Date.now() / 1000;
    return ts > now - 86400 && ts < now + 86400 * 30 ? ts : null;
  } catch {
    return null;
  }
};

/*followPlayAddr
 *@Description: 请求分享页给出的播放地址, 不跟随跳转, 取 302 的 Location 作为 CDN 直链; 校验落点域名
 */
const followPlayAddr = async (playUrl: string): Promise<string> => {
  const url = new URL(playUrl);
  assertHost(url, PLAY_HOSTS, CDN_SUFFIXES);
  if (hostOk(url.hostname, [], CDN_SUFFIXES)) return url.toString();
  const res = await fetchWithTimeout(url.toString(), { redirect: 'manual' });
  const loc = res.headers.get('location');
  if (!loc || res.status < 300 || res.status >= 400) throw new ResolveError('播放地址没有返回视频直链', 502, 'upstream');
  const cdn = new URL(loc, url);
  assertHost(cdn, [], CDN_SUFFIXES);
  return cdn.toString();
};

/*resolveDouyin
 *@Description: 解析抖音分享文案, 返回作品信息与视频 CDN 直链(或图集图片列表)
 *@param text 分享文案或链接
 *@return 解析结果; 失败时抛出 ResolveError(带可直接展示的中文信息和 HTTP 状态码)
 */
export const resolveDouyin = async (text: string): Promise<ResolvedMedia> => {
  const shareInput = extractShareUrl(text);
  const id = await resolveAwemeId(shareInput);
  // 不论输入哪种链接，都请求同一个公开分享页；note/slides 类作品分享页也会兼容这个地址
  const shareUrl = `https://www.iesdouyin.com/share/video/${id}/`;
  const res = await fetchWithTimeout(shareUrl, { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new ResolveError(`抖音分享页返回 ${res.status}`, 502, 'upstream');
  const info = parseRouterData(await readText(res, MAX_HTML_BYTES));
  const item = info.item_list?.[0];
  if (!item) {
    const reason = info.filter_list?.[0];
    const msg = reason?.detail_msg || reason?.notice || reason?.filter_reason;
    throw new ResolveError(msg ? `作品无法查看：${msg}` : '作品不存在、已删除或仅作者可见', 404, 'not_found');
  }

  const images = (item.images ?? [])
    .map((img) => ({ url: first(img.url_list), width: img.width ?? 0, height: img.height ?? 0 }))
    .filter((img) => img.url);
  const kind: ResolvedKind = images.length > 0 ? 'images' : 'video';

  let video: ResolvedMedia['video'] = null;
  if (kind === 'video') {
    const wmUrl = first(item.video?.play_addr?.url_list);
    if (!wmUrl) throw new ResolveError('作品没有可播放的视频地址', 404, 'not_found');
    // 优先请求无水印的 play 地址，失败再回退到分享页给出的 playwm 地址
    const plainUrl = wmUrl.replace('/aweme/v1/playwm/', '/aweme/v1/play/');
    let sourceUrl = plainUrl;
    let url = '';
    try {
      url = await followPlayAddr(plainUrl);
    } catch {
      sourceUrl = wmUrl;
      url = await followPlayAddr(wmUrl);
    }
    video = {
      url,
      sourceUrl,
      expiresAt: parseExpiry(url),
      width: item.video?.width ?? 0,
      height: item.video?.height ?? 0,
      duration: Math.round((item.video?.duration ?? 0) / 100) / 10,
      watermark: /\/playwm\//.test(sourceUrl),
    };
  }

  const musicUrl = first(item.music?.play_url?.url_list);
  return {
    platform: 'douyin',
    id,
    kind,
    title: (item.desc ?? '').trim(),
    author: item.author?.nickname ?? '',
    authorAvatar: first(item.author?.avatar_thumb?.url_list),
    cover: first(item.video?.cover?.url_list),
    createdAt: item.create_time ?? null,
    shareUrl,
    video,
    images,
    music: musicUrl ? { title: item.music?.title ?? '', author: item.music?.author ?? '', url: musicUrl } : null,
  };
};
