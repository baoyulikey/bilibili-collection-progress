# 用 Vue 3 + TypeScript 重写这张卡片：重构方案

> **状态：已实施（2.0.0）。** 下面 12 节是动工前写的方案，保留原文以便对照「当初怎么想的」。
> 实际结果与方案的两处偏差写在第 13 节，末尾附了落地清单。
>
> 基线：v1.9.2 / 64 个测试全绿 / `content.js` 71 KB（gzip 22 KB）

---

## 0. 一页结论

**可以做，而且不需要改任何用户可见行为。**

推荐的不是「整个项目推倒重来」，而是**按层切开，只在值得的地方引入 Vue**：

| 层 | 现状 | 目标 | 理由 |
| --- | --- | --- | --- |
| 采集 / 计算（site、collect、progress、duration、placement） | 6 个 IIFE，约 870 行 | **TypeScript 纯模块，零 Vue 依赖** | 这些是纯逻辑，最容易测、最不该被框架污染 |
| 视图模型（presenter） | 1 个 IIFE，99 行 | `view-model.ts`，几乎逐行平移 | 已经和 DOM 解耦，只加类型 |
| 卡片 DOM（styles + card） | 109 + 392 行手写 refs / textContent | **Vue 3 单文件组件 + 3 个组合式函数** | 这里是真正的手工 DOM 记账，Vue 化收益最大 |
| 编排（app） | 197 行 | `app.ts`，**逻辑不动**，只加类型 | 对外句柄保持不变，它不需要知道 Vue 存在 |

**必须同时满足的四个硬前提**（不满足就别做）：

1. **模板必须预编译**——MV3 内容脚本受扩展 CSP 约束，`new Function` / `eval` 会被拦；运行时编译模板的 `vue.global.js` 直接不可用。
2. **CSS 必须注入 Shadow DOM，不能进 `document.head`**——这是项目从 1.0 起就立下的「只插一个宿主节点」承诺。
3. **宿主定位、拖动、显隐保持命令式**——不交给 Vue 的 patch，否则拖动时会有一帧的 rect 延迟，正好复现已修好的「瞬移」。
4. **产物仍是单文件 IIFE**——扩展「加载已解压」直接可用，油猴 `@grant none` 单文件安装。

**成本要说清楚**：devDependencies 从 1 个（jsdom）变成约 5 个（vue / vite / typescript / vitest / @vue/test-utils），产物从 71 KB 涨到约 110–140 KB（gzip 约 40 KB）。换来的是：手写 `refs` 与 `textContent` 全部消失，**「图标被整块覆盖抹掉」「重复 id 只更新第一个」这两类 bug 从根上不可能再发生**，后续加设置面板 / 快捷键 / 可拖动进度条的成本大幅下降。

**不推荐**：把 core 塞进 Vue 响应式；引入 Pinia（全局状态只有 5 个字段）；引入 vue-router；引入任何 UI 组件库；为了「现代」把零依赖构建换成完整前端工程（那会把「改一行源码、刷新就能看」的调试体验一起丢掉）。

---

## 1. 基线盘点

| 文件 | 行数 | 职责 | 迁移性质 |
| --- | --- | --- | --- |
| `src/core/util.js` | 50 | clamp / pad2 / 安全转数字 / 存储读写 | 加类型，逻辑不动 |
| `src/core/duration.js` | 52 | 时长与百分比解析、格式化 | 加类型，逻辑不动 |
| `src/core/site.js` | 452 | **唯一认识 B 站的地方** | 加类型 + `unknown` 收窄，逻辑不动 |
| `src/core/collect.js` | 84 | 数据优先级 + 缓存 | 加类型 |
| `src/core/progress.js` | 99 | 进度计算（累计时长口径） | 加类型 |
| `src/core/placement.js` | 135 | 落点打分 / 避让 | 加类型 |
| `src/ui/presenter.js` | 99 | 数据 → 文案（view-model） | 改名 `view-model.ts`，逐行平移 |
| `src/ui/styles.js` | 109 | CSS + HTML 模板 | **CSS 拆成 `card.css`；HTML 变成 `.vue` 模板** |
| `src/ui/card.js` | 392 | Shadow DOM 挂载、refs 记账、拖动、折叠、关闭 | **删掉，拆成 1 个组件 + 3 个 composable** |
| `src/app.js` | 197 | 主循环、状态、编排 | 加类型，**逻辑零改动** |
| `scripts/build.js` | 143 | 零依赖拼接 | 换成 Vite 构建 + 油猴头拼接 |
| `scripts/modules.js` | 23 | 模块顺序表 | 删除（由 import 图取代） |
| `tests/*` | 1100+ | 64 个用例 | 断言保留，运行器与加载方式调整 |

体积基线：`content.js` 71,147 B，gzip 22,799 B；`dist/*.user.js` 71,833 B。

---

## 2. 五个硬约束，以及它们各自把设计逼到了哪里

### 2.1 MV3 的 CSP 禁 `eval` → 模板必须预编译

Chrome 扩展的内容脚本跑在隔离世界，受扩展自身 CSP 约束，`unsafe-eval` 不可用。Vue 的**运行时编译**（`template: '<div>...'`）内部走 `new Function`，会在 MV3 下直接抛错——而且是运行到挂载时才炸，测试里未必能发现。

