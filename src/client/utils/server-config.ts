// 服务端连接设置：地址和访问口令保存在浏览器本地，留空地址表示使用本地服务（开发代理 / 同域）

const STORAGE_KEY = 'ifixai.server';
const PROBE_TIMEOUT_MS = 8000;

export interface ServerConfig {
  baseUrl: string; // 空字符串表示本地默认
  token: string; // 访问口令，服务端没有启用时可以为空
}

export const LOCAL_SERVER_LABEL = '本地服务（默认）';
export const SERVER_PRESETS: { label: string; url: string }[] = [
  { label: '本地（默认）', url: '' },
  { label: 'https://api.ifixt.xyz', url: 'https://api.ifixt.xyz' },
];

const isLocalHost = (host: string): boolean => /^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host);

/*normalizeServerUrl
 *@Description: 整理用户填写的服务端地址: 空表示本地; 没写协议时本机和内网地址用 http, 其他用 https; 去掉末尾的斜杠和 /api
 *@param raw 用户输入
 *@return 规整后的地址(不带末尾斜杠); 空字符串表示使用本地服务; 不合法时抛出可直接展示的错误
 */
export const normalizeServerUrl = (raw: string): string => {
  const text = raw.trim();
  if (!text) return '';
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `${isLocalHost(text) ? 'http' : 'https'}://${text}`);
  } catch {
    throw new Error('服务端地址格式不正确，例如 https://api.ifixt.xyz');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('服务端地址只支持 http 或 https');
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/api$/i, '');
  return `${url.origin}${path}`;
};

export const getServerConfig = (): ServerConfig => {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<ServerConfig>;
    return {
      baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
      token: typeof parsed.token === 'string' ? parsed.token : '',
    };
  } catch {
    return { baseUrl: '', token: '' };
  }
};

export const setServerConfig = (config: ServerConfig): void => {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ baseUrl: config.baseUrl, token: config.token }));
  } catch {
    throw new Error('浏览器禁止了本地存储，无法保存服务端设置');
  }
};

export interface ProbeLine {
  ok: boolean;
  text: string;
}

export interface ProbeResult {
  ok: boolean; // 服务端可用，并且（需要口令时）口令正确
  lines: ProbeLine[];
}

const request = async (url: string, token?: string): Promise<Response> => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : undefined });
  } finally {
    window.clearTimeout(timer);
  }
};

const unreachableHint = (base: string): string => {
  const mixed = window.location.protocol === 'https:' && base.startsWith('http://') && !isLocalHost(new URL(base).host);
  if (mixed) return '当前页面是 https，浏览器不允许访问 http 的服务端，请改用 https 地址';
  return `无法连接：请检查地址是否正确、服务是否已启动、HTTPS 证书是否有效，以及服务端的 CORS_ORIGINS 是否包含当前页面地址 ${window.location.origin}`;
};

/*probeServer
 *@Description: 测试服务端连接: 先请求健康检查, 服务端要求口令时再验证口令是否正确
 *@param rawUrl 用户填写的服务端地址, 空表示本地
 *@param token 用户填写的访问口令
 *@return 每一步的结果, 用于在页面上逐行展示
 */
export const probeServer = async (rawUrl: string, token: string): Promise<ProbeResult> => {
  let base: string;
  try {
    base = normalizeServerUrl(rawUrl);
  } catch (error) {
    return { ok: false, lines: [{ ok: false, text: error instanceof Error ? error.message : String(error) }] };
  }

  const lines: ProbeLine[] = [];
  let authRequired = false;
  try {
    const res = await request(`${base}/api/health`);
    if (!res.ok) {
      return { ok: false, lines: [{ ok: false, text: `服务端返回了 ${res.status}，请确认地址指向的是 ifix-service` }] };
    }
    const body = (await res.json().catch(() => null)) as { data?: { authRequired?: boolean } } | null;
    authRequired = body?.data?.authRequired === true;
    lines.push({ ok: true, text: `已连接服务端 ${base || LOCAL_SERVER_LABEL}` });
  } catch (error) {
    const timeout = error instanceof DOMException && error.name === 'AbortError';
    return { ok: false, lines: [{ ok: false, text: timeout ? '连接超时，请检查地址和网络' : unreachableHint(base) }] };
  }

  if (!authRequired) {
    lines.push({ ok: true, text: token ? '服务端没有启用访问口令，填写的口令不会被使用' : '服务端没有启用访问口令' });
    return { ok: true, lines };
  }
  if (!token) {
    lines.push({ ok: false, text: '服务端需要访问口令，请填写后再测试' });
    return { ok: false, lines };
  }
  try {
    const res = await request(`${base}/api/auth/verify`, token);
    if (res.ok) {
      lines.push({ ok: true, text: '访问口令正确' });
      return { ok: true, lines };
    }
    lines.push({ ok: false, text: res.status === 429 ? '口令输错次数过多，请 10 分钟后再试' : '访问口令不正确' });
  } catch {
    lines.push({ ok: false, text: '验证口令时连接中断，请重试' });
  }
  return { ok: false, lines };
};
