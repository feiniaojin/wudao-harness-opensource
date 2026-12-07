import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    // The ambient shell may export NODE_ENV=production, which makes React load its
    // production build and drop the dev-only `React.act` that RTL needs.
    env: { NODE_ENV: 'test' },
    setupFiles: ['./vitest.setup.ts'],
    include: ['**/*.test.{ts,tsx}'],
  },
});
