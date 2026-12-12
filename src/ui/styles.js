/**
 * 样式与结构模板（全部是写死的字符串，绝不拼接页面数据，避免被注入）。
 *
 * 卡片放在 Shadow DOM 里，所以这些类名不会和 B 站自己的样式打架。
 * 页面结构只由脚本自己插入一个宿主节点，不改 B 站已有的任何 DOM ——
 * 「点选集点不动」这类问题，多半就出在多改了一处别人的节点上，所以宁可不改。
 *
 * pointer-events 的两层约定（很重要，别随手改）：
 *   宿主容器 pointer-events:none —— 它是一块透明的固定定位区域，绝不拦截点击；
 *   卡片本体 pointer-events:auto —— 点卡片就是点卡片，绝不能穿透到下面的
 *   推荐列表 / 选集列表里去（穿透会让用户「点个进度条就跳走了」）。
 *
 * 收起形态的约定（1.7.0 起）：
 *   收起 = 只折叠**内容区**（.bd），**宽度与展开时完全一样**，标题栏（.hd）留着，
 *   所以收起后依然能拖、依然能在标题栏右侧看到百分比，也依然点得到 + / ×。
 *   不要再做成「一张小胶囊」——那既看不清进度，也丢掉了拖动的把手。
 */
(function (BCP) {
  'use strict';

  var CARD_CSS = `
.card{--blue:#00aeec;width:252px;box-sizing:border-box;background:#fff;border:1px solid #e5e7eb;
  border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.12),0 2px 6px rgba(0,0,0,.06);color:#18191c;
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  font-size:12px;line-height:1.5;user-select:none;-webkit-font-smoothing:antialiased;overflow:hidden;opacity:.97;
  pointer-events:auto}
.card:hover{opacity:1}
.hd{display:flex;align-items:center;gap:4px;padding:9px 8px 9px 10px;cursor:grab;pointer-events:auto}
.hd:active{cursor:grabbing}
.dot{width:6px;height:6px;border-radius:50%;background:var(--blue);flex:none;box-shadow:0 0 0 3px rgba(0,174,236,.15)}
.ttl{flex:1;min-width:0;padding-left:2px;font-weight:600;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hdpct{flex:none;font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--blue);
  padding:0 4px;white-space:nowrap}
.mini{width:20px;height:20px;border:0;background:transparent;color:#9499a0;font-size:15px;line-height:1;
  border-radius:6px;cursor:pointer;padding:0;font-family:inherit;flex:none;display:flex;align-items:center;justify-content:center}
.mini:hover{background:#eef0f2;color:#18191c}
.mini.close{font-size:16px;line-height:1}
.mini.close:hover{background:#ffece8;color:#f0604b}
.bd{padding:1px 12px 11px}
.card.folded .bd{display:none}
.pct{display:flex;align-items:baseline;gap:1px;font-weight:700;letter-spacing:-.6px}
.pct span{font-size:30px;line-height:1.05}
.pct em{font-size:13px;font-style:normal;color:#9499a0;font-weight:600}
.sub{margin-top:1px;font-size:11px;color:#9499a0}
.bar{height:6px;border-radius:3px;background:#eef0f2;overflow:hidden;margin:9px 0}
.fill{height:100%;width:0;border-radius:3px;background:linear-gradient(90deg,#00aeec,#0088ff);transition:width .35s ease}
.row{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:#61666d;padding:1.5px 0}
.row b{color:#18191c;font-weight:600;font-variant-numeric:tabular-nums}
/* predict = 「折算口径」那一组：非 1x 时的当前倍速 + 两行「按 x 预计」。
   它们是一套数（剩余内容 ÷ 倍速），统一标蓝，跟上面内容口径的黑色数字区分开。
   1x 时倍速行不带这个类，回到常规黑色 —— 那时它没有折算可言。 */
.row.predict b{color:var(--blue)}
.ft{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;font-size:10.5px;color:#c9ced6}
/* 正序 / 倒序：左侧配一个双向箭头，别让用户以为它只是个状态标签。
   图标用 currentColor 描边，hover / on 状态下自动跟着变蓝，不用单独写配色。 */
.order{flex:none;display:inline-flex;align-items:center;gap:4px;
  border:1px solid #e5e7eb;background:transparent;color:#9499a0;font-family:inherit;
  font-size:10.5px;line-height:1;padding:3px 7px;border-radius:6px;cursor:pointer;pointer-events:auto}
.order .ico{width:13px;height:13px;flex:none;display:block}
.order:hover{border-color:#00aeec;color:#00aeec}
.order.on{border-color:#00aeec;color:#00aeec;background:rgba(0,174,236,.08)}
.card.dark{background:#1e2023;border-color:#2f3339;color:#e6e8eb;box-shadow:0 8px 28px rgba(0,0,0,.55),0 2px 6px rgba(0,0,0,.4)}
.card.dark .ttl,.card.dark .row b{color:#e6e8eb}
.card.dark .pct span{color:#f4f5f7}
.card.dark .pct em,.card.dark .sub,.card.dark .ft{color:#8b9098}
.card.dark .bar{background:#31353b}
.card.dark .row{color:#9aa0a8}
.card.dark .row.predict b{color:#5ec8f5}
.card.dark .hdpct{color:#5ec8f5}
.card.dark .mini{color:#8b9098}
.card.dark .mini:hover{background:#2b2f34;color:#e6e8eb}
.card.dark .mini.close:hover{background:#3a2427;color:#ff8a75}
.card.dark .order{border-color:#343941;color:#8b9098}
.card.dark .order.on{border-color:#00aeec;color:#5ec8f5;background:rgba(0,174,236,.14)}
`;

  var CARD_HTML = `
<div class="card" id="card">
  <div class="hd" id="hd">
    <span class="dot"></span>
    <span class="ttl" id="ttl">合集总进度</span>
    <span class="hdpct" id="hd-pct">0.0%</span>
    <button class="mini" id="fold" title="收起内容（只留标题栏）" aria-label="收起内容" aria-expanded="true">&#8722;</button>
    <button class="mini close" id="close" title="关闭（刷新页面后才会再出现）" aria-label="关闭">&#215;</button>
  </div>
  <div class="bd" id="bd">
    <div class="pct"><span id="pct">0.0</span><em>%</em></div>
    <div class="sub" id="sub">已看 00:00 / 共 00:00</div>
    <div class="bar"><div class="fill" id="fill"></div></div>
    <div class="row"><span>当前集数</span><b id="ep">-</b></div>
    <div class="row"><span>本集进度</span><b id="cur">-</b></div>
    <div class="row"><span>本集剩余时长</span><b id="rem-ep">-</b></div>
    <div class="row"><span>合集剩余时长</span><b id="rem">-</b></div>
    <div class="row" id="rate-row"><span>当前倍速</span><b id="rate">-</b></div>
    <div class="row predict" id="ep-predict-row"><span id="ep-predict-label">本集剩余按 1.5x 预计</span><b id="ep-predict">-</b></div>
    <div class="row predict" id="col-predict-row"><span id="col-predict-label">合集剩余按 1.5x 预计</span><b id="col-predict">-</b></div>
    <div class="ft">
      <span>按住标题可拖动</span>
      <button class="order" id="order" title="合集列表是倒序排列时，点这里切换"><svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 13.4V3.2M2.9 4.9l1.7-1.7 1.7 1.7"/><path d="M11.4 2.6v10.2M9.7 11.1l1.7 1.7 1.7-1.7"/></svg><span id="order-text">正序</span></button>
    </div>
  </div>
</div>
`;

  BCP.styles = {
    CARD_CSS: CARD_CSS,
    CARD_HTML: CARD_HTML
  };
})(__BCP__);
