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
.hd{display:flex;align-items:center;gap:6px;padding:10px 10px 8px;cursor:grab;pointer-events:auto}
.hd:active{cursor:grabbing}
.dot{width:6px;height:6px;border-radius:50%;background:var(--blue);flex:none;box-shadow:0 0 0 3px rgba(0,174,236,.15)}
.ttl{flex:1;font-weight:600;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mini{width:20px;height:20px;border:0;background:transparent;color:#9499a0;font-size:15px;line-height:17px;
  border-radius:6px;cursor:pointer;padding:0;font-family:inherit;flex:none}
.mini:hover{background:#eef0f2;color:#18191c}
.bd{padding:0 12px 11px}
.pct{display:flex;align-items:baseline;gap:1px;font-weight:700;letter-spacing:-.6px}
.pct span{font-size:30px;line-height:1.05}
.pct em{font-size:13px;font-style:normal;color:#9499a0;font-weight:600}
.sub{margin-top:1px;font-size:11px;color:#9499a0}
.bar{height:6px;border-radius:3px;background:#eef0f2;overflow:hidden;margin:9px 0}
.fill{height:100%;width:0;border-radius:3px;background:linear-gradient(90deg,#00aeec,#0088ff);transition:width .35s ease}
.row{display:flex;justify-content:space-between;gap:10px;font-size:11.5px;color:#61666d;padding:1.5px 0}
.row b{color:#18191c;font-weight:600;font-variant-numeric:tabular-nums}
.ft{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;font-size:10.5px;color:#c9ced6}
.order{flex:none;border:1px solid #e5e7eb;background:transparent;color:#9499a0;font-family:inherit;
  font-size:10.5px;line-height:1;padding:3px 7px;border-radius:6px;cursor:pointer;pointer-events:auto}
.order:hover{border-color:#00aeec;color:#00aeec}
.order.on{border-color:#00aeec;color:#00aeec;background:rgba(0,174,236,.08)}
/**
 * 收起后留下的入口：只有一枚极小的胶囊，贴在右下角。
 * 卡片默认就是收起的 —— 一进页面就把两百多像素的卡片压在视频上，
 * 那是「挡住内容」，不是「提供信息」。
 */
.pill{display:none;align-items:center;gap:5px;height:26px;padding:0 10px 0 8px;
  border-radius:13px;background:#fff;border:1px solid #e5e7eb;
  box-shadow:0 4px 14px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.06);color:#18191c;
  font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  font-size:11.5px;font-weight:600;font-variant-numeric:tabular-nums;cursor:pointer;
  opacity:.72;transition:opacity .18s ease;pointer-events:auto}
.pill:hover{opacity:1}
.pill .pdot{width:6px;height:6px;border-radius:50%;background:#00aeec;flex:none}
.card.dark{background:#1e2023;border-color:#2f3339;color:#e6e8eb;box-shadow:0 8px 28px rgba(0,0,0,.55),0 2px 6px rgba(0,0,0,.4)}
.card.dark .ttl,.card.dark .row b{color:#e6e8eb}
.card.dark .pct span{color:#f4f5f7}
.card.dark .pct em,.card.dark .sub,.card.dark .ft{color:#8b9098}
.card.dark .bar{background:#31353b}
.card.dark .row{color:#9aa0a8}
.card.dark .mini{color:#8b9098}
.card.dark .mini:hover{background:#2b2f34;color:#e6e8eb}
.card.dark .order{border-color:#343941;color:#8b9098}
.card.dark .order.on{border-color:#00aeec;color:#5ec8f5;background:rgba(0,174,236,.14)}
.pill.dark{background:#1e2023;border-color:#2f3339;color:#e6e8eb}
`;

  var CARD_HTML = `
<div class="card" id="card">
  <div class="hd" id="hd">
    <span class="dot"></span>
    <span class="ttl" id="ttl">合集总进度</span>
    <button class="mini" id="mini" title="收起（右下角胶囊可再展开）" aria-label="收起">&#8212;</button>
  </div>
  <div class="bd">
    <div class="pct"><span id="pct">0.0</span><em>%</em></div>
    <div class="sub" id="sub">已看 00:00 / 共 00:00</div>
    <div class="bar"><div class="fill" id="fill"></div></div>
    <div class="row"><span>当前集数</span><b id="ep">-</b></div>
    <div class="row"><span>本集进度</span><b id="cur">-</b></div>
    <div class="row"><span>剩余时长</span><b id="rem">-</b></div>
    <div class="row" id="need-row"><span id="need-label">预计还需</span><b id="need">-</b></div>
    <div class="ft">
      <span>按住标题可拖动</span>
      <button class="order" id="order" title="合集列表是倒序排列时，点这里切换">正序</button>
    </div>
  </div>
</div>
<button class="pill" id="pill" title="展开合集总进度"><span class="pdot"></span><span id="pill-pct">0.0%</span></button>
`;

  BCP.styles = {
    CARD_CSS: CARD_CSS,
    CARD_HTML: CARD_HTML
  };
})(__BCP__);
