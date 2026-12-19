/**
 * 站点适配层 —— 全项目唯一「认识 B 站」的地方。
 *
 * 为什么单独一层：
 *   1. B 站改版（换类名、换状态字段）时只改这个文件，UI 层与计算层一行都不用动；
 *   2. 这里所有读取都做了兜底，结构对不上就返回 null —— 表现是「卡片不显示」，
 *      绝不抛错、绝不修改页面上的任何节点；
 *   3. 输出的是与站点无关的通用结构，上层不需要知道 B 站长什么样。
 *
 * 对外只输出三种通用数据：
 *   model = { episodes, currentIndex, key, source }
 *   rect  = { left, top, right, bottom }
 *   media = { currentTime, duration, rate }
 *
 * 环境（document / window / location）由外部注入，默认取全局。
 * 这样测试可以塞一个假 document 进来，不必去 stub 全局变量。
 */

import { clamp, toNumber } from './util';
import { parseDuration } from './duration';
import type { Playback, ProgressModel, Rect } from '../types';

/* ================================================================== *
 * 页面结构知识（唯一需要跟着 B 站改的地方）
 * ================================================================== */

/** 页面内联状态：<script>window.__INITIAL_STATE__ = {...}</script> */
const STATE_KEY = '__INITIAL_STATE__';

/** 状态里的字段路径 */
const FIELD = {
  root: 'videoData',
  season: 'ugc_season',
  sections: 'sections',
  episodes: 'episodes',
  arc: 'arc',
  pages: 'pages'
} as const;

/** 选集标题里的「（3/25）」计数节点 */
const AMOUNT_SELECTOR = '.amt';

/**
 * 选集列表的已知结构，按优先级尝试。
 * items = 每一集，header = 含「当前/总数」的头部。
 */
const DOM_GROUPS: ReadonlyArray<{ items: string; header: string }> = [
  { items: '.video-pod__list .video-pod__item', header: '.video-pod__header' },
  { items: '.video-pod__list > li', header: '.video-pod__header' },
  { items: '.video-section-list .video-section-list-item', header: '.video-section-list' },
  { items: '.list-box .video-item', header: '.list-box' },
  { items: '.cur-list .video-item', header: '.cur-list' }
];

/** 选集面板容器（给卡片避让用），顺序 = 优先级 */
const PANEL_SELECTORS = ['.video-pod', '.video-section-list', '.list-box', '.cur-list'] as const;

/** 主播放器容器：页面里可能还有预览、弹窗、广告等其它 <video> */
const PLAYER_SELECTOR = '#bilibili-player';

/** 夜间模式的类名（站点可能加在 body 或 html 上） */
const DARK_CLASSES = ['dark'] as const;

/** 判定阈值 */
const LIMITS = {
  minEpisodes: 2,         // 少于两集不算合集
  maxEpisodes: 500,       // 解析异常时防止拿到上万条
  durationCoverage: 0.5,  // 时长缺失超过一半就认为数据不可靠
  maxTitleLength: 80,
  minPanelWidth: 80,      // 小于这个尺寸的容器不算「展开着的面板」
  minPanelHeight: 40,
  minPlayerWidth: 240,    // 小于这个尺寸的不算主播放器（预览窗、广告位）
  minPlayerHeight: 120,
  darkLuminance: 0.45     // 背景亮度低于这个值当夜间模式
};

/* ================================================================== *
 * 类型
 * ================================================================== */

type Rec = Record<string, unknown>;

/** 只在这里用到的「未解析 JSON 对象」 */
export type RawState = Rec | null;

export interface SiteEnv {
  doc: Document;
  win: Window;
  loc: Location;
}

export interface Site {
  /** 解析一段包含 __INITIAL_STATE__ 的脚本文本 */
  parseStateText(text: string | null | undefined): RawState;
  /** 扫一遍页面脚本，取第一个带视频数据的状态对象 */
  readState(): RawState;
  /** 页面状态 -> 通用模型 */
  fromState(state: unknown): ProgressModel | null;
  /** 选集列表 DOM -> 通用模型（状态拿不到时兜底） */
  fromDom(): ProgressModel | null;
  /** 选集面板矩形（卡片避让用） */
  panelRect(): Rect | null;
  /** 主播放器矩形（卡片避让用） */
  playerRect(): Rect | null;
  /** 当前播放位置快照 */
  readPlayback(): Playback | null;
  /** 是否夜间模式 */
  detectDark(): boolean;
}

