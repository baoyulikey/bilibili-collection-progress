# B站合集总进度

看 B 站合集 / 多 P 视频时，进度条只告诉你「这一集看到哪」，不会告诉你「整个合集看到哪」。
这个项目补上这一块：**把整个合集的累计时长换成一个总进度**，一眼就知道还剩多少、按当前倍速还要花多久。

提供两个版本，功能完全一致，任选其一：

- **油猴版**：单文件用户脚本，装了 Tampermonkey 就能用（QQ 浏览器、Firefox 等首选）
- **扩展版**：Chrome / Edge 的 MV3 扩展，不依赖油猴

![浅色模式](docs/screenshots/preview-light.png)

## 功能

- **右下角悬浮卡片**：大字百分比 + 进度条 + 当前集数 / 本集进度 / 剩余时长；**非 1x 倍速时**多一行「按 1.5x 预计还需 xx」（1x 下它与剩余时长是同一个数，自动隐藏）；总时长与已观看只在进度条上方显示一次，不再重复列行；按住标题可拖动，位置会记住
- **可关闭**：右上角 × 关掉整张卡片，关闭状态会记住（刷新也不冒出来）；关闭后右下角留一枚只显示百分比的小胶囊，点它随时叫回来
- **自动避让选集面板**：卡片与右侧选集面板相交时自己挪开，绝不压在选集条目上
- **两种结构都支持**：UP 主合集（含多段 sections）、多 P 视频（P1、P2…）
- **夜间模式跟随**：站点深色主题下自动切深色卡片
- **零网络请求、零账号操作**：只读当前页面已渲染的数据和 `<video>` 的播放进度
- **不改 B 站原有 DOM**：只在页面里插入一个独立浮层，选集列表 / 播放器 / 按钮都不碰

## 进度是怎么算的

```
进度 = (当前集之前所有集的完整时长 + 当前集已播放时长) / 合集总时长
```

这是「**我站在整个合集的哪个位置**」，不是「我实际完整看过多少」。
所以直接点第 100 集，进度会一次跳到前面那些集的累计时长 —— 这正是这个项目想解决的问题。

更细的口径说明、数据流、页面结构依赖见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 安装

### 油猴版（推荐给 QQ 浏览器 / Firefox）

