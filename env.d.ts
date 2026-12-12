/// <reference types="vite/client" />

// .vue 的类型：只用来让 tsc 认得 import，真正的类型检查交给编辑器 / vue-tsc
declare module '*.vue' {
  import type { DefineComponent } from 'vue';

  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>;
  export default component;
}
