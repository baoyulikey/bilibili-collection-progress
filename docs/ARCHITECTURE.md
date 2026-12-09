# 架构说明

这份文档写给想改代码的人：数据从哪来、怎么算、界面怎么渲染、以及为什么这么设计。

## 1. 一句话概括

从当前视频页读出「合集里有哪些集、每集多长」，结合 `<video>` 的当前播放位置，
算出「我站在整个合集的哪个位置」，然后渲染成一张悬浮卡片。

## 2. 数据流

```
                   ┌──────────────────────────────┐
                   │ 1. 采集  src/core/site.js    │
                   │   （collect.js 负责优先级+缓存）│
                   │                              │
  页面内联状态 ───▶ │  fromState()  ← 扫 <script>  │
  (__INITIAL_STATE__)│                             │
                   │  fromDom()    ← 选集列表 DOM  │
                   └───────────────┬──────────────┘
                                   │ model = { episodes, currentIndex, key, source }
                                   ▼
                   ┌──────────────────────────────┐
   <video> 状态 ───▶ │ 2. 计算  src/core/progress.js│
   (currentTime /   │  compute(model) -> stats     │
    duration /      └───────────────┬──────────────┘
    playbackRate)                  │ stats = { total, watched, percent, ... }
                                   ▼
                   ┌──────────────────────────────┐
                   │ 3. 文案  src/ui/presenter.js │
                   │  toViewModel(stats)          │
                   └───────────────┬──────────────┘
                                   │ vm = { percentText, summaryText, ... }
                                   ▼
                      ┌──────────────────────────────┐
                      │ 4. 渲染  src/ui/card.js      │
                      │ Shadow DOM + 拖动 + 关闭/避让 │
                      └──────────────────────────────┘
```

`src/app.js` 是编排层：决定什么时候重新取数据（首次进入 / SPA 换集 / 数据没建起来时重试），
持有「关闭状态」「夜间模式」这类跨模块状态，其余模块都是无副作用或局部状态的。

**只有一处 DOM 写入**：在 `body` 上挂一个 `#bcp-host`，里面是 Shadow DOM 卡片。
页面原有的节点一律不增、不删、不改属性 —— 早期版本会往选集标题里插一个百分比徽标，
结果是偶尔干扰选集点击，现在已经整段移除。

## 3. 模块职责

| 模块 | 职责 | 依赖 |
| --- | --- | --- |
| `core/util.js` | clamp、补零、安全转数字、localStorage 读写 | — |
| `core/duration.js` | `"04:15" → 255`、`255 → "04:15"`、百分比格式化 | util |
| `core/site.js` | **站点适配层**：唯一认识 B 站的地方（类名、状态字段、夜间模式都在这里），对外只输出通用结构 | util, duration |
| `core/collect.js` | 采集编排：数据优先级 + 缓存 | site |
| `core/progress.js` | 进度计算（累计时长口径） | util, site |
| `core/placement.js` | 浮层落点：卡片与选集面板相交时算出新位置（纯几何） | — |
| `ui/styles.js` | 卡片的 CSS 与 HTML 模板（全静态字符串） | — |
| `ui/presenter.js` | 把 stats 转成界面文案（可单测） | util, duration |
| `ui/card.js` | 悬浮卡片：Shadow DOM、拖动、位置持久化、避让选集面板 | styles, util, placement |
| `app.js` | 编排：状态、主循环、模块装配 | 以上全部 |

## 4. 计算口径（核心约定）

```
进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
```

- 是「位置进度」，不是「实际看过多少」。直接点第 100 集，进度会一次跳到前面那些集的累计时长。
- 当前集已播放时长取 `<video>.currentTime`；如果选集列表里的时长（整数秒）与媒体实际
  `duration` 差超过 3 秒，按比例换算，避免长视频累积出几分钟误差。
- 「剩余时长」是还没看的**内容时长**；「预计还需 / 按 1.5x 预计」= 剩余时长 ÷ `playbackRate`，
  是你实际要坐在屏幕前的时间。不给「几点看完」那种时刻——暂停、拖动、改倍速都会让它立刻失效。

