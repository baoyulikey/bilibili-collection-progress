# 架构说明

这份文档写给想改代码的人：数据从哪来、怎么算、界面怎么渲染、以及为什么这么设计。

## 1. 一句话概括

从当前视频页读出「合集里有哪些集、每集多长」，结合 `<video>` 的当前播放位置，
算出「我站在整个合集的哪个位置」，然后渲染成一张悬浮卡片。

## 2. 数据流

```
                   ┌────────────────────────────────┐
                   │ 1. 采集  src/core/site.ts      │
                   │   （collect.ts 负责优先级+缓存） │
                   │                                │
  页面内联状态 ───▶ │  fromState()  ← 全局/脚本      │
  (__INITIAL_STATE__)│                               │
                   │  fromDom()    ← 分P/选集 DOM   │
                   └───────────────┬────────────────┘
                                   │ model = { episodes, currentIndex, title, key, source }
                                   ▼
                   ┌────────────────────────────────┐
   <video> 状态 ───▶ │ 2. 计算  src/core/progress.ts  │
   (currentTime /   │  compute(model) -> stats       │
    duration /      └───────────────┬────────────────┘
    playbackRate)                  │ stats = { total, watched, percent, ... }
                                   ▼
                   ┌────────────────────────────────┐
                   │ 3. 文案  src/ui/view-model.ts  │
                   │  toViewModel(stats)            │
                   └───────────────┬────────────────┘
                                   │ vm = { percentText, summaryText, ... }
                                   ▼
                   ┌────────────────────────────────┐
                   │ 4. 渲染  src/ui/Card.vue       │
                   │  Shadow DOM 里的 Vue 组件       │
                   └────────────────────────────────┘
```

`src/app.ts` 是编排层：决定什么时候重新取数据（首次进入 / SPA 换集 / 数据没建起来时重试），
持有「正序还是倒序」「夜间模式」这类跨模块状态，其余模块都是无副作用或局部状态的。

采集层、计算层、文案层、落点算法都是**纯逻辑 + 依赖注入**：`createSite(env)` 接收
`document / window / location`，`createCollect(site)`、`createProgress(site)` 逐层接上。
好处是测试可以塞一个假 document 进来，不必去 stub 全局变量；也让「谁依赖谁」在签名上就看得见。

**只有一处 DOM 写入**：在 `body` 上挂一个 `#bcp-host`，里面是 Shadow DOM 卡片。
收起只是给 `.card` 加一个 `folded` 类、把 `.bd`（内容区）`display:none`，宽度和标题栏都不变；
关闭则整块 `#bcp-host` 隐藏（只存在内存里，刷新即恢复）。
页面原有的节点一律不增、不删、不改属性 —— 早期版本会往选集标题里插一个百分比徽标，
结果是偶尔干扰选集点击，现在已经整段移除。

### 位置：自动避让 vs 用户手动

`layout()` 有两套策略，分界线是「用户有没有亲手拖过」（`manual`）：

| 模式 | 进入条件 | 行为 |
| --- | --- | --- |
| 自动 | 默认；位置来自右下角锚点 | 交给 `placement.place()` 避开选集面板 / 播放器，干净就不动 |
| 手动 | 用户拖动超过 3px 并松手（或读到 `bcp.pos`） | **位置归用户**：只做 `clampIntoView()` 夹回视口，绝不再避让 |

手动模式不能省。1.7.0 的松手时刻还会跑一次避让，用户把卡片放到播放器上方，
松手瞬间就被扔到候选落点里代价最小的那个角落 —— 看起来就是「瞬移 / 闪现」。
同理，拖动阈值（`DRAG_THRESHOLD`）之内不改任何内联样式：只是点一下标题栏，位置一个像素都不该动。

### 三种状态

| 状态 | 怎么进 | 表现 | 是否持久化 |
| --- | --- | --- | --- |
| 展开 | 点 `+` | 标题栏 + 内容区 | 否（每次进页面都是收起） |
| 收起 | 点 `−`（默认） | 只折叠内容区，标题栏留着：仍可拖动，右侧显示百分比 | 否 |
| 关闭 | 点 `×` | `#bcp-host` 整块 `display:none`，主循环也不会再把它画回来 | **否**（刷新才回来） |

