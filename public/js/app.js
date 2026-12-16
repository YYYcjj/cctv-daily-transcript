/* -------------------------------------------------------------------------- */
/* CCTV Daily Transcript — browser application                                */
/* -------------------------------------------------------------------------- */

const DEFAULT_PROGRAM_BY_CHANNEL = {
  all: 'xwlb',
  cctv1: 'xwlb',
  cctv13: 'xwlb',
  cctv4: 'jrgz',
  cctv2: 'dysj'
};

const SEARCH_SUGGESTIONS = ['新闻联播', '习近平', '地震', '经济', '人工智能'];

const byId = (id) => document.getElementById(id);

const els = {
  body: document.body,
  siteHeader: byId('siteHeader'),
  main: byId('main'),
  footer: document.querySelector('.site-footer'),
  channelRailWrap: byId('channelRailWrap'),
  channelNav: byId('channelNav'),
  railDateLabel: byId('railDateLabel'),
  toplineUpdated: byId('toplineUpdated'),
  toplineDays: byId('toplineDays'),
  dateWeekday: byId('dateWeekday'),
  dateFull: byId('dateFull'),
  dateBadge: byId('dateBadge'),
  dateJumpForm: byId('dateJumpForm'),
  dateJumpInput: byId('dateJumpInput'),
  boardSubtitle: byId('boardSubtitle'),
  boardCount: byId('boardCount'),
  daySearchBox: byId('daySearchBox'),
  daySearchInput: byId('daySearchInput'),
  daySearchClear: byId('daySearchClear'),
  programStrip: byId('programStrip'),
  editionBody: byId('editionBody'),
  issueToc: byId('issueToc'),
  issueMain: byId('issueMain'),
  liveStatus: byId('liveStatus'),
  footerDays: byId('footerDays'),
  footerArchive: byId('footerArchive'),
  footerUpdated: byId('footerUpdated'),
  footerRefreshBtn: byId('footerRefreshBtn'),
  dateLayer: byId('dateLayer'),
  dateDialogTitle: byId('dateDialogTitle'),
  modalDateForm: byId('modalDateForm'),
  modalDateInput: byId('modalDateInput'),
  dateShortcuts: byId('dateShortcuts'),
  calPrev: byId('calPrev'),
  calNext: byId('calNext'),
  calTitle: byId('calTitle'),
  calGrid: byId('calGrid'),
  calMonthMeta: byId('calMonthMeta'),
  tocFab: byId('tocFab'),
  tocFabCount: byId('tocFabCount'),
  tocLayer: byId('tocLayer'),
  tocDrawer: byId('tocLayer').querySelector('.toc-drawer'),
  tocDrawerSub: byId('tocDrawerSub'),
  tocDrawerList: byId('tocDrawerList'),
  dayLoadingLayer: byId('dayLoadingLayer'),
  dayLoadingTitle: byId('dayLoadingTitle'),
  dayLoadingText: byId('dayLoadingText'),
  toast: byId('toast'),
  bootScreen: byId('bootScreen')
};

const state = {
  meta: null,
  day: null,
  date: null,
  channel: 'all',
  programKey: null,
  q: '',
  loadingDate: null,
  loadToken: 0,
  dateDialogOpen: false,
  dateLastFocus: null,
  calCursor: { year: null, month: null },
  stripSignature: '',
  refreshing: false,
  urlTimer: null,
  tocRaf: 0,
  tocActiveId: null,
  tocDrawerOpen: false,
  tocDrawerLastFocus: null
};

/* -------------------------------------------------------------------------- */
/* HTML escaping helpers                                                      */
/* -------------------------------------------------------------------------- */

class SafeHtml {
  constructor(value) {
    this.value = String(value ?? '');
  }

  toString() {
    return this.value;
  }
}

function escapeHtml(value = '') {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[character];
  });
}

function serialize(value) {
  if (value == null) return '';
  if (value instanceof SafeHtml) return value.value;
  if (Array.isArray(value)) return value.map(serialize).join('');
  return escapeHtml(value);
}

function raw(value) {
  return value instanceof SafeHtml ? value : new SafeHtml(value ?? '');
}

