// API 配置
// 服务端地址优先用「设置 → 服务端连接」里保存的；没有设置时使用构建时的 VITE_API_URL；
// 都没有就用相对路径：开发时由 Vite 代理到本地 Go 服务（localhost:4000），部署时与页面同域
import { getServerConfig } from './server-config';

const BUILD_API_URL = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/+$/, '');

// 当前使用的服务端地址，空字符串表示本地
export const apiBase = (): string => getServerConfig().baseUrl || BUILD_API_URL;

const trimPath = (endpoint: string): string => (endpoint.startsWith('/') ? endpoint.slice(1) : endpoint);

// 拼接接口地址，例如 api('api/models') -> https://api.ifixt.xyz/api/models
export const api = (endpoint: string): string => {
  const base = apiBase();
  const path = trimPath(endpoint);
  return base ? `${base}/${path}` : `/${path}`;
};

export const UNAUTHORIZED_EVENT = 'ifixai:unauthorized';

/*apiFetch
 *@Description: 调用服务端接口; 设置了访问口令时自动带上, 服务端返回 401 时通知页面提示填写口令
 *@param url 用 api() 拼出来的地址
 *@param init 与 fetch 相同
 */
export const apiFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const { token } = getServerConfig();
  let options = init;
  if (token) {
    const headers = new Headers(init.headers);
    if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    options = { ...init, headers };
  }
  const res = await fetch(url, options);
  if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  return res;
};

// WebSocket 地址：浏览器的 WebSocket 不能带请求头，口令放在查询参数里
export const wsUrl = (endpoint: string): string => {
  const base = apiBase();
  const path = trimPath(endpoint);
  let url: string;
  if (base) {
    const parsed = new URL(base);
    parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    url = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/${path}`;
  } else {
    url = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/${path}`;
  }
  const { token } = getServerConfig();
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
};
