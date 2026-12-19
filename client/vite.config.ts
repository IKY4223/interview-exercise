import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Запросы /api уходят на сервер, поэтому в браузере один адрес и CORS не нужен.
// Порт должен совпадать с PORT в server/src/config.ts.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { "/api": "http://127.0.0.1:3001" },
  },
});
