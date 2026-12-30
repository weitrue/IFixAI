import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { videoResolverPlugin } from './src/services/video-resolver/vite-plugin';

// https://vitejs.dev/config/
export default defineConfig({
  root: path.resolve(__dirname, 'src/client'),
  plugins: [react(), videoResolverPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src/client'),
    },
  },
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
        ws: true, // Enable WebSocket proxying
        // SSE 流式：默认代理会缓冲响应，导致前端要等整段结束才一次性拿到。
        // 这里在转发请求/响应时关闭缓冲，让流式数据逐段透传。
        configure: (proxy) => {
          proxy.on('proxyReq', (proxyReq) => {
            // 告知上游不要压缩，压缩会迫使代理缓冲整段再解压
            proxyReq.setHeader('Accept-Encoding', 'identity');
          });
          proxy.on('proxyRes', (proxyRes) => {
            // nginx/代理识别该头后不缓冲 SSE
            proxyRes.headers['x-accel-buffering'] = 'no';
          });
        },
      },
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/client'),
    emptyOutDir: true,
  },
});