function html(strings, ...values) {
  let output = strings[0];
  for (let index = 0; index < values.length; index += 1) {
    output += serialize(values[index]) + strings[index + 1];
  }
  return new SafeHtml(output);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokenizeQuery(value = '') {
  return String(value ?? '')
    .replace(/\u3000/g, ' ')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function highlightHtml(text = '', tokens = []) {
  const source = String(text ?? '');
  const cleanTokens = [...new Set(tokens.filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!cleanTokens.length) return escapeHtml(source);
  const expression = new RegExp(cleanTokens.map(escapeRegExp).join('|'), 'gi');
  let output = '';
  let cursor = 0;
  let match;
  while ((match = expression.exec(source)) !== null) {
    if (match.index > cursor) output += escapeHtml(source.slice(cursor, match.index));
    output += `<mark>${escapeHtml(match[0])}</mark>`;
    cursor = match.index + match[0].length;
    if (match[0].length === 0) expression.lastIndex += 1;
  }
  return output + escapeHtml(source.slice(cursor));
}

function makeSnippet(text = '', tokens = [], maxLength = 170) {
  const normalized = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  const lower = normalized.toLowerCase();
  let first = -1;
  for (const token of tokens) {
    const position = lower.indexOf(token);
    if (position >= 0 && (first < 0 || position < first)) first = position;
  }
  let start = first < 0 ? 0 : Math.max(0, first - 38);
  let end = Math.min(normalized.length, start + maxLength);
  if (end - start < maxLength && start > 0) start = Math.max(0, end - maxLength);
  const part = normalized.slice(start, end);
  return `${start > 0 ? '…' : ''}${highlightHtml(part, tokens)}${end < normalized.length ? '…' : ''}`;
}

function truncate(value = '', max = 44) {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/* -------------------------------------------------------------------------- */
/* Date helpers                                                               */
/* -------------------------------------------------------------------------- */

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const numberFormatter = new Intl.NumberFormat('zh-CN');

function formatNumber(value) {
  return numberFormatter.format(Number(value) || 0);
}

function dateParts(dateStr) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  return { year, month, day };
}

function isValidDateString(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return false;
  const { year, month, day } = dateParts(dateStr);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function addDays(dateStr, delta) {
  const { year, month, day } = dateParts(dateStr);
  const timestamp = Date.UTC(year, month - 1, day) + delta * 86400000;
  return new Date(timestamp).toISOString().slice(0, 10);
}

function monthOf(dateStr) {
  const { year, month } = dateParts(dateStr);
  return { year, month };
}

function monthIndex(year, month) {
  return year * 12 + (month - 1);
}

function monthFromIndex(index) {
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function weekdayOf(dateStr) {
  const { year, month, day } = dateParts(dateStr);
  return WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

function fullDateLabel(dateStr) {
  const { year, month, day } = dateParts(dateStr);
  return `${year}年${month}月${day}日`;
}

function shortDateLabel(dateStr) {
  const { month, day } = dateParts(dateStr);
  return `${month}月${day}日`;
}

function numericDate(dateStr) {
  const { year, month, day } = dateParts(dateStr);
  return `${year}.${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
}

function numericMonthDay(dateStr) {
  const { month, day } = dateParts(dateStr);
  return `${String(month).padStart(2, '0')}.${String(day).padStart(2, '0')}`;
}

function clockParts(isoString) {
  const time = Date.parse(isoString);
  if (!Number.isFinite(time)) return null;
  const shifted = new Date(time + 8 * 3600 * 1000).toISOString();
  return { date: shifted.slice(0, 10), time: shifted.slice(11, 16) };
}

function formatUpdateLabel(isoString) {
  const parts = clockParts(isoString);
  if (!parts) return '—';
  return `${shortDateLabel(parts.date)} ${parts.time}`;
}

function formatDurationText(program) {
  if (program.duration && program.duration !== '00:00:00') return program.duration;
  const seconds = Number(program.durationSeconds) || 0;
  if (!seconds) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

/* -------------------------------------------------------------------------- */
/* Lookups and view helpers                                                   */
/* -------------------------------------------------------------------------- */

function channelById(id) {
  return state.meta?.channels.find((channel) => channel.id === id) || null;
}

function programsForChannel(day, channel) {
  if (!day) return [];
  if (!channel || channel === 'all') return day.programs;
  return day.programs.filter((program) => (program.channels || []).includes(channel));
}

function channelCounts(day) {
  const counts = { all: day?.programs.length || 0 };
  for (const channel of state.meta?.channels || []) counts[channel.id] = 0;
  for (const program of day?.programs || []) {
    for (const channel of program.channels || []) {
      if (channel in counts) counts[channel] += 1;
    }
  }
  return counts;
}

function activeProgram() {
  if (!state.day || !state.programKey) return null;
  return state.day.programs.find((program) => program.id === state.programKey) || null;
}

function channelLabel(channelId) {
  if (channelId === 'all') return '全部频道';
  return channelById(channelId)?.name || channelId;
}

function channelShortName(channelId) {
  return channelById(channelId)?.shortName || channelId;
}

function programChannelsMarkup(program) {
  return (program.channels || [])
    .map((channel) => channelById(channel))
    .filter(Boolean)
    .map((channel) => html`<span class="channel-pill channel-pill--${channel.id}">${channel.shortName}</span>`);
}

/**
 * 为某一天 / 频道挑一个默认节目。优先该频道的代表节目，其次全文节目，再次最新一档。
 */
function chooseProgram(day, channel, hints = {}) {
  const list = programsForChannel(day, channel);
  if (!list.length) return null;
  if (hints.programKey) {
    const exact = list.find((program) => program.id === hints.programKey);
    if (exact) return exact;
  }
  if (hints.programId) {
    const group = list.filter((program) => program.programId === hints.programId);
    if (group.length) {
      if (hints.airTime) {
        const sameTime = group.find((program) => program.airTime === hints.airTime);
        if (sameTime) return sameTime;
      }
      return group[group.length - 1];
    }
  }
  const defaultId = DEFAULT_PROGRAM_BY_CHANNEL[channel || 'all'] || 'xwlb';
  const preferred = list.filter((program) => program.programId === defaultId);
  if (preferred.length) return preferred[preferred.length - 1];
  const full = list.filter((program) => program.transcriptMode === 'full');
  if (full.length) return full[full.length - 1];
  return list[list.length - 1];
}

function programHintText(program) {
  if (program.subtitle) return program.subtitle;
  if (program.transcriptMode === 'full' && program.programId === 'xwlb') {
    const first = program.items?.[0]?.title || '';
    return `本期 ${program.itemCount || 0} 条文字稿${first ? ` · ${first}` : ''}`;
  }
  if (program.summaryPoints?.length) return program.summaryPoints[0];
  return program.summary || '';
}

/* -------------------------------------------------------------------------- */
/* URL state                                                                  */
/* -------------------------------------------------------------------------- */

let urlTimer = null;

function queryStringForState() {
  const params = new URLSearchParams();
  if (state.date) params.set('date', state.date);
  if (state.channel && state.channel !== 'all') params.set('channel', state.channel);
  if (state.programKey) params.set('program', state.programKey);
  const q = state.q.trim();
  if (q) params.set('q', q);
  return params.toString();
}

function updateUrl({ debounced = false } = {}) {
  if (urlTimer) {
    clearTimeout(urlTimer);
    urlTimer = null;
  }
  const write = () => {
    urlTimer = null;
    if (!state.date) return;
    const query = queryStringForState();
    const target = `${window.location.pathname}${query ? `?${query}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== target) {
      window.history.replaceState(null, '', target);
    }
  };
  if (debounced) urlTimer = setTimeout(write, 240);
  else write();
}

function readUrlState(meta) {
  const params = new URLSearchParams(window.location.search);
  const result = { date: null, channel: 'all', program: '', q: '' };
  const date = params.get('date') || '';
  if (isValidDateString(date) && date >= meta.archiveStart && date <= meta.today) {
    result.date = date;
  }
  const channel = params.get('channel') || '';
  if (meta.channels.some((item) => item.id === channel)) result.channel = channel;
  result.program = params.get('program') || '';
  result.q = (params.get('q') || '').trim();
  return result;
}

/* -------------------------------------------------------------------------- */
/* API                                                                        */
/* -------------------------------------------------------------------------- */

async function fetchMeta() {
  const response = await fetch('/api/meta', { cache: 'no-store', headers: { accept: 'application/json' } });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) throw new Error(data?.error || `读取存档信息失败（${response.status}）`);
  return data.meta;
}

async function fetchDay(date) {
  const response = await fetch(`/api/day?date=${encodeURIComponent(date)}`, {
    cache: 'no-store',
    headers: { accept: 'application/json' }
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    const error = new Error(data?.error || `载入节目失败（${response.status}）`);
    error.code = data?.code || '';
    throw error;
  }
  return data;
}

/* -------------------------------------------------------------------------- */
/* Chrome rendering                                                           */
/* -------------------------------------------------------------------------- */

function renderTopbar() {
  const meta = state.meta;
  els.toplineUpdated.textContent = meta.updatedAt ? `更新于 ${formatUpdateLabel(meta.updatedAt)}` : '更新于 —';
  els.toplineDays.textContent = `已存档 ${formatNumber(meta.totals.days)} 天`;
  els.footerDays.textContent = formatNumber(meta.totals.days);
  els.footerArchive.textContent = meta.earliestDate
    ? `存档范围 ${numericDate(meta.earliestDate)} — ${numericDate(meta.latestDate)}`
    : '暂无存档';
  els.footerUpdated.textContent = meta.updatedAt
    ? `最近更新 ${formatUpdateLabel(meta.updatedAt)} · 数据来源：央视网官方节目页 · 每 15 分钟自动检查`
    : '数据来源：央视网官方节目页';
}

function dateBadgeInfo() {
  const meta = state.meta;
  if (!meta || !state.date) return { text: '', tone: '' };
  if (state.date === meta.latestCompleteDate) return { text: '最新完整一期', tone: 'latest' };
  if (state.date === meta.today) {
    return state.day?.programs?.some((program) => program.programId === 'xwlb')
      ? { text: '今日节目', tone: 'today' }
      : { text: '今日 · 新闻联播待更新', tone: 'updating' };
  }
  if (state.date > (meta.latestCompleteDate || '')) return { text: '今日 · 待更新', tone: 'updating' };
  return { text: '历史存档', tone: 'history' };
}

function renderDateChrome() {
  if (!state.meta || !state.date) return;
  els.dateWeekday.textContent = weekdayOf(state.date);
  els.dateFull.textContent = fullDateLabel(state.date);
  els.railDateLabel.textContent = numericMonthDay(state.date);
  const badge = dateBadgeInfo();
  els.dateBadge.textContent = badge.text;
  els.dateBadge.className = `date-badge${badge.tone ? ` date-badge--${badge.tone}` : ''}`;

  const min = state.meta.archiveStart;
  const max = state.meta.today;
  els.dateJumpInput.min = min;
  els.dateJumpInput.max = max;
  els.dateJumpInput.value = state.date;
  els.modalDateInput.min = min;
  els.modalDateInput.max = max;
  if (document.activeElement !== els.modalDateInput) els.modalDateInput.value = state.date;

  const canGoPrev = state.date > min;
  const canGoNext = state.date < max;
  document.querySelectorAll('[data-action="prev-date"]').forEach((button) => {
    button.disabled = !canGoPrev;
  });
  document.querySelectorAll('[data-action="next-date"]').forEach((button) => {
    button.disabled = !canGoNext;
  });
}

function renderChannelNav() {
  if (!state.day) return;
  const counts = channelCounts(state.day);
  const previousScroll = els.channelNav.scrollLeft;
  const entries = [{ id: 'all', name: '全部频道', shortName: '全部' }, ...state.meta.channels];
  els.channelNav.innerHTML = serialize(
    html`${entries.map((channel) => {
      const active = state.channel === channel.id;
      const count = counts[channel.id] || 0;
      return html`<button
        type="button"
        class="channel-tab${active ? ' is-active' : ''}${count === 0 ? ' is-empty' : ''}"
        data-action="select-channel"
        data-channel="${channel.id}"
        aria-pressed="${active ? 'true' : 'false'}"
        aria-label="${channel.name}，${count} 档节目"
      >
        <span class="channel-tab-name">${channel.name}</span>
        <span class="channel-tab-count">${formatNumber(count)}</span>
      </button>`;
    })}`
  );
  els.channelNav.scrollLeft = previousScroll;
  const active = els.channelNav.querySelector('.is-active');
  if (active) {
    const navRect = els.channelNav.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    if (activeRect.left < navRect.left || activeRect.right > navRect.right) {
      els.channelNav.scrollLeft +=
        activeRect.left - navRect.left - (els.channelNav.clientWidth - activeRect.width) / 2;
    }
  }
}

function renderBoardHeader(programs) {
  const channelText = state.channel === 'all' ? '全部频道' : channelLabel(state.channel);
  els.boardSubtitle.textContent = `${fullDateLabel(state.date)} ${weekdayOf(state.date)} · ${channelText} · 共 ${formatNumber(programs.length)} 档节目`;
  const fullPrograms = programs.filter((program) => program.transcriptMode === 'full').length;
  const outlinePrograms = programs.length - fullPrograms;
  els.boardCount.textContent = `${programs.length} 档节目 · ${fullPrograms} 档全文 · ${outlinePrograms} 档要目`;
}

function renderFooter() {
  // Static footer; update only if its counts are already loaded by renderTopbar.
}

/* -------------------------------------------------------------------------- */
/* Program strip                                                              */
/* -------------------------------------------------------------------------- */

function programCardMarkup(program) {
  const active = program.id === state.programKey;
  const primaryChannel = program.channels?.[0] || 'cctv1';
  const hint = programHintText(program);
  const full = program.transcriptMode === 'full';
  const modeLabel = full
    ? program.programId === 'xwlb'
      ? `全文 ${program.itemCount || 0} 条`
      : '完整全文'
    : (program.segmentCount || 0) >= 2
      ? `要目 ${program.summaryPoints?.length || 0} · 分条 ${program.segmentCount}`
      : `要目 ${program.summaryPoints?.length || 0} 条`;
  const duration = formatDurationText(program);
  const subtitle = hint ? truncate(hint, 70) : '官方节目页内容';

  return html`<button
    type="button"
    class="program-card tone-${primaryChannel}${active ? ' is-active' : ''}"
    role="tab"
    aria-selected="${active ? 'true' : 'false'}"
    aria-controls="issueMain"
    data-action="select-program"
    data-program-key="${program.id}"
    title="查看 ${program.programName} ${program.airTime} 的文字版"
  >
    <span class="program-card-top">
      <span class="program-time">${program.airTime || '时间待定'}</span>
      <span class="program-card-channels">${programChannelsMarkup(program)}</span>
    </span>
    <span class="program-card-name">
      ${program.programName}
      <span class="program-mode-badge">${full ? '全文' : '要目'}</span>
    </span>
    <span class="program-card-sub">${subtitle}</span>
    <span class="program-card-foot">
      <span>${duration || '节目时长待定'}</span>
      <span>${modeLabel}</span>
    </span>
  </button>`;
}

function renderProgramStrip(programs) {
  const signature = `${state.date}|${state.channel}`;
  const signatureChanged = signature !== state.stripSignature;
  const previousScroll = els.programStrip.scrollLeft;

  if (!programs.length) {
    els.programStrip.innerHTML = serialize(html`<div class="program-empty">
      <strong>当前频道在这一天暂无节目</strong>
      <span>可以切换到“全部频道”，或检查相邻日期。</span>
    </div>`);
    state.stripSignature = signature;
    return;
  }

  els.programStrip.innerHTML = serialize(html`${programs.map((program) => programCardMarkup(program))}`);
  if (signatureChanged) {
    state.stripSignature = signature;
    requestAnimationFrame(() => centerActiveProgram(false));
  } else {
    els.programStrip.scrollLeft = previousScroll;
  }
}

function centerActiveProgram(smooth = false) {
  const active = els.programStrip.querySelector('.program-card.is-active');
  if (!active) return;
  const stripRect = els.programStrip.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  const delta = activeRect.left + activeRect.width / 2 - (stripRect.left + stripRect.width / 2);
  els.programStrip.scrollBy({
    left: delta,
    behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto'
  });
}

function scrollProgramStrip(direction) {
  els.programStrip.scrollBy({
    left: direction * Math.max(280, els.programStrip.clientWidth * 0.72),
    behavior: prefersReducedMotion() ? 'auto' : 'smooth'
  });
}

/* -------------------------------------------------------------------------- */
/* TOC and scroll spy                                                         */
/* -------------------------------------------------------------------------- */

function tocItemMarkup(item, index, { drawer = false, active = false } = {}) {
  const drawerAttrs = drawer ? html` data-action="toc-drawer-item"` : '';
  return html`<li>
    <a
      class="toc-link${active ? ' is-active' : ''}"
      href="#item-${item.id}"
      data-toc-item="${item.id}"${drawerAttrs}
    >
      <span class="toc-num">${pad2(index + 1)}</span>
      <span class="toc-copy">
        <span class="toc-title">${item.title}</span>
        <span class="toc-meta">${item.duration || (item.transcriptAvailable ? '文字稿' : '暂无文字稿')}</span>
      </span>
    </a>
  </li>`;
}

function tocMarkup(program) {
  if (program.transcriptMode !== 'full') return '';
  const items = program.items || [];
  return html`<div class="toc-sticky" data-toc-root="true">
    <div class="toc-head">
      <p class="toc-kicker">CONTENTS</p>
      <h2>本期目录</h2>
      <p class="toc-sub">${program.programName} · ${program.airTime}</p>
    </div>
    <ol class="toc-list">
      ${items.map((item, index) => tocItemMarkup(item, index, { active: index === 0 }))}
    </ol>
    <p class="toc-foot">共 ${items.length} 条 · 按播出顺序</p>
  </div>`;
}

function mobileTocTriggerMarkup(program) {
  if (program.transcriptMode !== 'full') return '';
  const count = (program.items || []).length;
  return html`<button
    type="button"
    class="mobile-toc-trigger"
    data-action="open-toc-drawer"
    aria-haspopup="dialog"
    aria-controls="tocLayer"
  >
    <span class="mobile-toc-trigger-copy">
      <span class="mobile-toc-trigger-kicker">CONTENTS</span>
      <strong>本期目录</strong>
    </span>
    <span class="mobile-toc-trigger-count">共 ${count} 条</span>
    <span class="mobile-toc-trigger-open">展开目录 <span aria-hidden="true">＋</span></span>
  </button>`;
}

function tocDrawerMarkup(program) {
  const items = program.items || [];
  const activeId = state.tocActiveId || items[0]?.id || '';
  return html`<ol class="toc-list toc-drawer-toc-list">
    ${items.map((item, index) =>
      tocItemMarkup(item, index, { drawer: true, active: item.id === activeId })
    )}
  </ol>`;
}

function ensureTocLinkVisible(container, link) {
  if (!container || !link) return;
  const containerRect = container.getBoundingClientRect();
  const linkRect = link.getBoundingClientRect();
  if (!containerRect.height || !linkRect.height) return;
  const padding = 8;
  if (linkRect.top < containerRect.top + padding) {
    container.scrollTop -= containerRect.top + padding - linkRect.top;
  } else if (linkRect.bottom > containerRect.bottom - padding) {
    container.scrollTop += linkRect.bottom - (containerRect.bottom - padding);
  }
}

function setTocActive(activeId) {
  if (!activeId) return;
  state.tocActiveId = activeId;
  document.querySelectorAll('#issueToc .toc-link, #tocDrawerList .toc-link').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.tocItem === activeId);
  });
  for (const container of [document.querySelector('#issueToc .toc-list'), els.tocDrawerList]) {
    if (!container) continue;
    ensureTocLinkVisible(container, container.querySelector('.toc-link.is-active'));
  }
}

function updateTocSpy() {
  const links = [...document.querySelectorAll('#issueToc .toc-link')];
  if (!links.length) return;
  let activeId = links[0].dataset.tocItem;
  for (const link of links) {
    const section = document.getElementById(`item-${link.dataset.tocItem}`);
    if (!section) continue;
    if (section.getBoundingClientRect().top <= 126) activeId = link.dataset.tocItem;
    else break;
  }
  if (activeId !== state.tocActiveId) setTocActive(activeId);
}

function openTocDrawer() {
  if (state.tocDrawerOpen || state.loadingDate || state.dateDialogOpen) return;
  const program = activeProgram();
  if (!program || program.transcriptMode !== 'full' || tokenizeQuery(state.q).length) return;

  updateTocSpy();
  state.tocDrawerOpen = true;
  state.tocDrawerLastFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const items = program.items || [];
  els.tocDrawerSub.textContent = `《${program.programName}》 · ${fullDateLabel(program.date)} · 共 ${items.length} 条`;
  els.tocDrawerList.innerHTML = serialize(tocDrawerMarkup(program));
  els.tocLayer.hidden = false;
  syncOverlayState();

  requestAnimationFrame(() => {
    const activeLink =
      els.tocDrawerList.querySelector('.toc-link.is-active') ||
      els.tocDrawerList.querySelector('.toc-link');
    if (activeLink) {
      activeLink.focus({ preventScroll: true });
      ensureTocLinkVisible(els.tocDrawerList, activeLink);
    }
  });
}

function closeTocDrawer({ restoreFocus = true } = {}) {
  if (!state.tocDrawerOpen) return;
  state.tocDrawerOpen = false;
  els.tocLayer.hidden = true;
  syncOverlayState();
  if (restoreFocus) {
    const target = state.tocDrawerLastFocus;
    if (target instanceof HTMLElement && target.isConnected && !target.closest('[inert]')) {
      target.focus({ preventScroll: true });
    }
  }
  state.tocDrawerLastFocus = null;
}

function jumpFromTocDrawer(link) {
  const targetId = link.dataset.targetId || link.getAttribute('href')?.slice(1) || '';
  if (!targetId) return;
  const target = document.getElementById(targetId);
  if (!target) return;
  setTocActive(targetId.replace(/^item-/, ''));
  try {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${targetId}`);
  } catch {
    // 地址栏状态只是方便分享；失败不影响目录跳转。
  }
  const compact = window.matchMedia('(max-width: 980px)').matches;
  if (compact) {
    // 手机上抽屉会遮住大部分正文，点选后先收起，才能直接看到跳转到的新闻。
    closeTocDrawer({ restoreFocus: false });
  }
  const scrollMargin = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
  const top = Math.max(0, window.scrollY + target.getBoundingClientRect().top - scrollMargin);
  if (compact || prefersReducedMotion()) {
    // `behavior: auto` 仍会继承 CSS 的 scroll-behavior: smooth；临时覆盖成 auto 才是真正瞬移。
    const previous = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, top);
    document.documentElement.style.scrollBehavior = previous;
  } else {
    window.scrollTo({ top, behavior: 'smooth' });
  }
  els.liveStatus.textContent = compact
    ? `已定位到${link.querySelector('.toc-title')?.textContent || '所选新闻'}；目录已收起，可再次点“目录”继续选择。`
    : `已定位到${link.querySelector('.toc-title')?.textContent || '所选新闻'}；目录保持打开。`;
}

function scheduleTocSpy() {
  if (state.tocRaf) return;
  state.tocRaf = requestAnimationFrame(() => {
    state.tocRaf = 0;
    updateTocSpy();
  });
}

/* -------------------------------------------------------------------------- */
/* Program transcript rendering                                               */
/* -------------------------------------------------------------------------- */

function programHeaderMarkup(program) {
  const full = program.transcriptMode === 'full';
  const duration = formatDurationText(program);
  const channelPills = programChannelsMarkup(program);
  const segmentCount = program.segmentCount ?? program.segments?.length ?? 0;
  const kickerBits = [];
  if (program.airTime) kickerBits.push(program.airTime);
  if (duration) kickerBits.push(duration);
  if (!full && segmentCount >= 2) kickerBits.push(`分条 ${segmentCount} 条`);

  let summaryText;
  if (program.programId === 'xwlb' && full) {
    const missing = (program.itemCount || 0) - (program.transcriptCount || 0);
    summaryText = `本期共 ${program.itemCount || 0} 条文字稿${missing > 0 ? `（其中 ${missing} 条官方页面暂无文字稿）` : ''}，约 ${formatNumber(program.transcriptChars || 0)} 字。按央视网节目页的播出顺序排列，每条文末附对应视频。`;
  } else if (program.programId === 'jdft' && full) {
    summaryText = `本期《焦点访谈》完整文字稿，约 ${formatNumber(program.transcriptChars || 0)} 字。对应视频附于文末。`;
  } else if (full) {
    const count = (program.items || []).length;
    summaryText = `本期完整文字稿，共 ${count} 条。按官方节目页顺序排列，文末附对应视频。`;
  } else {
    const pointsCount = program.summaryPoints?.length || 0;
    summaryText =
      segmentCount >= 2
        ? `央视网没有提供这期节目的逐字稿，但提供了 ${pointsCount} 条要目，并将本期拆成 ${segmentCount} 条单条视频。下面会按官方顺序列出，可逐条点看。`
        : `央视网没有提供这期节目的逐字稿，也未把本期拆成单条视频；官方只提供了 ${pointsCount} 条要目与整期视频。`;
  }

  return html`<header class="program-head">
    <div class="program-kicker">
      <span class="program-kicker-mode">${full ? '文字实录' : segmentCount >= 2 ? '官方要目与分条' : '官方节目要目'}</span>
      <span class="kicker-rule" aria-hidden="true"></span>
      <span class="program-kicker-channels">${channelPills}</span>
      ${kickerBits.map((bit) => html`<span class="kicker-sep" aria-hidden="true">·</span><span>${bit}</span>`)}
    </div>
    <h1 class="program-title" id="programTitle">
      <span class="program-title-name">《${program.programName}》</span>
      <span class="program-title-date">${fullDateLabel(program.date)}</span>
    </h1>
    ${program.subtitle ? html`<p class="program-subtitle">${program.subtitle}</p>` : ''}
    <p class="program-summary">${summaryText}</p>
    <div class="program-toolbar">
      ${program.episodeUrl
        ? html`<a class="btn btn--dark" href="${program.episodeUrl}" target="_blank" rel="noopener noreferrer">
            观看整期节目 <span aria-hidden="true">↗</span>
          </a>`
        : ''}
      <button class="btn btn--ghost" type="button" data-action="copy-page-link">复制本页链接</button>
      ${!full && segmentCount >= 2
        ? html`<a class="outline-jump-link" href="#breakdownTitle">
            查看 ${segmentCount} 条节目分条 <span aria-hidden="true">↓</span>
          </a>`
        : ''}
      <span class="program-stamp">来源：央视网节目页</span>
    </div>
  </header>`;
}

function transcriptSectionMarkup(program, item, index) {
  const paragraphs = item.paragraphs || [];
  const missing = !item.transcriptAvailable || !paragraphs.length;
  return html`<article class="transcript-section" id="item-${item.id}" data-item-id="${item.id}">
    <header class="section-head">
      <span class="section-number" aria-hidden="true">${pad2(index + 1)}</span>
      <div class="section-heading">
        <h2 class="section-title">${item.title}</h2>
        <div class="section-meta">
          ${item.duration ? html`<span>时长 ${item.duration}</span><span class="meta-dot" aria-hidden="true"></span>` : ''}
          <span>${program.programName}</span>
          <span class="meta-dot" aria-hidden="true"></span>
          <span>${missing ? '官方页面暂无文字稿' : '文字稿'}</span>
        </div>
      </div>
    </header>
    <div class="section-body">
      ${missing
        ? html`<div class="transcript-missing">
            <p>这条新闻在央视网节目页暂未提供文字稿，可直接观看对应视频。</p>
          </div>`
        : paragraphs.map((paragraph) => html`<p>${paragraph}</p>`)}
    </div>
    <footer class="section-foot">
      <span class="section-source">来源：央视网 · ${program.programName}</span>
      ${item.url
        ? html`<a class="section-video-link" href="${item.url}" target="_blank" rel="noopener noreferrer">
            观看本条对应视频 <span aria-hidden="true">↗</span>
          </a>`
        : ''}
    </footer>
  </article>`;
}

function comparableText(value = '') {
  return String(value)
    .toLowerCase()
    .replace(/[\s，。、；：！？,.!?;:'"“”‘’（）()《》〈〉\-—…]/g, '');
}

function segmentItemMarkup(segment, index) {
  const showBrief = segment.brief && comparableText(segment.brief) !== comparableText(segment.title);
  return html`<li class="segment-item" id="seg-${segment.id}">
    <span class="segment-index" aria-hidden="true">${pad2(index + 1)}</span>
    <div class="segment-main">
      <h3 class="segment-title">
        <a href="${segment.url}" target="_blank" rel="noopener noreferrer">
          ${segment.title}<span class="sr-only">（央视网视频，在新窗口打开）</span>
        </a>
      </h3>
      ${showBrief ? html`<p class="segment-brief">${segment.brief}</p>` : ''}
      <div class="segment-meta">
        ${segment.duration ? html`<span>时长 ${segment.duration}</span>` : ''}
        <span>官方单条视频</span>
      </div>
    </div>
    <a
      class="segment-arrow"
      href="${segment.url}"
      target="_blank"
      rel="noopener noreferrer"
      aria-label="观看“${truncate(segment.title, 30)}”对应的央视网视频"
    >↗</a>
  </li>`;
}

function segmentsMarkup(program) {
  const segments = program.segments || [];
  if (segments.length < 2) return '';
  return html`<section class="breakdown-panel" aria-labelledby="breakdownTitle">
    <div class="breakdown-head">
      <div>
        <p class="section-kicker">OFFICIAL SEGMENT GUIDE</p>
        <h2 id="breakdownTitle">本期节目分条</h2>
      </div>
      <span class="breakdown-count">${segments.length} 条 · 据央视网节目页</span>
    </div>
    <p class="breakdown-note">
      央视网没有提供本期逐字稿，但把节目拆成了以下单条视频。标题、简述和时长均来自央视网，按节目列表顺序排列；点击标题或箭头可观看对应片段。
    </p>
    <ol class="segment-list">
      ${segments.map((segment, index) => segmentItemMarkup(segment, index))}
    </ol>
    <p class="breakdown-end">以上为官方单条视频分条，不是逐字稿；完整节目请观看整期视频。</p>
  </section>`;
}

function outlineMarkup(program) {
  const points = program.summaryPoints || [];
  const segmentCount = program.segmentCount ?? program.segments?.length ?? 0;
  const duration = formatDurationText(program);
  return html`<section class="outline-panel" aria-labelledby="outlineTitle">
    <div class="outline-head">
      <div>
        <p class="section-kicker">PROGRAM OUTLINE</p>
        <h2 id="outlineTitle">本期节目要目</h2>
      </div>
      <span class="outline-source">据央视网节目页</span>
    </div>
    <p class="outline-note">
      以下为央视网节目页的“本期节目主要内容”，仅做了分段与去编号整理，不是完整文字稿。
      ${duration ? `本期时长 ${duration}。` : ''}
    </p>
    ${points.length
      ? html`<ol class="outline-list">
          ${points.map(
            (point, index) => html`<li class="outline-item">
              <span class="outline-index" aria-hidden="true">${pad2(index + 1)}</span>
              <p class="outline-text">${point}</p>
            </li>`
          )}
        </ol>`
      : html`<div class="transcript-missing"><p>这期节目的官方页面暂未提供要目文字，请直接观看整期节目。</p></div>`}
    ${segmentCount < 2
      ? html`<p class="outline-limit-note">本期没有更细的官方文字拆分，可点击“观看整期节目”查看完整内容。</p>`
      : ''}
    ${program.episodeUrl
      ? html`<div class="outline-cta">
          <a class="btn btn--dark" href="${program.episodeUrl}" target="_blank" rel="noopener noreferrer">
            观看整期节目 <span aria-hidden="true">↗</span>
          </a>
          <span class="outline-cta-note">对应视频：${program.programName} · ${program.airTime || ''}</span>
        </div>`
      : ''}
  </section>`;
}

function fullProgramMarkup(program) {
  const items = program.items || [];
  const sections = items.map((item, index) => transcriptSectionMarkup(program, item, index));
  return html`${programHeaderMarkup(program)}
    ${mobileTocTriggerMarkup(program)}
    <div class="transcript-sections">
      ${sections}
    </div>
    <div class="issue-end">
      <span></span><i aria-hidden="true">◆</i><span></span>
      <p>以上为《${program.programName}》本期文字稿 · 按央视网节目页播出顺序整理</p>
    </div>`;
}

function outlineProgramMarkup(program) {
  return html`${programHeaderMarkup(program)}${outlineMarkup(program)}${segmentsMarkup(program)}`;
}

function emptyProgramsMarkup() {
  return html`<div class="issue-empty">
    <div class="empty-glyph" aria-hidden="true">央</div>
    <p class="section-kicker">NO PROGRAM HERE</p>
    <h2>当前频道在这一天暂无节目</h2>
    <p>可以切换到“全部频道”，或者查看最近一期完整文字版。</p>
    <div class="empty-actions">
      <button class="btn btn--dark" type="button" data-action="show-all-channels">查看全部频道</button>
      ${state.meta?.latestCompleteDate
        ? html`<button class="btn btn--ghost" type="button" data-action="go-latest-complete">回到最新完整一期</button>`
        : ''}
    </div>
  </div>`;
}

/* -------------------------------------------------------------------------- */
/* Day-wide search                                                            */
/* -------------------------------------------------------------------------- */

function searchDay(programs, rawQuery) {
  const tokens = tokenizeQuery(rawQuery);
  if (!tokens.length) return { tokens, results: [], total: 0 };
  const results = [];

  for (const program of programs) {
    if (program.transcriptMode === 'full') {
      for (const item of program.items || []) {
        const paragraphs = item.paragraphs || [];
        const haystack = `${item.title}\n${paragraphs.join('\n')}`.toLowerCase();
        if (!tokens.every((token) => haystack.includes(token))) continue;
        const bodySnippet = paragraphs.length
          ? makeSnippet(paragraphs.join(' '), tokens, 170)
          : makeSnippet(item.title, tokens, 170);
        results.push({
          kind: 'item',
          program,
          item,
          targetId: `item-${item.id}`,
          title: item.title,
          titleHtml: highlightHtml(item.title, tokens),
          snippetHtml: bodySnippet,
          videoUrl: item.url || program.episodeUrl,
          metaLabel: `第 ${pad2(item.order || 1)} 条`
        });
      }
      continue;
    }

    const points = program.summaryPoints || [];
    const matchedPoints = points.filter((point) =>
      tokens.every((token) => point.toLowerCase().includes(token))
    );
    let hasDetailHit = false;
    if (matchedPoints.length) {
      for (const point of matchedPoints.slice(0, 6)) {
        results.push({
          kind: 'outline',
          program,
          item: null,
          targetId: '',
          title: program.subtitle || `${program.programName} · 节目要目`,
          titleHtml: highlightHtml(program.subtitle || `${program.programName} · 节目要目`, tokens),
          snippetHtml: makeSnippet(point, tokens, 180),
          videoUrl: program.episodeUrl,
          metaLabel: '节目要目'
        });
        hasDetailHit = true;
      }
    }

    for (const segment of program.segments || []) {
      const haystack = `${segment.title}\n${segment.brief || ''}`.toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) continue;
      results.push({
        kind: 'segment',
        program,
        item: null,
        targetId: `seg-${segment.id}`,
        title: segment.title,
        titleHtml: highlightHtml(segment.title, tokens),
        snippetHtml: makeSnippet(segment.brief || segment.title, tokens, 180),
        videoUrl: segment.url,
        metaLabel: '官方分条视频'
      });
      hasDetailHit = true;
    }

    if (hasDetailHit) continue;
    const titleHaystack = `${program.programName}\n${program.subtitle || ''}`.toLowerCase();
    if (tokens.every((token) => titleHaystack.includes(token))) {
      const text = points.join('；') || program.summary || program.subtitle || '';
      results.push({
        kind: 'outline',
        program,
        item: null,
        targetId: '',
        title: program.subtitle || `${program.programName} · 节目要目`,
        titleHtml: highlightHtml(program.subtitle || `${program.programName} · 节目要目`, tokens),
        snippetHtml: makeSnippet(text, tokens, 180),
        videoUrl: program.episodeUrl,
        metaLabel: '节目要目'
      });
    }
  }
  return { tokens, results, total: results.length };
}

function searchHitMarkup(hit, index) {
  const { program } = hit;
  const metaBits = [program.programName, program.airTime, hit.metaLabel].filter(Boolean);
  return html`<article class="search-hit">
    <div class="search-hit-top">
      <span class="search-hit-program">${metaBits.join(' · ')}</span>
      <div class="search-hit-channels">${programChannelsMarkup(program)}</div>
    </div>
    <h3 class="search-hit-title">${raw(hit.titleHtml)}</h3>
    <p class="search-hit-excerpt">${raw(hit.snippetHtml)}</p>
    <div class="search-hit-actions">
      <button
        type="button"
        class="btn btn--dark"
        data-action="open-search-hit"
        data-program-key="${program.id}"
        data-target-id="${hit.targetId || ''}"
      >
        ${hit.kind === 'item'
          ? '查看文字位置 ↓'
          : hit.kind === 'segment'
            ? '跳到这条分条 ↓'
            : '查看这期节目'}
      </button>
      ${hit.videoUrl
        ? html`<a class="search-hit-video" href="${hit.videoUrl}" target="_blank" rel="noopener noreferrer">
            对应视频 <span aria-hidden="true">↗</span>
          </a>`
        : ''}
      <span class="search-hit-index">${pad2(index + 1)}</span>
    </div>
  </article>`;
}

function searchEmptyMarkup(tokens) {
  return html`<div class="search-empty">
    <p class="section-kicker">NO MATCHES</p>
    <h2>这一天没有找到相符的节目内容</h2>
    <p>可以换一个更短的关键词，或清空搜索返回当日节目单。</p>
    <div class="search-suggestions">
      ${SEARCH_SUGGESTIONS.map(
        (suggestion) => html`<button
          type="button"
          class="search-suggestion"
          data-action="search-suggest"
          data-query="${suggestion}"
        >${suggestion}</button>`
      )}
    </div>
    <div class="empty-actions">
      <button class="btn btn--ghost" type="button" data-action="clear-search">清空搜索</button>
    </div>
  </div>`;
}

function renderSearchView(programs, query) {
  const tokens = tokenizeQuery(query);
  const { results } = searchDay(programs, query);
  const LIMIT = 60;
  const shown = results.slice(0, LIMIT);
  const channelText = state.channel === 'all' ? '全部频道' : channelLabel(state.channel);
  els.editionBody.classList.add('is-searching');
  els.editionBody.classList.remove('no-toc');
  els.issueToc.innerHTML = '';
  els.boardCount.textContent = `检索到 ${results.length} 条`;

  els.issueMain.innerHTML = serialize(html`<div class="search-view">
    <header class="search-view-head">
      <p class="section-kicker">SEARCH THIS DAY</p>
      <h1 class="search-view-title">这一天里的检索结果</h1>
      <p class="search-view-sub">
        “${query.trim()}” · ${fullDateLabel(state.date)} ${weekdayOf(state.date)} · ${channelText} ·
        ${results.length ? `在 ${programs.length} 档节目中匹配到 ${results.length} 处内容` : '没有匹配到内容'}
      </p>
    </header>
    ${shown.length
      ? html`<div class="search-hit-list">${shown.map((hit, index) => searchHitMarkup(hit, index))}</div>
          ${results.length > LIMIT
            ? html`<p class="search-limit-note">共 ${results.length} 条匹配，仅显示前 ${LIMIT} 条。请输入更精确的关键词缩小范围。</p>`
            : ''}`
      : searchEmptyMarkup(tokens)}
  </div>`);
  els.liveStatus.textContent = `在 ${fullDateLabel(state.date)} 的 ${programs.length} 档节目中搜索“${query.trim()}”，找到 ${results.length} 条结果。`;
}

/* -------------------------------------------------------------------------- */
/* Issue rendering                                                            */
/* -------------------------------------------------------------------------- */

function ensureActiveForView(programs) {
  let active = programs.find((program) => program.id === state.programKey) || null;
  if (!active && programs.length) {
    active = chooseProgram(state.day, state.channel, {});
    state.programKey = active?.id || null;
  }
  if (!programs.length) state.programKey = null;
  return active;
}

function renderIssue(viewPrograms) {
  if (state.tocDrawerOpen) closeTocDrawer({ restoreFocus: false });
  els.tocFab.hidden = true;
  state.tocActiveId = null;
  const fullPrograms = viewPrograms.filter((program) => program.transcriptMode === 'full').length;
  els.boardCount.textContent = `${viewPrograms.length} 档节目 · ${fullPrograms} 档全文 · ${
    viewPrograms.length - fullPrograms
  } 档要目`;
  const tokens = tokenizeQuery(state.q);
  if (tokens.length) {
    renderSearchView(viewPrograms, state.q);
    return;
  }

  const active = ensureActiveForView(viewPrograms);
  if (!viewPrograms.length) {
    els.editionBody.classList.remove('is-searching');
    els.editionBody.classList.add('no-toc');
    els.issueToc.innerHTML = '';
    els.issueMain.innerHTML = serialize(emptyProgramsMarkup());
    return;
  }
  if (!active) {
    els.editionBody.classList.remove('is-searching');
    els.editionBody.classList.add('no-toc');
    els.issueToc.innerHTML = '';
    els.issueMain.innerHTML = serialize(emptyProgramsMarkup());
    return;
  }

  els.editionBody.classList.remove('is-searching');
  if (active.transcriptMode === 'full') {
    els.editionBody.classList.remove('no-toc');
    els.issueToc.innerHTML = serialize(tocMarkup(active));
    els.issueMain.innerHTML = serialize(fullProgramMarkup(active));
    els.tocFab.hidden = false;
    els.tocFabCount.textContent = String((active.items || []).length);
  } else {
    els.editionBody.classList.add('no-toc');
    els.issueToc.innerHTML = '';
    els.issueMain.innerHTML = serialize(outlineProgramMarkup(active));
  }
  requestAnimationFrame(updateTocSpy);
}

/* -------------------------------------------------------------------------- */
/* Search controls                                                            */
/* -------------------------------------------------------------------------- */

function syncSearchControls() {
  if (els.daySearchInput.value !== state.q) els.daySearchInput.value = state.q;
  els.daySearchClear.hidden = state.q.length === 0;
  els.daySearchBox.classList.toggle('has-query', state.q.length > 0);
}

let searchInputTimer = null;

function handleSearchInput() {
  state.q = els.daySearchInput.value;
  syncSearchControls();
  const viewPrograms = programsForChannel(state.day, state.channel);
  renderIssue(viewPrograms);
  updateDocumentTitle();
  updateUrl({ debounced: true });
}

function clearSearch({ focus = true } = {}) {
  if (!state.q) return;
  state.q = '';
  syncSearchControls();
  renderIssue(programsForChannel(state.day, state.channel));
  updateDocumentTitle();
  updateUrl();
  if (focus) els.daySearchInput.focus({ preventScroll: true });
}

function applySearchSuggestion(query) {
  state.q = query;
  syncSearchControls();
  renderIssue(programsForChannel(state.day, state.channel));
  updateDocumentTitle();
  updateUrl();
  els.daySearchInput.focus({ preventScroll: true });
}

function openSearchHit(button) {
  if (!state.day) return;
  const programKey = button.dataset.programKey;
  const targetId = button.dataset.targetId || '';
  const program = state.day.programs.find((entry) => entry.id === programKey);
  if (!program) return;
  state.programKey = programKey;
  state.q = '';
  syncSearchControls();
  renderAll();
  updateUrl();
  requestAnimationFrame(() => {
    centerActiveProgram(true);
    const target = targetId
      ? document.getElementById(targetId)
      : document.getElementById('editionBody');
    if (target) {
      target.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start'
      });
      if (targetId) {
        target.classList.remove('flash-target');
        void target.offsetWidth;
        target.classList.add('flash-target');
        window.setTimeout(() => target.classList.remove('flash-target'), 2200);
      }
    }
    els.issueMain.focus({ preventScroll: true });
  });
}

/* -------------------------------------------------------------------------- */
/* Navigation actions                                                         */
/* -------------------------------------------------------------------------- */

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function selectChannel(channelId, { preserveFocus = false } = {}) {
  if (!state.day || !state.meta) return;
  if (channelId !== 'all' && !state.meta.channels.some((channel) => channel.id === channelId)) return;
  if (state.channel === channelId) return;

  const currentProgram = activeProgram();
  state.channel = channelId;
  const programs = programsForChannel(state.day, state.channel);
  const stillVisible = programs.some((program) => program.id === state.programKey);
  if (!stillVisible) {
    const chosen = chooseProgram(state.day, state.channel, {
      programId: currentProgram?.programId,
      airTime: currentProgram?.airTime
    });
    state.programKey = chosen?.id || null;
  }
  renderAll();
  updateUrl();
  if (preserveFocus) {
    els.channelNav.querySelector('.channel-tab.is-active')?.focus({ preventScroll: true });
  }
}

function selectProgram(programKey, options = {}) {
  if (!state.day) return;
  const program = state.day.programs.find((entry) => entry.id === programKey);
  if (!program) return;
  state.programKey = programKey;
  state.q = '';
  syncSearchControls();
  renderAll();
  centerActiveProgram(true);
  updateUrl();
  if (options.scroll) {
    document.getElementById('editionBody')?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start'
    });
  }
  if (options.focusIssue) {
    requestAnimationFrame(() => els.issueMain.focus({ preventScroll: true }));
  }
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'auto' });
}