关闭**故意不写 localStorage**：用户要的是「刷新后它自己回来」。一旦持久化，下次打开 B 站就永远见不到卡片了。

### 指针事件的两层约定

```
#bcp-host   pointer-events:none   ← 透明区域，绝不拦截点击
  └─ .card  pointer-events:auto   ← 点卡片就是点卡片（收起时同理，标题栏可拖）
```

卡片还会在 `pointerdown / mousedown / click / dblclick / contextmenu` 上 `stopPropagation()`：
它是 `position:fixed` 浮在推荐列表上的一块独立元素，但事件不认「谁在上面」，会一路冒到
`document`，被 B 站挂在页面上的委托监听接住 —— 表现就是「点一下卡片，页面跳到推荐视频」。
截住冒泡即可，完全不需要理解 B 站自己的逻辑。

早期版本为了不挡选集条目，把 `.card` 设成 `pointer-events:none`（点哪里都穿透）。
那是以「卡片不能用」换「选集能点」，方向反了：选集能不能点应该靠**落点避让**解决，
卡片自身必须是一个正常的、能吃鼠标的元素。

## 3. 模块职责

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `core/util.ts` | clamp、补零、安全转数字（纯函数） | — |
| `core/storage.ts` | localStorage 读写 + JSON 容错（隐私模式不抛错） | — |
| `core/duration.ts` | `"04:15" → 255`、`255 → "04:15"`、百分比格式化 | util |
| `core/site.ts` | **站点适配层**：唯一认识 B 站的地方（类名、状态字段、夜间模式），对外只输出通用结构；环境由外部注入 | util, duration |
| `core/collect.ts` | 采集编排：数据优先级 + 缓存；`obstacles()` 给出带权重的避让目标 | site |
| `core/progress.ts` | 进度计算（累计时长口径，支持倒序合集） | util, site |
| `core/placement.ts` | 浮层落点：在候选位置里挑「压到东西最少」的一个（纯几何） | — |
| `ui/card.css` | 卡片样式（`?inline` 读成字符串，只注入 Shadow DOM） | — |
| `ui/Card.vue` | 卡片结构：7 行文案、展开/收起、夜间模式、三个按钮 | view-model 的类型 |
| `ui/view-model.ts` | 把 stats 转成界面文案（可单测） | util, duration |
| `ui/usePlacement.ts` | 宿主定位：自动避让 / 手动夹紧，`nextTick` 后量尺寸 | placement, util |
| `ui/useDrag.ts` | 标题栏拖动（3px 阈值、按钮上不启动、松手不避让） | util |
| `ui/shield.ts` | 卡片内 5 类事件不冒泡到页面 | — |
| `ui/mount.ts` | 建宿主 + Shadow DOM + 挂 Vue，对外导出**命令式句柄** | Card.vue, card.css, 上面三个 |
| `app.ts` | 编排：状态、主循环、正序/倒序选择记忆 | 以上全部 |
| `entry.ts` | 单实例守卫 + 启动 | app |

### Vue 管什么、不管什么

这是 Vue 化之后最重要的一条边界，改代码前先看这张表：

| 职责 | 归属 | 理由 |
| --- | --- | --- |
| Shadow DOM 内部的结构、文案、class、进度条宽度 | **Vue**（`Card.vue`） | 声明式，7 行文案一一对应 |
| 展开 / 收起的 `display`、夜间模式 class | **Vue**（`v-show` / `:class`） | 与结构同源 |
| `#bcp-host` 的 `left / top / right / bottom` | **命令式**（`usePlacement`） | 每帧都在改，且拖动中不能触发重渲染 |
| 拖动全过程 | **命令式**（`useDrag`） | 拖动中若 patch，量到的矩形会比指针慢一帧 |
| 宿主 `display:none`（关闭 / 拿不到数据） | **命令式**（`mount.ts`） | 关闭后要保证「连 patch 都不要发生」 |
| 800ms 主循环、href 变化判断 | **命令式**（`app.ts`） | 是采集节奏，与渲染无关 |

