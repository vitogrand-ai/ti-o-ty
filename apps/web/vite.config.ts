import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Библиотека графиков (recharts + d3-вендор) — в отдельный чанк, общий
        // для чарт-страниц (дашборд, отчёты), а не дублируется в каждой.
        manualChunks(id) {
          if (
            id.includes("node_modules/recharts") ||
            id.includes("node_modules/victory-vendor") ||
            id.includes("node_modules/d3-")
          ) {
            return "charts";
          }
        },
      },
    },
  },
  server: {
    // Порты сдвинуты (+1), чтобы TIOCRM работала одновременно с NEWCRM
    port: 5174,
    // Доступ через Cloudflare-туннель (интернет-ссылка на локальную CRM)
    allowedHosts: [".trycloudflare.com"],
    // Проксируем API, чтобы фронтенд ходил на /api без CORS-забот в dev
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:3002",
        changeOrigin: true,
      },
      // Публичная страница заказа: короткий /o/<токен> → API, как в проде
      // (см. deploy/nginx-tiocrm.conf). Без этого ссылка из карточки сделки
      // в dev упиралась бы в SPA-роутинг.
      "/o": {
        target: process.env.API_PROXY_TARGET ?? "http://localhost:3002",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/o/, "/api/order"),
      },
    },
  },
});