async function loadDate(targetDate, options = {}) {
  if (!state.meta) return false;
  if (!isValidDateString(targetDate)) {
    showToast('请选择有效的日期。', 'error');
    return false;
  }
  if (targetDate < state.meta.archiveStart || targetDate > state.meta.today) {
    showToast(
      `可回查日期为 ${fullDateLabel(state.meta.archiveStart)} 至 ${fullDateLabel(state.meta.today)}。`,
      'error'
    );
    return false;
  }
  if (state.loadingDate) return false;
  if (state.date === targetDate && state.day) return true;

  const previousProgram = activeProgram();
  const previousChannel = state.channel;
  state.loadingDate = targetDate;
  const token = ++state.loadToken;
  showDayLoading(targetDate);

  try {
    const data = await fetchDay(targetDate);
    if (token !== state.loadToken) return false;
    state.meta = data.meta || state.meta;
    state.day = data.day;
    state.date = targetDate;
    state.calCursor = monthOf(targetDate);
    let channel = previousChannel;
    if (channel !== 'all' && programsForChannel(state.day, channel).length === 0) channel = 'all';
    state.channel = channel;
    if (!options.keepSearch) state.q = '';
    const chosen = chooseProgram(state.day, state.channel, {
      programId: previousProgram?.programId,
      airTime: previousProgram?.airTime
    });
    state.programKey = chosen?.id || null;
    state.stripSignature = '';
    state.loadingDate = null;
    hideDayLoading();
    syncSearchControls();
    renderAll();
    updateUrl();
    if (options.scroll !== false) scrollToTop();
    els.liveStatus.textContent = `已切换到 ${fullDateLabel(targetDate)}，共 ${state.day.programs.length} 档节目。`;
    return true;
  } catch (error) {
    if (token !== state.loadToken) return false;
    state.loadingDate = null;
    hideDayLoading();
    renderDateChrome();
    showToast(String(error?.message || error), 'error');
    return false;
  }
}

