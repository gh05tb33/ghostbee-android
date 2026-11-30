import { defineConfig } from 'vitest/config';

// Unit tests cover the platform-independent modules in src/lib (crypto, protocol, state
// mapping, polling, storage wrapper, i18n). They never import react-native.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