**对策**：只用 `vue.runtime.*`（不含 compiler），模板全部在构建期由 `@vue/compiler-sfc` 编译成 render 函数。SFC（`.vue`）天然满足这一点。

**验收手段**：构建后断言产物里不出现 `new Function`、`eval(`：

```js
// scripts/check-bundle.mjs
const code = fs.readFileSync('content.js', 'utf8');
for (const bad of ['new Function', 'eval(', 'unsafe-eval']) {
  if (code.includes(bad)) throw new Error(`产物里出现了 ${bad}，MV3 下会被 CSP 拦截`);
}
```

> 这条检查要一直留着，它是「某天有人图省事写了运行时模板」的唯一防线。

### 2.2 「只插一个宿主节点」→ 样式不能由 SFC 自动注入

`.vue` 里的 `<style>` 在默认配置下会被 Vite 打成 CSS 并在运行时注入 `document.head`。那等于往 B 站页面里写了一段全局 CSS——虽然 SFC 会加 `data-v-xxx` 作用域，但**违背了项目最核心的克制**：只允许一个 `#bcp-host`。

**对策**：样式单独放 `src/ui/card.css`，用 `?inline` 导入成字符串，挂载时 `<style>` 塞进 shadow root：

```ts
import cardCss from './card.css?inline';

const style = document.createElement('style');
style.textContent = cardCss;          // 只活在 shadow 里
shadow.appendChild(style);
```

`?inline` 是 Vite 内置能力，不额外注入、不产出独立文件。副作用：样式与模板不在同一个文件里，可接受——现有 CSS 已经是 109 行的独立字符串，本来就是分离的。

### 2.3 Chrome 88 / 老内核（QQ、360）→ 输出目标不能太低也不能太高

Vue 3 依赖 `Proxy`，这不影响（Chrome 49+ 就有）。真正的坑是**语法降级**：`??`、`?.`、`Object.hasOwn`、`Array.prototype.at` 在老 WebView 里可能缺失。

**对策**：`build.target: 'chrome87'`，让 esbuild 把这些语法降级；不使用 `Object.hasOwn` / `.at()` / `structuredClone`。`minimum_chrome_version` 维持 88 不变。

### 2.4 油猴版是单文件、`@grant none` → 运行时必须打进包里

不能 `@require` 一个 CDN 上的 Vue（那既引入网络依赖，又违反「零网络请求」）。Vue 运行时必须**内联进同一个 IIFE**。

**对策**：`formats: ['iife']`，`vue` 不设 external。扩展版也用同一份产物（manifest 的 `js: ["content.js"]` 不变），保证两个分发渠道行为严格一致——现在就是这么做的，别在重构里分开。

### 2.5 「点开 content.js 也能读懂」→ 保留一份可读产物

项目的 README 明确说过产物不压缩、方便别人读懂。Vue 运行时内联后这条承诺客观上做不到（那 100 KB 是压缩过的框架代码）。

**对策**：双产物。

| 产物 | 用途 | 形态 |
| --- | --- | --- |
| `content.js` / `dist/*.user.js` | 实际安装 | 压缩，仅此一份进 manifest |
| `dist/*.readable.js` | 阅读 / 调试 | 不压缩、保留注释与模块边界，不参与发布 |

并在 README 里把话说清楚：**业务代码在 `src/`，产物里的框架代码不用读**。

---

## 3. 目标结构

```
bilibili-collection-progress/
├─ src/
│  ├─ types.ts                 所有跨模块类型（Episode / ProgressModel / CardViewModel / Rect ...）
│  ├─ core/
│  │   ├─ util.ts
│  │   ├─ duration.ts
│  │   ├─ site.ts              ← 唯一认识 B 站
│  │   ├─ collect.ts
│  │   ├─ progress.ts
│  │   └─ placement.ts
│  ├─ ui/
│  │   ├─ Card.vue             模板（原 CARD_HTML）+ 无 style 块
│  │   ├─ card.css             原 CARD_CSS，原样搬
│  │   ├─ view-model.ts        原 presenter.ts
│  │   ├─ useDrag.ts           拖动（3px 阈值 / 按钮上不启动 / 不用 setPointerCapture）
│  │   ├─ usePlacement.ts      落点与夹紧（nextTick 后测量）
│  │   ├─ mount.ts             建宿主 + shadow + 挂 Vue，导出命令式句柄
│  │   └─ shield.ts            5 类事件的 stopPropagation
│  ├─ app.ts                   原 app.js，逻辑不动
│  └─ entry.ts                 单实例守卫 + app.start()
├─ scripts/
│  ├─ build.mjs                Vite 编程式构建 + 油猴头 + readable 产物
│  └─ check-bundle.mjs         CSP / 单实例 / 版本号一致性断言
├─ tests/
│  ├─ core/*.test.ts           原 5 个纯逻辑测试
│  ├─ ui/view-model.test.ts    原 presenter.test.js
│  ├─ ui/card.test.ts          组件级（mount + props + 事件）
│  └─ page/integration.test.ts 页面级：jsdom 加载产物，验证穿透 / 定位 / 开关
├─ tsconfig.json
├─ vite.config.ts
└─ content.js                  仍提交（保证「加载已解压」可用）
```