一句话：**Vue 负责卡片里面长什么样，命令式负责卡片待在哪里。**
1.7.1 那个「松手瞬移」的根因就是位置和渲染耦合在一起，两者再交叉一次只会把坑挖得更隐蔽。

`mount.ts` 对外暴露的句柄与 1.9.2 手写 DOM 版**完全一致**（`mount / paint / setOpen / setDark /
setVisible / isMounted / isOpen / isClosed`），所以 `app.ts` 完全不需要知道 Vue 的存在。

## 4. 计算口径（核心约定）

```
进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
```

- 是「位置进度」，不是「实际看过多少」。直接点第 100 集，进度会一次跳到前面那些集的累计时长。
- 当前集已播放时长取 `<video>.currentTime`；如果选集列表里的时长（整数秒）与媒体实际
  `duration` 差超过 3 秒，按比例换算，避免长视频累积出几分钟误差。
- 明细区分两组，口径别混：
  - **内容口径**（一直在）：当前集数 / 本集进度 / 本集剩余时长 / 合集剩余时长 / 当前倍速。
    这两个「剩余」都是还没播的**内容时长**，不做任何折算。
  - **折算口径**（非 1x 才有）：`本集剩余按 1.5x 预计` / `合集剩余按 1.5x 预计` = 对应剩余内容 ÷ `playbackRate`，
    也就是「你实际还要坐在屏幕前多久」。
- 「当前倍速」这一行**任何情况都显示**（1x 写成 `1.0x`）：它既是折算两行的依据，也让用户
  随时能确认自己是不是被不小心调过倍速。两行「预计」在 1x 下与内容剩余完全同值，整组收起。
- **颜色就是口径**：非 1x 时「当前倍速 + 两行预计」这一组数值统一标蓝（类名 `predict`），
  上面内容口径的黑色数字与它一眼可分；1x 时倍速行去掉 `predict`，回到常规黑色。
- 不给「几点看完」那种时刻——暂停、拖动、改倍速都会让它立刻失效。

### 倒序合集

模型的 `episodes` 数组是**页面给的顺序**，`currentIndex` 是数组下标。有些合集的列表是
「最新在最前」，数组本身就是倒着排的，这时下标 0 其实是最新一集 —— 直接按 `i < index`
累加，会把后面所有集的时长都算进「已看」，第 1 集就显示 90%+。

所以 `model.reversed = true` 时，计算层先换算成「时间顺序上的位置」：

```js
index = reversed ? count - 1 - raw : raw;      // raw = 数组下标
// 累加时同样把数组下标翻过来：position = reversed ? count - 1 - i : i
```

`stats.index` 始终是**时间顺序**上的位置，展示层直接用，不需要知道正序倒序。
顺序按合集记在 `bcp.order`（`{ "season:900001": 1 }`，最多留 40 条），默认正序。

## 5. 页面结构依赖

采集层依赖 B 站这两个地方，改版时优先看这里：

**内联状态**（首选；B 站部分页面启动后会把内联脚本从 DOM 里删掉，但 `window.__INITIAL_STATE__` 还在——页面世界先读全局，读不到再扫 `<script>` 文本）

```js
window.__INITIAL_STATE__ = {
  cid, p,
  videoData: {
    bvid, cid,
    ugc_season: { id, sections: [{ episodes: [{ cid, title, arc: { duration } }] }] },
    pages: [{ cid, part, duration }]
  }
}
```

**DOM**（兜底）

```
.video-pod
├── .video-pod__header
│   └── .header-top > .left > .title + .amt「（22/46）」
└── .video-pod__body > .video-pod__list > .video-pod__item[data-key="BV…"]
    ├── .simple-base-item.head / .name + .stat-item.duration   ← 该视频（合集里的一项）
    └── .multi-p > .page-list > .page-item.sub                 ← 该视频自己的分 P（当前项带 active）
```