function selectDateFromPicker(dateStr) {
  closeDateDialog({ restoreFocus: false });
  if (dateStr === state.date) return;
  loadDate(dateStr, { scroll: true });
}

function goLatestComplete() {
  if (!state.meta) return;
  const target = state.meta.latestCompleteDate || state.meta.latestDate;
  if (!target) return;
  if (target === state.date) {
    scrollToTop();
    return;
  }
  loadDate(target, { scroll: true });
}

/* -------------------------------------------------------------------------- */
/* Date dialog and calendar                                                   */
/* -------------------------------------------------------------------------- */

function monthBounds() {
  const start = monthOf(state.meta.archiveStart);
  const end = monthOf(state.meta.today);
  return {
    min: monthIndex(start.year, start.month),
    max: monthIndex(end.year, end.month)
  };
}

function renderDateShortcuts() {
  const meta = state.meta;
  const today = meta.today;
  const candidates = [
    { label: '最新完整一期', date: meta.latestCompleteDate, hint: '新闻联播已更新' },
    { label: '今天', date: today, hint: '查看今日节目' },
    { label: '7 天前', date: addDays(today, -7), hint: numericMonthDay(addDays(today, -7)) },
    { label: '30 天前', date: addDays(today, -30), hint: numericMonthDay(addDays(today, -30)) },
    { label: '一年前', date: addDays(today, -365), hint: numericMonthDay(addDays(today, -365)) }
  ];
  const seen = new Set();
  const items = candidates.filter((item) => {
    if (!item.date || item.date < meta.archiveStart || item.date > meta.today || seen.has(item.date)) {
      return false;
    }
    seen.add(item.date);
    return true;
  });

  els.dateShortcuts.innerHTML = serialize(html`${items.map(
    (item) => html`<button
      type="button"
      class="date-shortcut${item.date === state.date ? ' is-current' : ''}"
      data-action="quick-date"
      data-date="${item.date}"
      title="${item.label}：${fullDateLabel(item.date)}"
    >
      <span>${item.label}</span>
      <strong>${item.hint}</strong>
    </button>`
  )}`);
}

