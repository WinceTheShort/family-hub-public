import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // With `changeOrigin` off, the API sees the Host that the browser used.
      // It compares that with the Origin header. The short string form of a
      // proxy entry would turn the option on.
      '/api': { target: 'http://127.0.0.1:3000', changeOrigin: false },
    },
  },
});