关键点：**目录名从 `src/*.js` 变成 `src/*.ts` 后，`content.js` 依然是提交进仓库的产物**，`git clone` 之后不装依赖也能直接 `加载已解压`。这条不能在重构里丢。

---

## 4. 边界：Vue 管什么、不管什么

这是整个方案里最需要写进 ARCHITECTURE.md 的一节。

| 职责 | 归属 | 理由 |
| --- | --- | --- |
| shadow 内部的结构、文案、class、进度条宽度 | **Vue** | 声明式，7 行文案一一对应即可 |
| 展开/折叠导致的 `display` 切换 | **Vue**（`v-show`） | 与结构同源，顺手就有 |
| 夜间模式 class | **Vue**（`:class`） | 同上 |
| `#bcp-host` 的 `left/top/right/bottom` | **命令式** | 每帧都在改，且拖动中必须「写样式 → 不 re-render」 |
| 拖动全过程（pointerdown → move → up） | **命令式**（composable） | 拖动中若触发 patch，测到的 rect 会比指针慢一帧 |
| 宿主 `display: none`（关闭 / 拿不到数据） | **命令式** | 关闭后要保证「什么都不再发生」，连 patch 都不要 |
| 800ms 主循环、href 变化判断 | **命令式**（app.ts） | 与 Vue 无关，是采集节奏 |
| 数据采集、进度计算 | **纯函数** | 最需要单测的部分 |

一句话概括：**Vue 只负责「卡片里面长什么样」，不负责「卡片待在哪里」。**

这个边界是 1.7.1 那个「松手瞬移」bug 的直接产物——那次的根因就是「位置」和「渲染」耦合在一起，松手后多跑了一次避让。Vue 化时如果把定位也交给响应式，等于把坑重新挖一遍，只是这次更隐蔽。

---

## 5. 关键设计决策

### D1 构建：Vite 库模式（`formats: ['iife']`）

三个候选：

| 方案 | 模板写法 | 依赖 | 评价 |
| --- | --- | --- | --- |
| **Vite + SFC**（推荐） | `<template>` | vite + @vitejs/plugin-vue | 标准、模板可读、`?inline` 现成 |
| esbuild + `h()` 渲染函数 | TS 里手写 VNode | 只需 esbuild + vue | 最轻（不引 compiler），但模板可读性明显变差，7 行文案要写成嵌套 `h()` |
| esbuild + 自写 SFC 插件 | `<template>` | 自己维护解析 | 不要自造轮子 |

```js
// scripts/build.mjs
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';

await build({
  configFile: false,
  plugins: [vue()],
  build: {
    target: 'chrome87',
    minify: 'esbuild',
    cssCodeSplit: false,
    lib: {
      entry: 'src/entry.ts',
      name: '__BCP_BUNDLE__',
      formats: ['iife'],
      fileName: () => 'content.js'
    },
    outDir: '.build'
  }
});
// 然后：读 .build/content.js → 拼油猴头 → 写 content.js / dist/*.user.js
```

### D2 模板预编译（见 2.1），用 SFC 天然满足

### D3 样式走 `?inline` 注入 shadow（见 2.2）

### D4 状态：3 个 `ref` + 一个 `shallowRef`

```ts
const vm = shallowRef<CardViewModel | null>(null);   // 每 800ms 整块替换
const open = ref(false);                              // 默认收起
const dark = ref(false);
const closed = ref(false);                            // 仅内存，绝不写 localStorage
```

- **`shallowRef` 而非 `ref`**：`vm` 每次都是新对象，整块替换即可；深响应会去 proxy 每一层，纯属浪费。
- **模型数组用 `markRaw`**：`episodes` 可能有上千条，一旦被 Vue 深度代理，内存和首次 patch 都会明显变慢。数据是只读的，不需要响应式。

### D5 异步测量：`watch(flush: 'post')` + rAF 合并

这是迁移里**最容易出错的一处**。现在 `paint()` 是同步的：先写文案，紧接着 `layout()` 量高度。Vue 里 DOM 更新是异步的，直接量会量到旧高度。

```ts
// usePlacement.ts
let queued = false;
function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; measureAndPlace(); });
}

watch(() => [vm.value, open.value], schedule, { flush: 'post' });
```

- `flush: 'post'` 保证在 DOM 更新之后；
- `rAF` 合并同一帧的多次 schedule（800ms 一次其实不会撞，但展开/收起会）；
- 拖动中直接 `return`（保留现有 `if (dragging) return` 的守卫）。

### D6 对外句柄完全不变 → `app.ts` 零改动

`card.js` 现在导出 `create()` 返回 `{ mount, paint, layout, setOpen, setDark, setVisible, isMounted, isOpen, isClosed }`。Vue 版**保持同一个接口**：

```ts
// mount.ts
export function createCard(options: CardOptions): CardHandle { ... }
```

`app.ts` 里 `var card = cardFactory.create({ hostId, positionStore, obstacles, onOrder })` 一行都不用改，只把 `var` 换成 `const`、加上类型。这是整个迁移能「小步走、每步可发布」的关键。

### D7 测试分两层，页面级集成必须保留

| 层 | 内容 | 为什么不能省 |
| --- | --- | --- |
| 组件级 | `mount(Card, { props })`，断文案、行数、`showPredict` | 快，改模板时反馈即时 |
| 页面级 | jsdom 造迷你 B 站页 + 加载**构建产物** + 真实点击 | 「点卡片穿透推荐列表」「拖动不进 left 定位」「关闭后主循环不让它回来」——这三类只有整页才测得出来 |