**优先按「视频自己的分 P」算**（`readPages` / `readPagesFromDom` 都先于合集）：
一个 25 P 的课程同时挂在 46 集的 UP 合集里时（真实案例 BV1Zn4y1X7AZ），看的是这门课，
按 25 P 算才对；按外层合集会把 46 个互不相关的课程加起来（1000 多小时）。
单 P 视频没有分 P，自然落回合集。

**多分区合集只算当前视频所在的分区**（真实案例 BV1psUBznEnY）：
`ugc_season` 可以再分若干 `sections`（「爆笑回顾」下分游戏王 / 恐龙战队等 9 个分区、共 160 集）。
看恐龙战队时只算恐龙战队那 17 集，标题也用分区名；顺序记忆的 key 是
`season:<合集id>:<分区id>`。状态路径按当前 cid / bvid 找分区；DOM 路径上方有一排分区标签
`.video-pod__slide .slide-item`（当前项带 `active`、`data-slide-value` 是分区 id），
列表 `.video-pod__list` 本身只渲染当前分区的条目。合集头部的「（160/160）」是合集总集数，
当前集要看条目内部的 `active`（`.simple-base-item.active`），头部计数只作兜底。

`site.ts` 里还列了几套备选选择器（`.video-section-list`、`.list-box`、`.cur-list`），
命中任意一套即可工作。所有选择器、状态字段名、夜间模式类名都只出现在 `site.ts` ——
**B 站改版时只需要改这一个文件**，`collect / progress / Card.vue / view-model` 一行都不用动。

## 6. 几个关键设计决定

### 6.1 状态从哪来：先全局，再脚本文本，最后 DOM

- 扩展的 content script 跑在**隔离世界**，读不到页面的 `window.__INITIAL_STATE__`；
  油猴 `@grant none` 跑在页面世界，读得到。所以 `readState()` 先看 `window.__INITIAL_STATE__`。
- 为什么必须补这一步：B 站在大页面上启动后会把那段巨大的 `window.__INITIAL_STATE__=…` 脚本
  **从 DOM 里删掉**（真实案例 BV1Zn4y1X7AZ，原脚本 2.25 MB），等我们注入时脚本文本已经没了，
  只剩全局对象。只扫 `<script>` 会拿不到状态，退到 DOM 兜底，还读成外层合集。
- 隔离世界拿不到全局时，退回扫描仍留在 DOM 里的 `<script>` 文本（老页面 / 小页面还在），
  自己按花括号配对截 JSON 再 `JSON.parse`，不注入脚本、不需要主世界权限。
- **但全局状态只属于首次加载的那条视频**：B 站是 SPA，换集只改地址栏和 DOM，
  `window.__INITIAL_STATE__` 不会更新。`readState()` / `fromState()` 会用地址栏的 BV 号核对状态里的
  `bvid`，对不上就跳过（继续找脚本或交给 DOM 兜底）；多 P 的当前集以地址栏 `?p=` 为准。
  换页后的 10 个 tick 内主循环还会持续重新取数据，等 B 站把新合集渲染完，避免旧 DOM 把模型定死。
- 都不行才走 DOM 兜底：优先读当前视频的 `.page-item.sub` 分 P 列表；没有再看合集列表。
  多分区合集的列表本来就是当前分区的条目，标题从 `.video-pod__slide .slide-item.active`
  读分区名（如「恐龙战队」），而不是头部的合集名（如「爆笑回顾」）。

不用 `world: "MAIN"` 或注入 `<script>` 桥接：前者要 Chrome 111+（会让 QQ 浏览器等低内核
直接加载失败），后者会被 CSP 拦，也违反「只插一个宿主」的底线。

### 6.2 为什么源码拆模块，产物却是单文件

三件事同时成立，才逼出「源码多文件 + 产物单文件」：

- 扩展的 content script 不支持 ESM；
- 用户脚本只能是单文件；
- 产物必须「加载已解压」就能用，所以 `extension/`（清单 + 脚本 + 图标）整目录提交进仓库。