function renderCalendar() {
  const { year, month } = state.calCursor;
  if (!year || !month || !state.meta) return;
  const { min, max } = monthBounds();
  const currentIndex = monthIndex(year, month);
  els.calTitle.textContent = `${year}年${month}月`;
  els.calPrev.disabled = currentIndex <= min;
  els.calNext.disabled = currentIndex >= max;

  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (firstWeekday + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = [];
  let loadedCount = 0;

  for (let index = 0; index < offset; index += 1) {
    cells.push(html`<span class="cal-day cal-day--blank" aria-hidden="true"></span>`);
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    const iso = `${year}-${pad2(month)}-${pad2(day)}`;
    const inRange = iso >= state.meta.archiveStart && iso <= state.meta.today;
    const summary = state.meta.dates[iso];
    const loaded = Boolean(summary);
    if (loaded) loadedCount += 1;
    const selected = iso === state.date;
    const isToday = iso === state.meta.today;
    const label = `${fullDateLabel(iso)} ${weekdayOf(iso)}，${
      loaded ? `已存档，${summary.programCount} 档节目` : inRange ? '尚未存档，点击后自动调取' : '暂不可用'
    }`;
    cells.push(html`<button
      type="button"
      class="cal-day${loaded ? ' is-loaded' : ''}${selected ? ' is-selected' : ''}${isToday ? ' is-today' : ''}${!inRange ? ' is-outside' : ''}"
      data-action="pick-date"
      data-date="${iso}"
      aria-label="${label}"
      ${raw(!inRange ? 'disabled' : '')}
      ${raw(selected ? 'aria-current="date"' : '')}
    >
      <span class="cal-num">${day}</span>
      ${loaded ? html`<i class="cal-dot" aria-hidden="true"></i>` : ''}
    </button>`);
  }
  els.calGrid.innerHTML = serialize(html`${cells}`);
  els.calMonthMeta.textContent = `本月已存档 ${loadedCount} 天`;
}

function renderDateDialog() {
  if (!state.meta || !state.calCursor.year) return;
  els.modalDateInput.value = state.date;
  renderDateShortcuts();
  renderCalendar();
}

function shiftCalendarMonth(delta) {
  if (!state.meta) return;
  const { min, max } = monthBounds();
  const next = Math.max(
    min,
    Math.min(max, monthIndex(state.calCursor.year, state.calCursor.month) + delta)
  );
  state.calCursor = monthFromIndex(next);
  renderCalendar();
}

function openDateDialog() {
  if (state.dateDialogOpen || state.loadingDate || !state.meta) return;
  state.dateDialogOpen = true;
  state.dateLastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  state.calCursor = monthOf(state.date);
  els.dateLayer.hidden = false;
  renderDateDialog();
  syncOverlayState();
  requestAnimationFrame(() => {
    const selected = els.calGrid.querySelector('.cal-day.is-selected:not([disabled])');
    (selected || els.modalDateInput).focus({ preventScroll: true });
  });
}

function closeDateDialog({ restoreFocus = true } = {}) {
  if (!state.dateDialogOpen) return;
  state.dateDialogOpen = false;
  els.dateLayer.hidden = true;
  syncOverlayState();
  if (restoreFocus) {
    const target = state.dateLastFocus;
    if (target instanceof HTMLElement && target.isConnected && !target.closest('[inert]')) {
      target.focus({ preventScroll: true });
    }
  }
  state.dateLastFocus = null;
}

/* -------------------------------------------------------------------------- */
/* Overlays, loading and toast                                                */
/* -------------------------------------------------------------------------- */

function syncOverlayState() {
  const locked = state.dateDialogOpen || Boolean(state.loadingDate);
  const blocked = locked || state.tocDrawerOpen;
  for (const element of [els.siteHeader, els.channelRailWrap, els.main, els.footer]) {
    if (element) element.inert = blocked;
  }
  els.body.classList.toggle('is-locked', locked);
}

function showDayLoading(dateStr) {
  const known = Boolean(state.meta?.dates?.[dateStr]);
  els.dayLoadingTitle.textContent = `正在载入 ${fullDateLabel(dateStr)} 的节目`;
  els.dayLoadingText.textContent = known
    ? '正在读取已存档的节目文字稿与节目单…'
    : '首次打开这个日期，需要从央视网调取节目页并提取《新闻联播》文字稿，通常需要几秒到十几秒。';
  els.dayLoadingLayer.hidden = false;
  syncOverlayState();
}

function hideDayLoading() {
  els.dayLoadingLayer.hidden = true;
  syncOverlayState();
}

let toastTimer = null;

function showToast(message, tone = 'info') {
  els.toast.textContent = message;
  els.toast.dataset.tone = tone;
  els.toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 3600);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

async function copyPageLink() {
  const query = queryStringForState();
  const url = `${window.location.origin}${window.location.pathname}${query ? `?${query}` : ''}`;
  const ok = await copyText(url);
  showToast(ok ? '本页链接已复制' : '复制失败，请手动复制地址栏链接', ok ? 'ok' : 'error');
}

function trapTab(event, dialog) {
  const focusables = Array.from(
    dialog.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => element.getClientRects().length > 0);
  if (!focusables.length) {
    event.preventDefault();
    dialog.focus({ preventScroll: true });
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey) {
    if (document.activeElement === first || !dialog.contains(document.activeElement)) {
      event.preventDefault();
      last.focus({ preventScroll: true });
    }
  } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

/* -------------------------------------------------------------------------- */
/* Full render                                                                */
/* -------------------------------------------------------------------------- */

function updateDocumentTitle(fallbackProgram = null) {
  if (!state.date || !state.meta) return;
  const active = fallbackProgram || activeProgram();
  let title;
  if (tokenizeQuery(state.q).length) {
    title = `搜索“${truncate(state.q.trim(), 22)}” · ${fullDateLabel(state.date)}`;
  } else if (active) {
    title = `${active.programName}文字版 · ${fullDateLabel(state.date)}`;
  } else {
    title = `${fullDateLabel(state.date)} · 央视每日新闻文字版`;
  }
  document.title = `${title} · 央视每日新闻文字版`;
}

function renderAll() {
  if (!state.day || !state.meta) return;
  const programs = programsForChannel(state.day, state.channel);
  const active = ensureActiveForView(programs);
  renderTopbar();
  renderDateChrome();
  renderChannelNav();
  renderBoardHeader(programs);
  renderProgramStrip(programs);
  renderIssue(programs);
  syncSearchControls();
  els.liveStatus.textContent = `${fullDateLabel(state.date)}，${channelLabel(state.channel)}，共 ${programs.length} 档节目。`;

  updateDocumentTitle(active);
  updateUrl();
}

/* -------------------------------------------------------------------------- */
/* Refresh                                                                    */
/* -------------------------------------------------------------------------- */

function setRefreshButtonBusy(busy) {
  if (!els.footerRefreshBtn) return;
  els.footerRefreshBtn.disabled = busy;
  els.footerRefreshBtn.classList.toggle('is-loading', busy);
  const label = els.footerRefreshBtn.querySelector('span:last-child');
  if (label) label.textContent = busy ? '检查中…' : '检查今日更新';
  if (busy) els.footerRefreshBtn.setAttribute('aria-busy', 'true');
  else els.footerRefreshBtn.removeAttribute('aria-busy');
}

async function refreshData() {
  if (state.refreshing || state.loadingDate) return;
  state.refreshing = true;
  setRefreshButtonBusy(true);
  const previousLatest = state.meta?.latestCompleteDate;
  try {
    const response = await fetch('/api/refresh', {
      method: 'POST',
      headers: { accept: 'application/json' }
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error || `更新请求失败（${response.status}）`);
    }
    state.meta = data.meta || state.meta;

    if (state.date === state.meta.today || state.date === addDays(state.meta.today, -1)) {
      try {
        const fresh = await fetchDay(state.date);
        state.meta = fresh.meta || state.meta;
        state.day = fresh.day;
        if (!programsForChannel(state.day, state.channel).some((program) => program.id === state.programKey)) {
          const programs = programsForChannel(state.day, state.channel);
          if (!programs.length) state.channel = 'all';
          state.programKey = chooseProgram(state.day, state.channel, {})?.id || null;
        }
        state.stripSignature = '';
      } catch {
        // 保留当前页面数据，只更新存档指标。
      }
    }
    renderAll();
    if (data.meta?.latestCompleteDate && data.meta.latestCompleteDate !== previousLatest) {
      showToast(
        `发现新的完整一期：${fullDateLabel(data.meta.latestCompleteDate)}《新闻联播》文字稿已上线。`,
        'ok'
      );
    } else {
      showToast('已检查更新，当前页面已是最新。', 'ok');
    }
  } catch (error) {
    showToast(`更新未完成：${String(error?.message || error)}`, 'error');
  } finally {
    state.refreshing = false;
    setRefreshButtonBusy(false);
  }
}

/* -------------------------------------------------------------------------- */
/* Events                                                                      */
/* -------------------------------------------------------------------------- */

function handleDocumentClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const actionElement = target.closest('[data-action]');
  if (!actionElement) return;
  const action = actionElement.dataset.action;
  const keyboardActivated = event.detail === 0;

  switch (action) {
    case 'open-date-dialog':
      openDateDialog();
      break;
    case 'open-toc-drawer':
      openTocDrawer();
      break;
    case 'close-toc-drawer':
      closeTocDrawer();
      break;
    case 'toc-drawer-item':
      event.preventDefault();
      jumpFromTocDrawer(actionElement);
      break;
    case 'close-date-dialog':
      closeDateDialog();
      break;
    case 'prev-date':
    case 'next-date': {
      if (state.loadingDate) break;
      const targetDate = addDays(state.date, action === 'prev-date' ? -1 : 1);
      loadDate(targetDate, { scroll: true });
      break;
    }
    case 'select-channel': {
      const channelId = actionElement.dataset.channel;
      selectChannel(channelId, { preserveFocus: keyboardActivated });
      break;
    }
    case 'select-program':
      selectProgram(actionElement.dataset.programKey, {
        scroll: true,
        focusIssue: keyboardActivated
      });
      break;
    case 'clear-search':
      clearSearch();
      break;
    case 'search-suggest':
      applySearchSuggestion(actionElement.dataset.query || '');
      break;
    case 'open-search-hit':
      openSearchHit(actionElement);
      break;
    case 'scroll-programs':
      scrollProgramStrip(Number(actionElement.dataset.direction) || 1);
      break;
    case 'calendar-prev':
      shiftCalendarMonth(-1);
      break;
    case 'calendar-next':
      shiftCalendarMonth(1);
      break;
    case 'pick-date':
      selectDateFromPicker(actionElement.dataset.date);
      break;
    case 'quick-date':
      selectDateFromPicker(actionElement.dataset.date);
      break;
    case 'show-all-channels':
      selectChannel('all');
      break;
    case 'go-latest-complete':
      goLatestComplete();
      break;
    case 'copy-page-link':
      copyPageLink();
      break;
    case 'refresh-data':
      refreshData();
      break;
    default:
      break;
  }
}

function handleKeydown(event) {
  if (event.key === 'Escape') {
    if (state.dateDialogOpen) {
      event.preventDefault();
      closeDateDialog();
      return;
    }
    if (state.tocDrawerOpen) {
      event.preventDefault();
      closeTocDrawer();
      return;
    }
  }
  if ((state.dateDialogOpen || state.tocDrawerOpen) && event.key === 'Tab') {
    const dialog = state.dateDialogOpen
      ? els.dateLayer.querySelector('.date-dialog')
      : els.tocDrawer;
    if (dialog) trapTab(event, dialog);
    return;
  }
  if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) {
    const active = document.activeElement;
    const editing =
      active instanceof HTMLElement &&
      (active.matches('input, textarea, select') || active.isContentEditable);
    if (!editing && !state.dateDialogOpen && !state.tocDrawerOpen && !state.loadingDate && state.day) {
      event.preventDefault();
      els.daySearchInput.focus({ preventScroll: true });
    }
  }
}

