<!--
  卡片本体 —— 只负责「把 view-model 里的字符串摆到对应位置」+ 三个按钮的点击。

  这个组件刻意很薄：
    · 不做任何计算（计算在 core/，文案在 ui/view-model.ts）；
    · 不碰宿主容器的位置（定位 / 拖动在 usePlacement / useDrag）；
    · 不写任何样式（样式在 card.css，由 mount.ts 塞进 shadow）。

  两条容易踩坏的地方，注释写在这里：
    1. id 一个都不能删 —— 端到端测试按 id 找节点，删了就测不出「点卡片穿透」这类问题；
    2. 明细区 7 行不要改成 v-for —— 行序与「哪两行属于折算口径」是结构契约，
       写死的节点比数据驱动更贴近测试意图，也不会为了少写点 HTML 引入一层间接。
-->
<script setup lang="ts">
import type { CardViewModel } from '../types';

defineProps<{
  vm: CardViewModel;
  open: boolean;
  dark: boolean;
}>();

const emit = defineEmits<{
  toggle: [];
  close: [];
  order: [];
}>();
</script>

<template>
  <div class="card" id="card" :class="{ folded: !open, dark }">
    <div class="hd" id="hd">
      <span class="dot"></span>
      <span class="ttl" id="ttl" :title="vm.title">{{ vm.title }}</span>
      <span class="hdpct" id="hd-pct" v-show="!open">{{ vm.percentText }}</span>
      <button class="mini" id="fold"
              :title="open ? '收起内容（只留标题栏）' : '展开内容'"
              :aria-label="open ? '收起内容' : '展开内容'"
              :aria-expanded="open"
              @click.stop="emit('toggle')">{{ open ? '\u2212' : '+' }}</button>
      <button class="mini close" id="close"
              title="关闭（刷新页面后才会再出现）" aria-label="关闭"
              @click.stop="emit('close')">×</button>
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
                @click.stop="emit('order')"><svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 13.4V3.2M2.9 4.9l1.7-1.7 1.7 1.7"/><path d="M11.4 2.6v10.2M9.7 11.1l1.7 1.7 1.7-1.7"/></svg><span id="order-text">{{ vm.orderText }}</span></button>
      </div>
    </div>
  </div>
</template>