2.0.0 起用 Vite 打成 IIFE（`scripts/build.mjs`），原因不再是「零依赖」，而是 Vue 单文件组件
必须经过编译。仍然坚持的几条：

| 约束 | 做法 |
| --- | --- |
| 不能运行时拼界面（MV3 CSP 禁 `eval`） | 模板由 `@vue/compiler-sfc` 在构建期编译，产物里只有 render 函数；`scripts/check-bundle.mjs` 断言产物不含 `new Function` / `eval(` |
| 样式不能进 `document.head` | `card.css` 用 `?inline` 读成字符串，挂载时塞进 Shadow DOM 的 `<style>` |
| 单文件、零网络 | Vue 运行时内联进同一个 IIFE，不设 external |
| 老内核（Chromium 88+） | `build.target: 'chrome87'` |
| 打开就能读懂 | 额外产出一份 `dist/*.readable.js`（不压缩）。业务代码在 `src/`，产物里的框架代码不用读 |

还有一处容易被忽略的构建细节：库模式下 Vite **不会**替换 `process.env.NODE_ENV`，
所以 `vite.config.ts` 里显式 `define` 成 `"production"`。不这么做，产物在浏览器里第一次调用
Vue 内部的 dev 判断时会抛 `ReferenceError: process is not defined`，卡片整块不显示。

### 6.3 扩展版与油猴版如何共存

两版的代码完全相同，只是宿主不同。用户可能同时装着，所以入口处加了跨世界标记：

```js
if (document.documentElement.getAttribute('data-bcp') === '1') return;
document.documentElement.setAttribute('data-bcp', '1');
```

扩展的隔离世界与页面共享同一棵 DOM，所以这个标记两边都看得见：先跑的占坑，后跑的直接退出。

### 6.4 落点是怎么选的

`placement.place(box, obstacles, viewport)` 只做几何运算：

1. 当前位置和所有障碍物都不相交 → 返回 `null`，原地不动（尊重用户拖到的地方，也避免抖动）；
2. 否则生成候选：**四个角**（右下优先）+ 每个障碍物的**上下左右外侧**，全部夹在视口内；
3. 每个候选算「代价 = 重叠面积 × 权重」，取最小；只有严格小于当前位置的代价才真的移动。

权重让取舍可以表达：`OBSTACLE_WEIGHT = { panel: 4, player: 1 }` —— 选集列表必须能点，
播放器只是不该被挡；两者都避不开时（1366×768 下展开的卡片确实没有空位），宁可压播放器一角。

代价函数是纯几何的，所以 `tests/core/placement.test.ts` 用真实量测的矩形跑，不需要 DOM。

## 7. SPA 处理

B 站切集不刷新页面，所以主循环每 800ms 检查一次 `location.href`：

- 变了 → 清空模型、清空状态缓存，立即重新采集；
- 没变但模型还没建起来 → 前 12 个 tick 每次都重试，之后每 8 个 tick 试一次（选集列表可能是异步渲染的）。

## 8. 测试策略

`npm test` 跑 Vitest（jsdom 环境），`npm run verify` 还会先过 `tsc --noEmit`、构建与产物体检。

| 层次 | 文件 | 覆盖 |
| --- | --- | --- |
| 纯函数 | `tests/core/duration.test.ts` | 时长 / 百分比的边界值 |
| 采集 | `tests/core/site.test.ts` | 状态解析（含 `undefined` 兜底）、合集 / 多P、缺失时长降级、DOM 兜底、面板矩形 |
| 计算 | `tests/core/progress.test.ts` | 首集、跳集、无 video、时长换算、越界、播完、倒序合集 |
| 文案 | `tests/ui/view-model.test.ts` | 小数位、倍速标注、倍速行恒显、非 1x 才多两行预计、越界夹取 |
| 落点 | `tests/core/placement.test.ts` | 干净不动、压面板挪开、收起态避让、面板优先于播放器、不越视口 |
| 端到端 | `tests/page/integration.test.ts` | 在 jsdom 里跑**构建产物**：数字文案、默认收起 / 展开 / 再收起、`×` 关闭后不复活、按在按钮上不拖动、点击不冒泡、拖到播放器上松手不被挪走、展开后重新落点、正序倒序切换与记忆 |

