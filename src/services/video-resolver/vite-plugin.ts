// 开发环境的解析接口：POST /api/video/resolve，在 Vite 把 /api 转发到后端之前处理
// 生产环境需要后端（Go ifix-service）实现同一个接口，请求与响应格式见 resolveVideo / ResolvedMedia

import type { IncomingMessage, ServerResponse } from 'http';
import type { Plugin } from 'vite';
import { ResolveError, resolveVideo } from './index';

const PATH = '/api/video/resolve';
const MAX_BODY = 8 * 1024;
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 20; // 每个 IP 每分钟最多 20 次，避免被当作批量抓取工具

const hits = new Map<string, number[]>();

const rateLimited = (ip: string): boolean => {
  const now = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 1000) hits.clear(); // 防止长时间运行后 Map 无限增长
  return list.length > RATE_LIMIT;
};

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    // 超出上限后继续读完但丢弃内容，读完再返回 413；直接断开连接客户端只会看到网络错误
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) reject(new ResolveError('请求内容太大', 413, 'bad_input'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

export const videoResolverPlugin = (): Plugin => ({
  name: 'ifixai-video-resolver',
  configureServer(server) {
    server.middlewares.use(PATH, (req, res) => {
      void (async () => {
        if (req.method !== 'POST') {
          send(res, 405, { error: '只支持 POST' });
          return;
        }
        const ip = req.socket.remoteAddress ?? 'unknown';
        if (rateLimited(ip)) {
          send(res, 429, { error: '请求太频繁，请一分钟后再试', code: 'rate_limited' });
          return;
        }
        try {
          const raw = await readBody(req);
          let text = '';
          try {
            text = String((JSON.parse(raw || '{}') as { text?: unknown }).text ?? '');
          } catch {
            throw new ResolveError('请求格式错误', 400, 'bad_input');
          }
          send(res, 200, await resolveVideo(text));
        } catch (error) {
          if (error instanceof ResolveError) {
            send(res, error.status, { error: error.message, code: error.code });
            return;
          }
          server.config.logger.error(`[video-resolver] ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
          send(res, 500, { error: '解析失败，请稍后重试', code: 'internal' });
        }
      })();
    });
  },
});
