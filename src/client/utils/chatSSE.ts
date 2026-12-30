// SSE 聊天通道。接口对齐 ChatWebSocket，让 App.tsx 能以最小改动在两种通道间切换。
//
// 与 WebSocket 不同，SSE 没有“持久连接”：每次发消息都是一次新的 POST 请求，
// 响应体是 text/event-stream 流。因此 connect/disconnect/isConnected 只是兼容壳，
// 真正的工作在 sendChatMessage 里：POST 发起后用 ReadableStream 逐帧解析 data: 事件。
import { api, apiFetch } from './api';
import type { WebSocketResponse, WebSocketCallback, WebSocketErrorCallback } from './websocket';

export class ChatSSE {
  private conversationId: string;
  private onMessage: WebSocketCallback;
  private onError: WebSocketErrorCallback;
  // 当前请求的中断控制器；发新消息或断开时用它取消上一条未结束的流
  private abortController: AbortController | null = null;

  constructor(
    conversationId: string,
    onMessage: WebSocketCallback,
    onError: WebSocketErrorCallback
  ) {
    this.conversationId = conversationId;
    this.onMessage = onMessage;
    this.onError = onError;
  }

  // SSE 无需预先建连；保留该方法只为与 ChatWebSocket 接口一致。
  // 立即回调一个 connected 事件，让 App 的状态逻辑与 WS 保持一致。
  connect(): Promise<void> {
    this.onMessage({ type: 'connected' });
    return Promise.resolve();
  }

  disconnect(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  // SSE 是“随发随连”，这里始终视为可用（真正的失败在发送时通过 onError 暴露）。
  isConnected(): boolean {
    return true;
  }

  sendChatMessage(
    message: string,
    agentType: string,
    model?: string,
    apiKey?: string,
    imageUrl?: string
  ): void {
    // 取消上一条可能还在进行的流
    this.disconnect();
    this.abortController = new AbortController();

    void this.stream(
      {
        message,
        agentType,
        model,
        apiKey,
        imageUrl,
      },
      this.abortController.signal
    );
  }

  private async stream(
    body: { message: string; agentType: string; model?: string; apiKey?: string; imageUrl?: string },
    signal: AbortSignal
  ): Promise<void> {
    try {
      const res = await apiFetch(api(`api/chat/${this.conversationId}/stream`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });

      if (!res.ok || !res.body) {
        // 非流式错误（如 400/401/500），尽量读出错误信息
        let errMsg = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          errMsg = data?.error || data?.message || errMsg;
        } catch {
          // 响应不是 JSON，沿用状态码
        }
        this.onMessage({ type: 'error', error: errMsg });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      // SSE 帧以空行（\n\n）分隔，每帧可能含多行 data:
      // eslint-disable-next-line no-constant-condition
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let sep: number;
        // 逐个取出完整的事件帧
        while ((sep = buffer.indexOf('\n\n')) !== -1) {
          const rawFrame = buffer.slice(0, sep);
          buffer = buffer.slice(sep + 2);
          this.dispatchFrame(rawFrame);
        }
      }
      // 处理可能残留的最后一帧（无结尾空行）
      if (buffer.trim()) {
        this.dispatchFrame(buffer);
      }
    } catch (error) {
      // 主动中断（切换消息/断开）不算错误
      if (signal.aborted) return;
      const err = error instanceof Error ? error : new Error(String(error));
      this.onError(err);
      this.onMessage({ type: 'error', error: err.message });
    } finally {
      this.abortController = null;
    }
  }

  // 解析一帧 SSE，取出所有 data: 行拼成 JSON 并回调。
  private dispatchFrame(frame: string): void {
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      const trimmed = line.replace(/\r$/, '');
      if (trimmed.startsWith('data:')) {
        // 去掉 "data:" 前缀和其后可选的一个空格
        dataLines.push(trimmed.slice(5).replace(/^ /, ''));
      }
      // 忽略 event:/id:/注释行等
    }
    if (dataLines.length === 0) return;

    const payload = dataLines.join('\n');
    try {
      const data: WebSocketResponse = JSON.parse(payload);
      // 调试：打印每帧到达前端的时间，与后端日志对照，判断缓冲发生在哪一端
      console.log('[chatSSE] frame', data.type, (data.content || '').length, performance.now().toFixed(0));
      this.onMessage(data);
    } catch {
      // 非 JSON 数据帧，忽略
    }
  }
}