页面级测试**加载 `content.js` 产物而不是源码**，这样顺便验证了构建链（比如漏了 `?inline` 导致样式没进 shadow，组件级测试发现不了）。

### D8 测试运行器：Vitest（备选 `node:test` + tsx）

| 方案 | 优点 | 缺点 |
| --- | --- | --- |
| **Vitest**（推荐） | 直接吃 Vite 配置，`.vue` 与 TS 都免配；`@vue/test-utils` 一等公民 | 多一层依赖 |
| `node --test` + tsx | 保住「零测试框架」的调性 | `.vue` 需要自己接编译器；`node:test` 的断言风格与 `@vue/test-utils` 混用略别扭 |

现有 64 个用例的**断言内容基本可以逐条保留**（`assert.equal` → `expect().toBe()` 是机械替换），真正要重写的是加载方式：从「`new Function` 注入 `__BCP__`」变成「`import` 真实模块」。

---

## 6. 类型设计

```ts
// src/types.ts
export interface Episode {
  cid?: number;
  duration: number;          // 秒
  title: string;
}

export type ModelSource = 'state' | 'dom';

export interface ProgressModel {
  key: string;               // 'season:123' | 'pages:BVxxx' —— 顺序记忆的 key
  episodes: Episode[];       // 数组顺序 = 页面呈现顺序
  currentIndex: number;      // 数组下标
  reversed: boolean;
  source: ModelSource;
  title?: string;
}

export interface ProgressStats {
  total: number;
  watched: number;
  remain: number;
  percent: number;
  currentDuration: number;
  watchedInCurrent: number;
  rate: number;
  index: number;
  count: number;
  reversed: boolean;
}

export interface CardViewModel {
  percentText: string;          // '79.6%'
  percentNumber: string;        // '79.6'（大字 + 单独的 % 号）
  fillWidth: string;            // '79.60%'
  summaryText: string;          // '已看 01:02:03 / 共 02:30:00'
  episodeText: string;          // '3 / 25 集'
  currentText: string;          // '01:20 / 12:30'
  episodeRemainText: string;
  remainText: string;
  rateText: string;             // '1.0x' / '1.5x'
  episodePredictText: string;
  collectionPredictText: string;
  episodePredictLabel: string;  // '本集剩余按 1.5x 预计'
  collectionPredictLabel: string;
  showPredict: boolean;         // 非 1x 才为 true
  reversed: boolean;
  orderText: string;            // '正序' / '倒序'
}

export interface Rect { left: number; top: number; right: number; bottom: number; }
export interface Obstacle extends Rect { weight: number; }
export interface Size { width: number; height: number; }
```

`percentNumber` 是新增的：模板里不该出现 `percentText.replace('%','')` 这种字符串手术，视图模型给什么就显示什么。

`site.ts` 读 `window.__INITIAL_STATE__` 需要显式声明并**保持 `unknown` 收窄**——这是 TS 化里唯一有实际风险的地方（原来靠 `try/catch` + 层层的 `&&`）：

```ts
declare global {
  interface Window {
    __INITIAL_STATE__?: unknown;
    __BCP_CS__?: boolean;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}
```

要求：**任何一处 `as any` 都不允许**。宁可多写 5 行 `asRecord` + 判断，也不要让一个错误的字段路径在运行时变成静默 `undefined`——那正是上一版「重复 id 全显示 `-`」的同类问题。

---

## 7. 示例代码

### 7.1 `src/ui/Card.vue`

```vue
<script setup lang="ts">
import type { CardViewModel } from '../types';

defineProps<{ vm: CardViewModel; open: boolean; dark: boolean }>();
const emit = defineEmits<{ toggle: []; close: []; order: [] }>();
</script>

<template>
  <div class="card" id="card" :class="{ folded: !open, dark }">
    <div class="hd" id="hd">
      <span class="dot"></span>
      <span class="ttl" id="ttl">合集总进度</span>
      <span class="hdpct" id="hd-pct" v-show="!open">{{ vm.percentText }}</span>
      <button class="mini" id="fold"
              :title="open ? '收起内容（只留标题栏）' : '展开内容'"
              :aria-label="open ? '收起内容' : '展开内容'"
              :aria-expanded="open"
              @click.stop="emit('toggle')">{{ open ? '−' : '+' }}</button>
      <button class="mini close" id="close" title="关闭（刷新页面后才会再出现）"
              aria-label="关闭" @click.stop="emit('close')">×</button>
    </div>

    <div class="bd" id="bd" v-show="open">
      <div class="pct"><span id="pct">{{ vm.percentNumber }}</span><em>%</em></div>
      <div class="sub" id="sub">{{ vm.summaryText }}</div>
      <div class="bar"><div class="fill" id="fill" :style="{ width: vm.fillWidth }"></div></div>

      <div class="row"><span>当前集数</span><b id="ep">{{ vm.episodeText }}</b></div>
      <div class="row"><span>本集进度</span><b id="cur">{{ vm.currentText }}</b></div>
      <div class="row"><span>本集剩余时长</span><b id="rem-ep">{{ vm.episodeRemainText }}</b></div>
      <div class="row"><span>合集剩余时长</span><b id="rem">{{ vm.remainText }}</b></div>

      <!-- 倍速恒显；非 1x 时它和下面两行属于同一套「折算口径」，一起标蓝 -->
      <div class="row" id="rate-row" :class="{ predict: vm.showPredict }">
        <span>当前倍速</span><b id="rate">{{ vm.rateText }}</b>
      </div>
      <div class="row predict" id="ep-predict-row" v-show="vm.showPredict">
        <span id="ep-predict-label">{{ vm.episodePredictLabel }}</span>
        <b id="ep-predict">{{ vm.episodePredictText }}</b>
      </div>
      <div class="row predict" id="col-predict-row" v-show="vm.showPredict">
        <span id="col-predict-label">{{ vm.collectionPredictLabel }}</span>
        <b id="col-predict">{{ vm.collectionPredictText }}</b>
      </div>

      <div class="ft">
        <span>按住标题可拖动</span>
        <button class="order" id="order"
                :class="{ on: vm.reversed }"
                :title="'当前按' + vm.orderText + '排列，点一下切换'"
                @click.stop="emit('order')">
          <svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor"
               stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
               aria-hidden="true">
            <path d="M4.6 13.4V3.2M2.9 4.9l1.7-1.7 1.7 1.7"/>
            <path d="M11.4 2.6v10.2M9.7 11.1l1.7 1.7 1.7-1.7"/>
          </svg>
          <span id="order-text">{{ vm.orderText }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
```