测试页面由 `tests/support/page.ts` 现场生成，不提交真实页面 HTML
（体积大，且是人家的页面内容）。结构对应关系见上文第 5 节。

端到端这层**加载的是 `extension/content.js` 产物而不是 `src/`**：这样构建链本身也在被测范围内
（例如样式忘了 `?inline` 就会表现为卡片没有样式）。两个必须知道的写法：

- 点击后要等一次宏任务再断言（Vue 的 DOM 更新是异步的）；
- jsdom 没有布局，所有矩形都是 0，涉及位置的用例都显式覆写 `getBoundingClientRect`。

## 9. 扩展与油猴版差异

| | 扩展版 | 油猴版 |
| --- | --- | --- |
| 运行环境 | content script（隔离世界） | Tampermonkey（页面世界，`@grant none`） |
| 分发 | `extension/` 整目录（清单 + 脚本 + 图标） | 单文件 `dist/*.user.js` |
| 更新 | 手动替换目录 / 商店 | Tampermonkey 自动更新（若发布到 GitHub） |
| 权限 | 无（清单里不声明任何权限） | 无（不申请 GM API） |

## 10. 目录结构

```
.
├── extension/                     「加载已解压」要选的就是这个文件夹
│   ├── manifest.json              扩展清单（MV3，不声明任何权限）
│   ├── content.js                 构建产物（勿直接编辑）
│   └── icons/
├── src/
│   ├── entry.ts                   入口：单实例守卫 + 启动
│   ├── app.ts                     编排：状态、主循环、顺序记忆
│   ├── types.ts                   model / stats / vm / rect
│   ├── core/                      纯逻辑，零 Vue 依赖
│   │   ├── util.ts  storage.ts  duration.ts
│   │   ├── site.ts                站点适配层（唯一认识 B 站的地方）
│   │   ├── collect.ts  progress.ts
│   │   └── placement.ts           落点（纯几何）
│   └── ui/
│       ├── Card.vue  card.css     模板与样式（无 style 块，样式走 ?inline）
│       ├── view-model.ts          stats -> 界面文案
│       ├── usePlacement.ts        宿主定位（避让 / 夹紧 / nextTick 后量尺寸）
│       ├── useDrag.ts             标题栏拖动
│       ├── shield.ts              事件不冒泡到页面
│       └── mount.ts               挂 Shadow DOM + 挂 Vue，导出命令式句柄
├── dist/                          油猴版与可读版产物
├── scripts/                       build.mjs / check-bundle.mjs / preview-page.mjs
├── tests/                         Vitest：core / ui / page 三层
└── docs/
```

`scripts/build.mjs` 是唯一写 `extension/content.js` 的地方：改完 `src/` 跑 `npm run build`，
产物就落在 `extension/` 里，扩展那边点一下刷新即可。**不要手改 `extension/content.js`，每次构建都会被覆盖。**

## 11. 常见改动位置

| 想改 | 改哪里 |
| --- | --- |
| 默认位置 / 边距 | `src/ui/mount.ts` 顶部的 `ANCHOR_RIGHT` / `ANCHOR_BOTTOM` |
| 默认就展开 | `src/ui/mount.ts` 里 `const open = ref(false)` 改成 `true` |
| 不要自动避让 | `src/core/collect.ts` 的 `obstacles()` 里去掉播放器 / 面板（去掉面板后会挡住点选集） |
| 避让优先级（谁更「不能让」） | `src/core/collect.ts` 的 `OBSTACLE_WEIGHT` |
| 配色 | `src/ui/card.css` 的 `--blue` 与 `.card.dark` |
| 收起态样式（宽度 / 标题栏 / 百分比） | `src/ui/card.css` 的 `.card.folded`、`.hd`、`.hdpct` |
| `−` `+` 图标 | `src/ui/Card.vue` 里 `#fold` 按钮的插值 |
| 百分比小数位 | `src/core/duration.ts` 的 `formatPercent` |