function bindEvents() {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleKeydown);
  window.addEventListener('scroll', scheduleTocSpy, { passive: true });
  window.addEventListener('resize', () => {
    if (state.tocDrawerOpen && window.innerWidth > 980) {
      closeTocDrawer({ restoreFocus: false });
    }
    scheduleTocSpy();
  });

  els.tocLayer.addEventListener(
    'wheel',
    (event) => {
      if (!(event.target instanceof Element) || !event.target.closest('.toc-drawer-list')) {
        event.preventDefault();
      }
    },
    { passive: false }
  );

  els.daySearchInput.addEventListener('input', handleSearchInput);
  els.daySearchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.q) {
      event.preventDefault();
      clearSearch();
    }
  });

  els.dateJumpForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = els.dateJumpInput.value;
    if (!isValidDateString(value)) {
      showToast('请先选择一个日期。', 'error');
      return;
    }
    loadDate(value, { scroll: true }).then((ok) => {
      if (!ok) els.dateJumpInput.value = state.date;
    });
  });

  els.modalDateForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = els.modalDateInput.value;
    if (!isValidDateString(value)) {
      showToast('请先选择一个日期。', 'error');
      return;
    }
    selectDateFromPicker(value);
  });
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                        */
/* -------------------------------------------------------------------------- */