注意几处刻意的克制：

- **id 全部保留**。不是为了「好看」，是为了让现有的 64 个断言原样跑通，迁移期能立刻看出差异。
- **不用 `v-for` 生成 7 行**。这 7 行是**结构契约**（行序、哪些行属于 `predict`、谁带「剩余」二字），写死比数据驱动更贴近测试意图，也不会为了「少写点 HTML」引入一层间接。
- **图标留在模板里**。1.9.2 那个 bug 的根因是 `refs.order.textContent = ...` 整块覆盖把 `<svg>` 抹了；模板里文字与图标是两个节点，`{{ }}` 只会动文本节点——**这类 bug 从此不存在**。

### 7.2 `src/ui/mount.ts`（对外句柄不变）

```ts
import { createApp, defineComponent, h, ref, shallowRef } from 'vue';
import Card from './Card.vue';
import cardCss from './card.css?inline';
import type { CardViewModel } from '../types';

export interface CardHandle {
  mount(): void;
  paint(vm: CardViewModel): void;
  layout(): void;
  setOpen(open: boolean): void;
  setDark(dark: boolean): void;
  setVisible(visible: boolean): void;
  isMounted(): boolean;
  isOpen(): boolean;
  isClosed(): boolean;
}

export function createCard(options: CardOptions): CardHandle {
  const vm = shallowRef<CardViewModel | null>(null);
  const open = ref(false);        // 默认收起
  const dark = ref(false);
  const closed = ref(false);
  let host: HTMLElement | null = null;
  let shadow: ShadowRoot | null = null;

  const Root = defineComponent({
    setup() {
      return () => {
        if (!vm.value) return null;
        return h(Card, {
          vm: vm.value, open: open.value, dark: dark.value,
          onToggle: toggle, onClose: close, onOrder: options.onOrder
        });
      };
    }
  });

  function mount() {
    if (host?.isConnected) { layout(); return; }

    host = document.createElement('div');
    host.id = options.hostId;
    host.style.cssText = 'position:fixed;z-index:2147483000;pointer-events:none;' +
      'right:20px;bottom:20px;';

    // 用户拖过：恢复位置，且从此不再自动避让
    const saved = options.positionStore.load();
    if (saved) applyManualPosition(saved);

    shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = cardCss;               // 只活在 shadow 里
    shadow.appendChild(style);

    const appEl = document.createElement('div');
    appEl.id = 'bcp-app';
    shadow.appendChild(appEl);

    (document.body || document.documentElement).appendChild(host);

    createApp(Root).mount(appEl);
    shieldEvents(shadow.getElementById('card')!);   // 5 类事件隔断
    useDrag(shadow.getElementById('hd')!, { host: () => host!, onEnd: saveManualPosition });
    usePlacement({ host: () => host!, vm, open, obstacles: options.obstacles });

    window.addEventListener('resize', layout);
    applyVisibility();
  }
  // ...
  return { mount, paint, layout, setOpen, setDark, setVisible, isMounted, isOpen, isClosed };
}
```

`paint(vm)` 变成了 `paintVm.value = vm`——**7 处 `textContent` 赋值、4 处 `style.display`、3 处 `classList.toggle` 全部消失**。这就是 392 行 → 约 180 行的来源。

### 7.3 `src/ui/useDrag.ts`

