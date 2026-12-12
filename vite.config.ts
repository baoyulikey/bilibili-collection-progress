import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 只负责「打成一个 IIFE」。
 *
 * 几处刻意的选择：
 *   · formats: ['iife'] —— 内容脚本没有模块加载器，必须是自执行函数；
 *   · vue 不打成 external —— 油猴版要求 @grant none、零网络请求，框架必须内联；
 *   · target: chrome87 —— 兼容 QQ / 360 这类老内核（它们会报更低的内核版本）；
 *   · cssCodeSplit: false —— 样式是用 ?inline 读成字符串塞进 shadow 的，
 *     不该再产出独立的 .css 文件。
 */
export default defineConfig({
  plugins: [vue()],
  /**
   * 库模式默认**不会**把 process.env.NODE_ENV 替换掉（Vite 假设库的使用者自己定义），
   * 但我们的产物直接跑在浏览器里，那里根本没有 process —— 不替换就会在
   * 「第一次调用 Vue 内部 dev 判断」时抛 ReferenceError，卡片整块不显示。
   */
  define: {
    'process.env.NODE_ENV': '"production"'
  },
  build: {
    target: 'chrome87',
    outDir: '.build',
    emptyOutDir: true,
    cssCodeSplit: false,
    minify: 'esbuild',
    lib: {
      entry: 'src/entry.ts',
      name: 'BilibiliCollectionProgress',
      formats: ['iife'],
      fileName: () => 'content.js'
    },
    rollupOptions: {
      output: {
        extend: false,
        inlineDynamicImports: true
      }
    }
  }
});