function removeBootScreen() {
  els.body.classList.remove('is-booting');
  els.bootScreen.classList.add('is-leaving');
  setTimeout(() => els.bootScreen?.remove(), 520);
}

function showFatalError(error) {
  els.body.classList.remove('is-booting');
  const message = String(error?.message || error || '未知错误');
  els.bootScreen.classList.remove('is-leaving');
  els.bootScreen.innerHTML = serialize(html`<div class="boot-inner">
    <div class="boot-seal boot-seal--error" aria-hidden="true">!</div>
    <p class="boot-name">暂时无法打开文字版</p>
    <p class="boot-error-text">${message}</p>
    <div class="boot-error-actions">
      <a class="btn btn--dark" href="/">重新载入</a>
    </div>
  </div>`);
  console.error('[boot]', error);
}

function applyInitialDay(data, targetDate, { channel: requestedChannel = 'all', programKey = '', q = '' } = {}) {
  state.meta = data.meta || state.meta;
  state.day = data.day;
  state.date = targetDate;
  state.calCursor = monthOf(targetDate);
  let channel = requestedChannel;
  if (channel !== 'all' && programsForChannel(state.day, channel).length === 0) channel = 'all';
  state.channel = channel;
  state.q = q;
  let chosen = null;
  if (programKey) {
    chosen = programsForChannel(state.day, state.channel).find((program) => program.id === programKey) || null;
  }
  if (!chosen) chosen = chooseProgram(state.day, state.channel, {});
  state.programKey = chosen?.id || null;
  state.stripSignature = '';
  syncSearchControls();
}