/* ================================================================== *
 * 未知值收窄的小工具（禁止 as any 的替代品）
 * ================================================================== */

function rec(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Rec) : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/* ================================================================== *
 * A. 数据源一：页面内联状态
 * ================================================================== */

/**
 * 从 text 的 from 位置开始，找到第一个完整的 JSON 对象字面量。
 * 用花括号配对扫描（跳过字符串里的括号和转义），这样即使后面还跟着别的代码也能截准。
 */
function extractFirstObject(text: string, from: number): string | null {
  const start = text.indexOf('{', from);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let quote = '';

  for (let i = start; i < text.length; i++) {
    const ch = text.charAt(i);

    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === quote) inString = false;
      continue;
    }

    if (ch === '"' || ch === "'") { inString = true; quote = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * 解析一段包含 __INITIAL_STATE__ 的脚本文本。
 * B 站偶尔会写入裸 undefined（不是合法 JSON），这里先原样解析，失败再把 `:undefined` 修成 null。
 */
function parseStateText(source: string | null | undefined): RawState {
  if (!source) return null;

  const at = source.indexOf(STATE_KEY);
  if (at < 0) return null;

  const eq = source.indexOf('=', at);
  if (eq < 0) return null;

  const raw = extractFirstObject(source, eq);
  if (!raw) return null;

  try {
    return rec(JSON.parse(raw));
  } catch {
    /* 继续兜底 */
  }

  try {
    return rec(JSON.parse(raw.replace(/([:,\[])\s*undefined/g, '$1null')));
  } catch {
    return null;
  }
}

/** 合集 / 多 P 的 episodes 摊平成统一数组 */
function readSeason(
  video: Rec,
  fallbackKey: string,
  currentCid = 0,
  currentBvid = ''
): { episodes: ProgressModel['episodes']; key: string; title: string } | null {
  const season = rec(video[FIELD.season]);
  const sections = list(season?.[FIELD.sections]);
  if (!season || !sections.length) return null;

  // 合集可以再分成若干分区（B 站叫「分区」，比如「爆笑回顾」下分游戏王 / 恐龙战队…）。
  // 每个分区各自是一份进度，不能把整个 160 集的合集加在一起算 —— 用户只看当前这一栏。
  const parsedSections = sections.map((rawSection, index) => {
    const section = rec(rawSection) ?? {};
    const items = list(section[FIELD.episodes]);
    const rawItems: Rec[] = [];
    const episodes: ProgressModel['episodes'] = [];

    for (const rawItem of items) {
      const item = rec(rawItem) ?? {};
      const arc = rec(item[FIELD.arc]) ?? {};
      const page = rec(item.page);
      rawItems.push(item);

      episodes.push({
        cid: toNumber(item.cid),
        duration: toNumber(arc.duration) || toNumber(item.duration) || toNumber(page?.duration),
        title: text(item.title || arc.title).slice(0, LIMITS.maxTitleLength)
      });
    }

    const rawId = section.id;
    return {
      id: rawId === undefined || rawId === null ? String(index + 1) : String(rawId),
      title: text(section.title).trim(),
      episodes,
      rawItems
    };
  }).filter((section) => section.episodes.length > 0);

  const first = parsedSections[0];
  if (!first) return null;

  // 只有一个分区时不用挑（老结构，整份就是这一栏）；多个分区就找当前视频所在的那个
  const multiSection = parsedSections.length > 1;
  let target = first;
  if (multiSection) {
    const found = parsedSections.find((section) =>
      section.rawItems.some((item) => {
        const itemCid = toNumber(item.cid) || toNumber(rec(item.page)?.cid);
        if (currentCid > 0 && itemCid === currentCid) return true;
        const itemBvid = text(item.bvid);
        return !!currentBvid && !!itemBvid && itemBvid === currentBvid;
      })
    );
    // 多分区却认不出当前视频在哪一区：宁可交给 DOM 兜底，也不要把所有分区混在一起算
    if (!found) return null;
    target = found;
  }

  if (target.episodes.length < LIMITS.minEpisodes) return null;

  const seasonId = String(season.id || video.bvid || fallbackKey);
  const seasonTitle = text(season.title).trim();
  return {
    episodes: target.episodes,
    // 顺序选择也按分区记：同一合集下不同分区可以各自正序 / 倒序
    key: multiSection ? `season:${seasonId}:${target.id}` : `season:${seasonId}`,
    // 多分区显示当前分区名（如「恐龙战队」）；单分区仍用合集标题，没有才退到分区名
    title: multiSection ? (target.title || seasonTitle) : (seasonTitle || target.title)
  };
}

/** 多 P 视频：pages 里每一项就是一集 */
function readPages(
  video: Record<string, unknown>,
  fallbackKey: string
): { episodes: ProgressModel['episodes']; key: string; title: string } | null {
  const pages = list(video[FIELD.pages]);
  if (pages.length < LIMITS.minEpisodes) return null;

  const episodes = pages.map((rawPage, index) => {
    const page = rec(rawPage) ?? {};
    return {
      cid: toNumber(page.cid),
      duration: toNumber(page.duration),
      title: text(page.part || `P${index + 1}`).slice(0, LIMITS.maxTitleLength)
    };
  });

  // 多 P 视频本身就是用户说的「那一栏」，标题用视频标题；没有就退到第 1P 的分 P 名
  const firstPart = rec(pages[0])?.['part'];
  return {
    episodes,
    key: `pages:${String(video.bvid || fallbackKey)}`,
    title: (text(video.title) || text(firstPart)).trim()
  };
}

/* ================================================================== *
 * B. 数据源二：选集列表 DOM（状态拿不到时兜底）
 * ================================================================== */

/** 从选集条目里抠时长：先找时长标签，找不到就在整块文本里正则捞一个 */
function readEpisodeDuration(el: Element): number {
  const durationEl = el.querySelector('[class*="duration"],[class*="time"],[class*="length"]');
  if (durationEl) {
    const parsed = parseDuration(durationEl.textContent);
    if (parsed) return parsed;
  }

  const matched = (el.textContent || '').match(/(\d{1,3}(?::\d{1,2}){1,2})/);
  return matched ? parseDuration(matched[1] ?? '') : 0;
}

/** 当前集序号：先找 active 类名（列表项或内部卡片），读不到才看标题里的「（3/25）」计数 */
function readCurrentIndex(doc: Document, els: Element[], headerSelector: string): number {
  for (let i = 0; i < els.length; i++) {
    const el = els[i];
    if (!el) continue;
    // 用 getAttribute 而不是 el.className：SVG 元素的 className 是个对象，不是字符串
    const className = el.getAttribute('class') || '';
    const innerActive = el.querySelector('.active, [class*="--active"], [class*="item-active"]');
    if (/active|selected|current|playing/.test(className) || innerActive || el.getAttribute('aria-current')) {
      return i;
    }
  }

  // 合集头部的计数可能是「已更/总数」（如（160/160）），不一定是当前第几集，
  // 所以只当兜底；老结构没有 active 标记时还是靠它。
  const header = doc.querySelector(headerSelector);
  const amountEl = header?.querySelector(AMOUNT_SELECTOR);
  const target = amountEl || header;
  const matched = (target?.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
  if (matched) return toNumber(matched[1]) - 1;

  return 0;
}

/* ================================================================== *
 * 工厂
 * ================================================================== */

export function createSite(overrides: Partial<SiteEnv> = {}): Site {
  // 惰性取环境：内容脚本可能在极早期执行，模块顶层不宜把 document 抓住不放
  const doc = (): Document => overrides.doc || document;
  const win = (): Window => overrides.win || window;
  const loc = (): Location => overrides.loc || location;

  /** 当前地址栏里的 BV 号（不是视频页就没有） */
  function currentBvid(): string {
    try {
      const matched = loc().pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      return matched ? matched[1] ?? '' : '';
    } catch {
      return '';
    }
  }

  /**
   * 状态对象是不是当前地址栏这条视频的。
   *
   * B 站是 SPA：点合集 / 选集里的别的视频只改地址栏和页面内容，`window.__INITIAL_STATE__`
   * 仍是第一次打开页面时那份。不校验就会一直拿着上一个视频的标题和分 P 画卡片。
   */
  function matchesPath(root: Rec): boolean {
    const expected = currentBvid();
    if (!expected) return true;

    const video = rec(root[FIELD.root]);
    const bvid = text(root.bvid) || text(video?.bvid);
    return !bvid || bvid === expected;
  }

  /**
   * 找页面的状态对象。两条路：
   *   1. window.__INITIAL_STATE__ —— 页面自己挂的全局对象（油猴 @grant none 在页面世界，读得到；
   *      扩展的隔离世界读不到，拿到 undefined 就往下走）；
   *   2. 扫 <script> 文本 —— 仅当内联脚本还在时有效。
   *
   * 为什么要先看全局：B 站在部分页面（如 BV1Zn4y1X7AZ，一个 4MB 的大页面）会在启动后
   * 把那段巨大的 `window.__INITIAL_STATE__=...` 脚本从 DOM 里删掉，只留一个很小的引用脚本。
   * 等我们注入时脚本已经没了，只能靠全局对象；再拿不到才走 DOM 兜底。
   *
   * 但全局对象只属于首次加载的那条视频：SPA 切到别的视频后它不会更新，
   * 所以读到后还要核对 bvid，对不上就当作没有，让上层用当前 DOM。
   */
  function readState(): RawState {
    try {
      const live = (win() as unknown as { __INITIAL_STATE__?: unknown }).__INITIAL_STATE__;
      const fromWindow = rec(live);
      if (fromWindow && fromWindow[FIELD.root] && matchesPath(fromWindow)) return fromWindow;
    } catch {
      /* 读不到全局就当没有 */
    }

    try {
      const scripts = doc().getElementsByTagName('script');
      for (const script of Array.from(scripts)) {
        const source = script.textContent;
        if (!source || source.indexOf(STATE_KEY) < 0) continue;

        const state = parseStateText(source);
        if (state && state[FIELD.root] && matchesPath(state)) return state;
      }
    } catch {
      /* 页面结构异常：当作没有状态，交给 DOM 兜底 */
    }
    return null;
  }

  function readQueryParam(name: string): string | null {
    try {
      return new URLSearchParams(loc().search).get(name);
    } catch {
      return null;
    }
  }

  function fromState(state: unknown): ProgressModel | null {
    try {
      const root = rec(state);
      if (!root || !root[FIELD.root]) return null;
      if (!matchesPath(root)) return null;

      const video = rec(root[FIELD.root]);
      if (!video) return null;

      // 优先级：视频自己的分 P 优先，其次才是它所在的外层合集。
      //
      // 真实案例：BV1Zn4y1X7AZ 是 25 P 的 Docker 课，同时又被 UP 主挂进 46 集的
      // 「AI应用&智能体」大合集里。看这门课的人要的是「这门课 25 讲看到哪」，
      // 而不是 46 个不同课程合计 1000 多小时的进度 —— 后者既算不对也毫无意义。
      // 单 P 视频（pages 只有 1 项）readPages 直接返回 null，自然落回合集分支。
      const currentCid = toNumber(root.cid || video.cid);
      const parsed = readPages(video, loc().pathname) ||
        readSeason(video, loc().pathname, currentCid, currentBvid());
      if (!parsed) return null;

      const { episodes } = parsed;
      if (episodes.length > LIMITS.maxEpisodes) return null;   // 结构变了，别硬算

      // 当前集：优先用 cid 精确匹配
      let index = -1;
      if (currentCid) {
        index = episodes.findIndex((ep) => ep.cid > 0 && ep.cid === currentCid);
      }

      // 多 P：地址栏的 ?p= 永远是最新的（SPA 切 P 时全局状态还是旧的），优先用它；
      // 没有 ?p= 再退回 cid 精确匹配 / state.p 兜底。
      if (parsed.key.indexOf('pages:') === 0) {
        const pQuery = toNumber(readQueryParam('p'));
        if (pQuery > 0) {
          index = clamp(pQuery - 1, 0, episodes.length - 1);
        } else if (index < 0) {
          const pNum = toNumber(root.p) || 1;
          index = clamp(pNum - 1, 0, episodes.length - 1);
        }
      }
      if (index < 0 || index >= episodes.length) return null;

      // 时长缺得太多说明这份数据不可靠（常见于预览 / 未登录），交给 DOM 兜底
      const withDuration = episodes.filter((ep) => ep.duration > 0).length;
      if (withDuration < episodes.length * LIMITS.durationCoverage) return null;

      return { episodes, currentIndex: index, title: parsed.title, key: parsed.key, source: 'state' };
    } catch {
      return null;
    }
  }

  /**
   * 多 P 视频挂在 UP 合集里时，合集面板里「当前视频」那一项会展开它自己的分 P 子列表：
   *
   *   .video-pod__item[data-key="BV1Zn4y1X7AZ"]   ← 当前视频（data-key = 当前 bvid）
   *     .page-item.sub                              ← 25 个分 P，当前那个带 active
   *       .title-txt / .stat-item.duration
   *
   * 这才是「这门课看到第几讲」，比外层合集（46 个不同课程）有意义。
   * 读不到当前视频的项、或它没有分 P（只有 1 项）就返回 null，交回外层合集逻辑。
   */
  /** 从选集条目的「头」读这条视频的标题（分 P 子项是 .page-item.sub，不属于头部） */
  function readItemTitle(item: Element): string {
    const head = item.querySelector('.simple-base-item:not(.page-item)') ||
      item.querySelector('.simple-base-item') || item;
    const titleEl = head.querySelector('.name, .title, .title-txt, [class*="name"], [class*="title"]');
    const raw = (titleEl ? titleEl.textContent : head.textContent) || '';
    return raw.replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxTitleLength);
  }

  /** 合集头部的标题：优先 .title 节点，没有就把头部文本里的「（22/46）」计数去掉 */
  function readHeaderTitle(headerSelector: string): string {
    const header = doc().querySelector(headerSelector);
    if (!header) return '';
    const titleEl = header.querySelector('.title, [class*="title"]');
    const raw = (titleEl ? titleEl.textContent : header.textContent) || '';
    return raw.replace(/[（(]\s*\d+\s*\/\s*\d+\s*[)）]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxTitleLength);
  }

  /**
   * 多分区合集：页面上方有一排分区标签（.slide-item），当前分区带 active。
   * 状态拿不到时靠它知道用户现在看的是哪一栏（如「恐龙战队」，而不是整个「爆笑回顾」）。
   */
  function readActiveSection(): { title: string; id: string } | null {
    try {
      const slides = Array.from(doc().querySelectorAll('.video-pod__slide .slide-item, .pod-slide .slide-item'));
      if (slides.length < 2) return null;

      const active = slides.find((el) => /(^|\s)active(\s|$)/.test(el.getAttribute('class') || ''));
      if (!active) return null;

      const title = (active.getAttribute('title') || active.textContent || '')
        .replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxTitleLength);
      const id = active.getAttribute('data-slide-value') || '';
      return { title, id };
    } catch {
      return null;
    }
  }

  function readPagesFromDom(): ProgressModel | null {
    const bvid = (loc().pathname.match(/\/video\/(BV[0-9A-Za-z]+)/) || [])[1];
    if (!bvid) return null;

    const item = doc().querySelector(`.video-pod__item[data-key="${bvid}"]`);
    if (!item) return null;

    const nodes = Array.from(item.querySelectorAll('.page-item.sub'));
    if (nodes.length < LIMITS.minEpisodes) return null;

    const episodes: ProgressModel['episodes'] = nodes.map((el) => {
      const titleEl = el.querySelector('.title-txt');
      const title = (titleEl ? titleEl.textContent : el.textContent || '').replace(/\s+/g, ' ').trim();
      return { cid: 0, duration: readEpisodeDuration(el), title: title.slice(0, LIMITS.maxTitleLength) };
    });
    if (!episodes.some((ep) => ep.duration > 0)) return null;

    let index = nodes.findIndex((el) => /(^|\s)active(\s|$)/.test(el.getAttribute('class') || ''));
    if (index < 0) index = clamp(toNumber(readQueryParam('p')) - 1, 0, episodes.length - 1);

    return {
      episodes,
      currentIndex: index,
      title: readItemTitle(item),
      key: `dom:pages:${bvid}`,
      source: 'dom'
    };
  }

  function fromDom(): ProgressModel | null {
    try {
      // 视频自己的分 P 优先（与 fromState 的优先级一致），没有再看外层合集列表
      const pages = readPagesFromDom();
      if (pages) return pages;

      for (const group of DOM_GROUPS) {
        const els = Array.from(doc().querySelectorAll(group.items))
          .filter((el) => el.children.length > 0);

        if (els.length < LIMITS.minEpisodes) continue;
        if (els.length > LIMITS.maxEpisodes) continue;

        const episodes: ProgressModel['episodes'] = els.map((el) => {
          const titleEl = el.querySelector('[class*="title"],[class*="part"],[class*="name"]');
          const title = (titleEl ? titleEl.textContent : el.textContent || '').replace(/\s+/g, ' ').trim();
          return { cid: 0, duration: readEpisodeDuration(el), title: title.slice(0, 60) };
        });

        if (!episodes.some((ep) => ep.duration > 0)) continue;

        const index = clamp(readCurrentIndex(doc(), els, group.header), 0, episodes.length - 1);
        const section = group.items.indexOf('video-pod') >= 0 ? readActiveSection() : null;
        return {
          episodes,
          currentIndex: index,
          title: section?.title || readHeaderTitle(group.header),
          // 多分区合集按分区记正序 / 倒序，切到别的分区才重新算
          key: section?.id ? `dom:season:${section.id}` : `dom:${loc().pathname}`,
          source: 'dom'
        };
      }
    } catch {
      /* 结构变了：当作没有，卡片不显示即可 */
    }
    return null;
  }

  /** 候选矩形是否像「一个真的展开着的面板」：够大、且和视口有交集 */
  function looksVisible(rect: DOMRect): boolean {
    if (rect.width < LIMITS.minPanelWidth || rect.height < LIMITS.minPanelHeight) return false;
    return rect.bottom > 0 && rect.top < win().innerHeight;
  }

  function panelRect(): Rect | null {
    try {
      for (const selector of PANEL_SELECTORS) {
        const candidates = doc().querySelectorAll(selector);
        let best: Rect | null = null;
        let bestArea = 0;

        for (const el of Array.from(candidates)) {
          const rect = el.getBoundingClientRect();
          if (!looksVisible(rect)) continue;

          const area = rect.width * rect.height;
          if (area > bestArea) {
            bestArea = area;
            best = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
          }
        }

        if (best) return best;
      }
    } catch {
      /* 拿不到就当没有面板，卡片不动 */
    }
    return null;
  }

  function playerRect(): Rect | null {
    try {
      const el = doc().querySelector(PLAYER_SELECTOR);
      if (!el) return null;

      const rect = el.getBoundingClientRect();
      if (rect.width < LIMITS.minPlayerWidth || rect.height < LIMITS.minPlayerHeight) return null;
      if (rect.bottom <= 0 || rect.top >= win().innerHeight) return null;

      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    } catch {
      return null;
    }
  }

  function readPlayback(): Playback | null {
    try {
      const scope = doc().querySelector(PLAYER_SELECTOR) || doc();

      const collectVideos = (root: ParentNode): HTMLVideoElement[] =>
        Array.from(root.querySelectorAll('video')).filter((v) => v && v.duration > 0);

      let candidates = collectVideos(scope);
      if (!candidates.length && scope !== doc()) {
        candidates = collectVideos(doc());
      }
      if (!candidates.length) return null;

      // 优先取正在播的那个；都暂停了就取进度最靠后的
      let video = candidates.find((v) => !v.paused && !v.ended);
      if (!video) {
        const first = candidates[0];
        if (!first) return null;

        video = first;
        for (const candidate of candidates.slice(1)) {
          if (candidate.currentTime > video.currentTime) video = candidate;
        }
      }

      return {
        currentTime: toNumber(video.currentTime),
        duration: toNumber(video.duration),
        rate: toNumber(video.playbackRate) || 1
      };
    } catch {
      return null;
    }
  }

  function luminanceOf(colorText: string): number | null {
    const parts = colorText.match(/[\d.]+/g);
    if (!parts || parts.length < 3) return null;

    // 人眼对绿色最敏感，用 Rec.709 权重
    const lum = (0.2126 * Number(parts[0]) + 0.7152 * Number(parts[1]) + 0.0722 * Number(parts[2])) / 255;
    return Number.isFinite(lum) ? lum : null;
  }

  function detectDark(): boolean {
    try {
      const body = doc().body;
      if (!body) return false;

      for (const className of DARK_CLASSES) {
        if (body.classList.contains(className)) return true;
        if (doc().documentElement.classList.contains(className)) return true;
      }

      const lum = luminanceOf(win().getComputedStyle(body).backgroundColor);
      return lum === null ? false : lum < LIMITS.darkLuminance;
    } catch {
      return false;
    }
  }

  return {
    parseStateText,
    readState,
    fromState,
    fromDom,
    panelRect,
    playerRect,
    readPlayback,
    detectDark
  };
}