前置：浏览器已装 [Tampermonkey](https://www.tampermonkey.net/) 并启用。

三选一：

1. 把 [`dist/bilibili-collection-progress.user.js`](dist/bilibili-collection-progress.user.js) 拖进浏览器窗口，Tampermonkey 会弹安装页
2. Tampermonkey → 管理面板 → 实用工具 → 「从文件导入」
3. Tampermonkey → 添加新脚本 → 清空 → 粘贴全文 → `Ctrl + S`

装完刷新任意 B 站视频页。

### 扩展版（Chrome / Edge）

1. 打开 `chrome://extensions/`（Edge 为 `edge://extensions/`）
2. 右上角开启 **开发者模式**
3. 点 **加载已解压的扩展程序**，选择本仓库根目录（含 `manifest.json`）
4. 刷新已打开的 B 站视频页

> `content.js` 是构建产物，仓库里已包含，所以克隆下来就能直接加载，不需要先跑构建。

### QQ 浏览器注意事项

QQ 浏览器 22.x 把「加载已解压」入口封了（`qqbrowser://extensions` 指向的是网页版应用中心，
那个「开发者模式」是摆设），装扩展只能靠启动参数：

```bat
"D:\QQ浏览器\QQBrowser\QQBrowser.exe" --load-extension="<仓库绝对路径>"
```

参数不会持久化，每次启动都得带，而且要先从托盘完全退出，否则会复用旧进程导致参数失效。
**所以 QQ 浏览器直接装油猴版更省事** —— 它封的是扩展安装，管不到用户脚本。

## 兼容性

| 浏览器 | 油猴版 | 扩展版 |
| --- | --- | --- |
| Chrome / Edge / Vivaldi / Brave | ✅ | ✅ |
| QQ 浏览器 22.x | ✅ 推荐 | ⚠️ 需启动参数，见上 |
| QQ 浏览器 / 360 等老内核（Chromium 88+） | ✅ | ✅ |
| Firefox | ✅ | ❌（清单格式不同） |
| Safari | ✅（Userscripts 等） | ❌ |

脚本最低要求 Chromium 88（不用可选链，产物不压缩），**不联网、不声明任何权限**。

## 支持范围

| 场景 | 状态 |
| --- | --- |
| UP 主视频合集（多段 sections 也行） | ✅ |
| 多 P 视频 | ✅ |
| 普通单集视频 | 不显示（只有一集，没有总进度可言） |
| 番剧 / 课程 / 直播回放 | ❌ 页面结构不同，欢迎 PR |

## 开发

需要 Node 18+。

```bash
npm install        # 只装 jsdom，用于测试
npm run build      # src/ -> content.js + dist/*.user.js
npm test           # 46 个用例，含 jsdom 端到端
```

### 源码结构

```
.
├── manifest.json                     扩展清单（MV3，无权限声明）
├── content.js                        构建产物：扩展用（勿直接编辑）
├── src/
│   ├── app.js                        编排：状态、主循环、模块装配
│   ├── core/
│   │   ├── util.js                   工具函数
│   │   ├── duration.js               时长 / 百分比格式化
│   │   ├── site.js                   站点适配层（唯一认识 B 站的地方）
│   │   ├── collect.js                采集编排（优先级 + 缓存）
│   │   ├── progress.js               进度计算
│   │   └── placement.js              浮层避让（纯几何）
│   └── ui/
│       ├── styles.js                 卡片的 CSS / HTML
│       ├── presenter.js              stats -> 界面文案（view-model）
│       └── card.js                   悬浮卡片（Shadow DOM + 拖动 + 避让）
├── scripts/
│   ├── build.js                      零依赖构建（顺序拼接 + 外壳）
│   └── modules.js                    模块清单（构建与测试共用）
├── tests/                            单元 + 端到端测试
├── dist/
│   ├── content.js                    构建产物副本
│   └── bilibili-collection-progress.user.js
├── docs/
│   ├── ARCHITECTURE.md               数据流、口径、设计决定
│   └── screenshots/
└── icons/
```

**改代码的流程**：改 `src/` → `npm run build` → 刷新页面。不要直接改 `content.js`，它每次构建都会被覆盖。

**为什么不用打包器**：扩展的 content script 不支持 ESM，而产物又必须「加载已解压」就能读、
用户脚本还必须单文件。所以用零依赖的顺序拼接，产物不压缩、不混淆，谁都能直接读。
详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

### 自定义

| 想改 | 改哪里 |
| --- | --- |
| 默认位置 | `src/ui/card.js` 里 `host.style.right / bottom` |
| 不要自动避让选集面板 | `src/app.js` 里去掉 `obstacleRect: collect.panelRect`（去掉后窄窗口会挡住点选集） |
| 配色 | `src/ui/styles.js` 里的 `--blue` 与 `.card.dark` 规则 |
| 关掉「关闭后的小胶囊」 | `src/ui/styles.js` 里 `.pill` 与 `src/ui/card.js` 的 `applyHidden` |
| 百分比小数位 | `src/core/duration.js` 的 `formatPercent` |

## 常见问题

**进度为什么不是「我看过多少」？**
这是设计选择：它回答「我站在合集的哪个位置」。想统计真实观看量需要记录每集观看历史，
那属于另一个功能（欢迎提 issue 讨论）。

**卡片为什么不待在右下角？**
因为右下角正好是选集面板，卡片压上去会让选集条目点不动。窗口宽度不够时它会自动挪到面板左侧，
拖动后位置会被记住；只有再次压到面板上才会被推开。

**卡片不见了？**
先看右下角有没有一枚写着百分比的小胶囊 —— 你可能点了右上角的 ×，点那枚胶囊就能叫回来。
如果没有胶囊，刷新页面；还是不行就按 F12 看 Console 有没有报错，并确认页面是 `bilibili.com/video/*` 或 `/list/*`。

**页面上出现两张卡片？**
只可能是一版被改动过、去掉了入口的 `data-bcp` 共存检查。正常两版同时装也只会渲染一份。

**会不会影响账号？**
不会。不调接口、不带 cookie 发请求、不点赞投币、不模拟点击，只读当前页面已经渲染好的 DOM 和
`<video>.currentTime`。行为特征和你自己正常看视频没有区别；代码量不大，可以逐行核对。

## 贡献

欢迎 issue / PR。改行为请顺手补测试；改选择器请说明依据的页面结构（附 DOM 片段更好）。

## 许可证

[MIT](LICENSE)

## 声明

本项目与哔哩哔哩官方无关，不修改任何站点数据。页面结构变化可能导致失效，届时请提 issue。