```ts
const DRAG_THRESHOLD = 3;   // 位移超过这个值才算「拖过」，否则当成一次点击

export function useDrag(handle: HTMLElement, opts: DragOptions) {
  let state: { dx: number; dy: number; startX: number; startY: number; moved: boolean } | null = null;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    // 点在按钮上直接放弃：setPointerCapture 会把 click 重定向到标题栏，
    // 按钮就「点了没反应」（1.6.0 减号点不动就是这个原因）。这里也索性不用 capture。
    if ((e.target as HTMLElement | null)?.closest('button')) return;

    const rect = opts.host().getBoundingClientRect();
    state = { dx: e.clientX - rect.left, dy: e.clientY - rect.top,
              startX: e.clientX, startY: e.clientY, moved: false };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });
  // onMove: 过阈值才从 right/bottom 切到 left/top；clamp 到视口内
  // onUp: moved ? (manual = true; clampIntoView(); save()) : 什么都不做
}
```

**原样保留的三条**：`DRAG_THRESHOLD = 3`、按钮上不启动、`onUp` 里不调避让。这三条各对应一个已修的线上 bug，不要「顺手优化」。

### 7.4 `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2020",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "verbatimModuleSyntax": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "noEmit": true,
    "types": ["vite/client"]
  },
  "include": ["src", "tests"]
}
```

---

## 8. 分阶段迁移

原则：**每个阶段结束都能构建、能跑测试、能装进浏览器自查**。不留「改到一半跑不起来」的分支。

### Phase 0 —— 锁定基线（工作量 S）

- 打 tag `v1.9.2`（已提交，作为回滚点）。
- 补一个「DOM 契约」测试：shadow 内 id 集合、明细行数（7）、行序、`#fold` 有 `aria-expanded`。迁移前后都跑，作为不变量。
- 三张对比截图已在 `docs/screenshots/`，迁移后逐张重拍对齐。

**验收**：64 绿 + 新契约绿。**回滚**：无改动。

### Phase 1 —— 工具链就位，业务代码不动（工作量 M）

- 加 devDeps：`vue`、`vite`、`@vitejs/plugin-vue`、`typescript`、`vitest`、`@vue/test-utils`（`jsdom` 升级到与 Vitest 兼容的版本）。
- `scripts/build.mjs`（Vite 构建 + 油猴头 + readable 产物）、`scripts/check-bundle.mjs`。
- `npm run build` 之后 `git diff content.js` 应该几乎没有差异（先拿旧的拼接口径对照，允许注释与引号差异）。
- 改 `package.json` scripts：`build` / `build:readable` / `test` / `typecheck` / `lint:bundle`。

**验收**：`content.js` 能装、能正常显示卡片、页面行为与 1.9.2 一致（截图）。**回滚**：删新增文件、`git checkout` 旧构建脚本。

> 这一阶段的价值：**先把不确定性最大的构建链打通**，业务代码一行没改。如果这一步的坑都趟不过去（CSP、`?inline`、IIFE 命名空间），就说明这事不值得做，此时止损成本最低。

### Phase 2 —— 核心层 TS 化（工作量 M-L，机械但要细心）

顺序：`util` → `duration` → `site` → `collect` → `progress` → `placement`。

- 只加类型、`unknown` 收窄、`readonly`，**逻辑一行不改**。
- 每改一个文件，立刻跑对应单测；测试同期改 `.ts`。
- `site.ts` 最重（452 行）：先给 `__INITIAL_STATE__` 留 `unknown`，把「读字段」抽成小函数，再把 `try/catch` 收敛成明确的 `null`。

**验收**：`tsc --noEmit` 零错，单测全绿。**回滚**：按文件粒度回滚。

### Phase 3 —— 视图模型（工作量 S）

`presenter.js` → `ui/view-model.ts`，新增 `percentNumber`，其余字段一一对应。测试从 `presenter.test.js` 平移，断言内容不改。

**验收**：99 行输出字段与 1.9.2 完全一致（可写一个临时脚本对拍：喂同一批 stats，比较 JSON）。

### Phase 4 —— 卡片 Vue 化（工作量 L，风险集中在这里）

按顺序：

1. `card.css`：`CARD_CSS` 原样搬，一个选择器都不改（shadow 化后不需要 `data-v` 前缀）。
2. `Card.vue`：`CARD_HTML` 逐行搬进 `<template>`，值换 `{{ }}`，`display` 换 `v-show`，`class` 换 `:class`。
3. `shield.ts`：5 类事件隔断，挂在 `#card` 上（保持现在的做法，不写成模板里的 5 个 `.stop`——那样模板会变得很难看出意图）。
4. `useDrag.ts` / `usePlacement.ts`：见 7.3 / D5。
5. `mount.ts`：拼起来，导出与旧 `card.create()` **完全一致**的句柄。
6. 删 `src/ui/card.js`、`src/ui/styles.js`；`app.ts` 只改 `import` 与类型。

**这一阶段的验收清单（必须逐条有用例）**：

