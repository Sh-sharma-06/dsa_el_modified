import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import {trafficFlow} from './trafficFlow';

const apiTarget = process.env.VITE_API_BASE || 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react(), trafficFlow],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});