async function boot() {
  bindEvents();
  try {
    let meta = await fetchMeta();
    if (!meta?.latestDate) {
      throw new Error('还没有任何节目存档。请先运行 node scripts/fetch-archive.mjs --days 30，或检查网络后再试。');
    }
    const urlState = readUrlState(meta);
    const desiredDate = urlState.date || meta.latestCompleteDate || meta.latestDate;
    let targetDate = desiredDate;
    let data;
    let notice = '';
    try {
      data = await fetchDay(desiredDate);
    } catch (error) {
      const fallback = meta.latestCompleteDate || meta.latestDate;
      if (desiredDate !== fallback) {
        data = await fetchDay(fallback);
        targetDate = fallback;
        notice = `暂时无法载入 ${fullDateLabel(desiredDate)}，已为你显示 ${fullDateLabel(fallback)} 的最新文字版。`;
      } else {
        throw error;
      }
    }
    const dayForChannel = data.day;
    let channel = urlState.channel;
    if (channel !== 'all' && programsForChannel(dayForChannel, channel).length === 0) channel = 'all';
    applyInitialDay(data, targetDate, {
      channel,
      programKey: urlState.program,
      q: urlState.q
    });
    renderAll();
    removeBootScreen();
    updateUrl();
    if (notice) window.setTimeout(() => showToast(notice, 'error'), 420);
  } catch (error) {
    showFatalError(error);
  }
}

boot();