| # | 断言 | 对应历史 bug |
| --- | --- | --- |
| 1 | 点击卡片内部不触发 `document` 上的 click | 点卡片穿透推荐列表（1.6.x） |
| 2 | 点 `#fold` 真的展开/收起，且 `#hd` 的 `left` 仍为 `''` | 减号点不动（setPointerCapture 重定向） |
| 3 | 拖到播放器上方松手，位置保持不变（不被避让踢走） | 松手瞬移（1.7.1） |
| 4 | 收起时 `.card` 宽度 = 展开时宽度 | 收起态不能缩成胶囊 |
| 5 | 收起时 `#hd` 仍在、`#hd-pct` 可见、可拖 | 同上 |
| 6 | 点 `×` 后 `host.style.display === 'none'`，跑 2 个 tick 也不回来；刷新后出现 | 关闭不持久化 |
| 7 | `#bd` 与 `#hd-pct` 的 `display` 在展开/收起间互斥 | 双百分比 |
| 8 | 明细恰好 7 行，行序固定 | 重复行 / 重复 id |
| 9 | 1.0x：`#rate` = `1.0x`、两行 `predict` 隐藏；1.5x：三行都显示且 `#rate-row` 带 `predict` | 1.9.0 / 1.9.1 |
| 10 | `#order` 里始终有 `svg.ico`，切换后文字变「倒序」 | 图标被 textContent 覆盖（1.9.2） |
| 11 | 展开后卡片不压播放器 / 选集面板 | placement |
| 12 | 换 href（SPA 换集）后重新取数、顺序记忆仍生效 | 1.5.x |

**回滚**：Phase 4 单独一个 commit，坏了 `git revert` 即回到「TS 化但 JS 渲染」的可用状态。

### Phase 5 —— 测试迁移收尾（工作量 M）

- 64 个用例迁到 Vitest，`assert` → `expect`。
- 页面级集成测试改为加载**产物** `content.js`（保持现有 `tests/support/page.js` 的迷你页面构造方式不变）。
- `check-bundle.mjs` 接进 `npm test`：无 `eval`、`#bcp-host` 唯一、`manifest.version` 与 `package.json` 一致、7 行 id 齐全。
- 打开覆盖率只看 `src/core` 与 `view-model`，不追求组件的行覆盖。

### Phase 6 —— 文档与发布（工作量 S）

- README：构建章节（`npm i && npm run build`）、产物说明（readable 那份不参与发布）、体积变化说明。
- ARCHITECTURE.md 新增一节「Vue 边界」（照搬第 4 节表格）。
- CHANGELOG：`2.0.0 —— 内部重写为 Vue 3 + TypeScript，用户可见行为无变化`，并列出四张截图。
- 重拍 `docs/screenshots/*.png`。**老坑提醒**：headless 用 `--window-size=1366,768` 出图是 1366×768，但 `--dump-dom` 里 `innerHeight` 只有 672，裁剪坐标一律以 PNG 的 IHDR 为准。

---

## 9. 风险与对策

| 风险 | 概率 | 影响 | 对策 |
| --- | --- | --- | --- |
| MV3 CSP 拦 `eval`，卡片整块不显示 | 中 | 高 | SFC 预编译 + `check-bundle` 断言，接进 `npm test` |
| 渲染异步导致落点抖动 / 避让失效 | **高** | 中 | `flush: 'post'` + rAF 合并；拖动中跳过 layout；用例 3、11 |
| SFC 样式注入 `document.head` 污染页面 | 中 | 高（违背核心承诺） | 只用 `card.css?inline`，`<style>` 不进 SFC |
| 大数组被深度代理，首屏变慢 | 中 | 中 | `shallowRef` + `markRaw(episodes)` |
| 产物 71 KB → 130 KB，油猴安装变慢 | 高 | 低 | 保留 readable 产物；README 说明；gzip 对比（22 KB → ~40 KB） |
| 失去「改源码刷新即可」 | 高 | 中 | 提交 `content.js`；`npm run dev:build --watch`；文档写清 |
| 老内核（QQ/360）白屏 | 低 | 高 | `target: 'chrome87'`；避开 `??` / `hasOwn` / `.at()` |
| 双轨期两份实现分叉 | 中 | 高 | **不做长期双轨**：Phase 2–5 在同一个 PR 内完成；阶段边界用 tag 保底 |
| 测试过紧绑死 id，改模板就红 | 中 | 低 | 迁移期保留 id；新用例用 `data-test` |
| `site.ts` 类型化时把容错写没了 | 中 | 高 | 禁止 `as any`；所有字段走 `asRecord` + 判空；`try/catch` 保留 |

---

## 10. 体积与性能预估

| 项 | 现在 | 预计 |
| --- | --- | --- |
| `content.js`（压缩） | 71 KB | 110–140 KB |
| gzip | 22.8 KB | 约 40 KB |
| 解析 + 执行 | — | 多约 15–25 ms（一次） |
| 每 800ms 的 patch | 手写 7 次 `textContent` | Vue diff 7 个文本节点，量级相同 |
| 内存 | 模型数组 | 多一个 Vue app 实例 + 7 个节点的 vnode，忽略不计 |

**结论**：体积翻倍是一次性成本，运行期开销可忽略。真正换来的是 UI 层的可维护性。

---

## 11. 明确不做的事

- **不引入 Pinia**：全局状态只有 `model / open / dark / closed` 四个，`ref` 足够。
- **不引入 vue-router / UI 组件库**：这是一张 252px 宽的卡片，不是应用。
- **不把 core 改成 class 或者响应式**：`progress.compute(model)` 是纯函数，是项目里最值得保留的部分，套上 `reactive` 只会让单测变麻烦。
- **不拆成多个 chunk / 不做代码分割**：内容脚本必须是单文件，动态 `import()` 在 MV3 里还要额外配置 `web_accessible_resources`，得不偿失。
- **不用 SSR / SSG / 任何需要 Node 运行时在浏览器跑的东西**。
- **不追求 100% 类型覆盖**：`site.ts` 里跟页面结构耦合的部分，类型只能是尽力而为，容错比类型重要。

