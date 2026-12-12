import { defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';

/**
 * 测试跑在 jsdom 里：卡片要真的挂 Shadow DOM、要能派发指针事件，
 * 纯 node 环境测不出「点卡片穿透」「拖动瞬移」这类问题。
 *
 * 两层测试：
 *   tests/core + tests/ui/view-model  —— 纯逻辑，喂假环境；
 *   tests/page                        —— 加载构建产物 content.js，模拟真实页面。
 */
export default defineConfig({
  plugins: [vue()],
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
    testTimeout: 20000,
    restoreMocks: true,
    reporters: 'default'
  }
});