## 5. 页面结构依赖

采集层依赖 B 站这两个地方，改版时优先看这里：

**内联状态**（首选）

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
│   └── .header-top > .left > .title + .amt「（3/25）」
└── .video-pod__body > .video-pod__list > .video-pod__item
    └── .simple-base-item > .name + .stat-item.duration「04:15」
```

`site.js` 里还列了几套备选选择器（`.video-section-list`、`.list-box`、`.cur-list`），
命中任意一套即可工作。所有选择器、状态字段名、夜间模式类名都只出现在 `site.js` ——
**B 站改版时只需要改这一个文件**，`collect / progress / card / presenter` 一行都不用动。

## 6. 三个关键设计决定

### 6.1 为什么不直接读 `window.__INITIAL_STATE__`

内容脚本运行在**隔离世界**，读不到页面的全局变量。早期版本用 `world: "MAIN"`（Chrome 111+）
或注入 `<script>` 桥接，前者在 QQ 浏览器这类内核偏低的浏览器上会让整个扩展加载失败，
后者会被 CSP 拦。

现在改成：扫描 `<script>` 标签的**文本内容**，自己按花括号配对截出 JSON 再 `JSON.parse`。
不注入脚本、不需要主世界权限，Chromium 88+ 通用。

### 6.2 为什么源码拆模块，产物却是单文件

- 扩展的 content script 不支持 ESM，引入打包器会让「改一行→跑一次」变重；
- 这个项目要求「加载已解压」就能用，产物必须开箱可读；
- 用户脚本也只能是单文件。

所以 `scripts/build.js` 做纯文本拼接：`src/` 里每个模块是 `(function (BCP) {...})(__BCP__)`，
共享外层声明的 `__BCP__` 命名空间。零依赖、无压缩、产物可直接阅读。

### 6.3 扩展版与油猴版如何共存

两版的代码完全相同，只是宿主不同。用户可能同时装着，所以入口处加了跨世界标记：

```js
if (document.documentElement.getAttribute('data-bcp') === '1') return;
document.documentElement.setAttribute('data-bcp', '1');
```

扩展的隔离世界与页面共享同一棵 DOM，所以这个标记两边都看得见：先跑的占坑，后跑的直接退出。

## 7. SPA 处理

B 站切集不刷新页面，所以主循环每 800ms 检查一次 `location.href`：

- 变了 → 清空模型、清空状态缓存，立即重新采集；
- 没变但模型还没建起来 → 前 12 个 tick 每次都重试，之后每 8 个 tick 试一次（选集列表可能是异步渲染的）。

## 8. 测试策略

| 层次 | 文件 | 覆盖 |
| --- | --- | --- |
| 纯函数 | `tests/duration.test.js` | 时长/百分比的边界值 |
| 采集 | `tests/collect.test.js` | 状态解析（含 `undefined` 兜底）、合集/多P、缺失时长降级、DOM 兜底 |
| 计算 | `tests/progress.test.js` | 首集、跳集、无 video、时长换算、越界、播完 |
| 文案 | `tests/presenter.test.js` | 小数位、倍速标注、1x 隐藏「预计还需」、越界夹取 |
| 端到端 | `tests/integration.test.js` | 在 jsdom 里跑**构建产物**，断言界面上真正显示的字符串 |

测试页面由 `tests/support/page.js` 现场生成，不提交真实页面 HTML
（体积大，且是人家的页面内容）。结构对应关系见上文第 5 节。

## 9. 扩展与油猴版差异

| | 扩展版 | 油猴版 |
| --- | --- | --- |
| 运行环境 | content script（隔离世界） | Tampermonkey（页面世界，`@grant none`） |
| 分发 | `manifest.json` + `content.js` | 单文件 `dist/*.user.js` |
| 更新 | 手动替换目录 / 商店 | Tampermonkey 自动更新（若发布到 GitHub） |
| 权限 | 无（清单里不声明任何权限） | 无（不申请 GM API） |