---

## 12. 决策点：什么时候可以停

三个阶段结束都可以「停在这里」，而且都是可发布的完整体：

| 停在 | 状态 | 值不值 |
| --- | --- | --- |
| Phase 1 之后 | 构建链换成 Vite，源码仍是 JS | 如果后面发现 Vue 没必要，止损成本最低，还白得一套现代构建 |
| Phase 3 之后 | 核心层 + 视图模型都是 TS，卡片仍是手写 DOM | **性价比最高的一站**：类型收益拿了，UI 风险没碰 |
| Phase 5 之后 | 完整 Vue 3 + TS | 目标状态 |

我的判断：**Phase 1–3 稳赚**（类型 + 构建），**Phase 4 值得做**（消掉 refs 记账与两类结构性 bug），**Phase 6 必做**（否则半年后没人知道为什么有两份产物）。

如果只想验证可行性而不动主线：先在 `feat/vue-spike` 分支上把 Phase 1 + 4 做个最小样张（卡片能显示、能拖、能折叠、能切顺序），跑一遍 12 条回归清单，再决定要不要合并。样张不动 `main`，删掉分支就回到今天。

---

## 13. 实施结果（2.0.0）

### 与方案的偏差

| 项 | 方案预估 | 实际 |
| --- | --- | --- |
| `content.js` | 110–140 KB | **89.7 KB**（gzip 30 KB） |
| 测试数 | 64 | **65**（新增「展开后重新落点」） |
| 阶段 | 6 个阶段、分批提交 | 一次做完（用户要求不中途提交，最后统一确认） |
| 核心层 | 只加类型 | 多加了一层**环境注入**（`createSite(env)` 等），测试不必再 stub 全局 |

体积比预估小，原因是 `define: {'process.env.NODE_ENV': '"production"'}` 顺带把 Vue 的开发期分支
整个摇掉了 —— 不定义的话不仅运行时抛 `ReferenceError`，体积也会多出约 35 KB。
所以那条 `define` 既是正确性修复，也顺手省了体积。

### 落地清单

```
src/types.ts                  新增：model / stats / vm / rect 的类型
src/core/util.ts              ← util.js（拆出存储）
src/core/storage.ts           新增：localStorage + JSON 容错
src/core/duration.ts          ← duration.js
src/core/site.ts              ← site.js（环境注入，unknown 收窄）
src/core/collect.ts           ← collect.js（createCollect(site)）
src/core/progress.ts          ← progress.js（createProgress(site)）
src/core/placement.ts         ← placement.js
src/ui/view-model.ts          ← presenter.js（新增 percentNumber）
src/ui/card.css               ← styles.js 的 CARD_CSS
src/ui/Card.vue               ← styles.js 的 CARD_HTML
src/ui/useDrag.ts             拆自 card.js
src/ui/usePlacement.ts        拆自 card.js（layout / clampIntoView / manual）
src/ui/shield.ts              拆自 card.js
src/ui/mount.ts               拆自 card.js（对外句柄保持不变）
src/app.ts                    ← app.js（逻辑零改动）
src/entry.ts                  新增：单实例守卫
scripts/build.mjs             ← build.js（Vite）
scripts/check-bundle.mjs      新增：产物体检
scripts/preview-page.mjs      新增：假页面，截图用
tests/core/*.test.ts          ← 4 个纯逻辑测试
tests/ui/view-model.test.ts   ← presenter.test.js
tests/page/integration.test.ts ← integration.test.js（+ 展开落点）
删除：scripts/modules.js、tests/support/load.js、src/**/*.js
```

### 方案里没预料到、实施时才暴露的三件事

1. **Vite 库模式不替换 `process.env.NODE_ENV`** —— 产物在浏览器里直接抛
   `ReferenceError: process is not defined`，卡片整块不显示，而 jsdom 里的端到端测试
   之所以能抓到它，是因为产物是在 jsdom 窗口里 `eval` 的（那里也没有 `process`）。
2. **`requestAnimationFrame` 不适合当作「DOM 更新完了」的信号** —— 无头浏览器不产帧时
   回调不执行，`queued` 卡在 true，展开后不再布局，卡片就压在播放器上。
   这个问题组件级测试和 jsdom 端到端都看不见，是**真浏览器截图**才发现的。
   改用 `nextTick` 后正常，并补了一条「展开后重新落点」的断言（它锁结果，不锁时序）。
3. **SFC 的 `<style>` 会注入 `document.head`** —— 方案里预判到了，实际确认确实如此，
   所以最终 `Card.vue` 里**没有 style 块**，样式全部走 `card.css?inline`。

### 还留在方案外的事

- `vue-tsc` 没装，所以 `.vue` 模板内部不做类型检查（只检查 `src/**/*.ts`）。
  想加的话：`npm i -D vue-tsc` 并把 `typecheck` 改成 `vue-tsc --noEmit`。
- 组件级测试（`mount(Card, { props })`）没单独写，目前由 `page/` 端到端覆盖 ——
  改模板时反馈会慢一点（一次 1 秒左右）。真觉得慢再加 `tests/ui/card.test.ts`。
- `dist/*.readable.js` 有 255 KB，只用于阅读，不参与发布，也没进 manifest。
