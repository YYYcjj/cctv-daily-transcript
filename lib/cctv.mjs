import { createHash } from 'node:crypto';
import { PROGRAM_BY_ID, PROGRAMS } from './config.mjs';

const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 CCTVDailyTranscript/2.0';

export class HttpError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* HTTP                                                                       */
/* -------------------------------------------------------------------------- */

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

const cookieJar = new Map();

function rememberCookies(url, response) {
  let cookies = [];
  try {
    cookies = response.headers.getSetCookie?.() || [];
  } catch {
    cookies = [];
  }
  if (!cookies.length) return;
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  if (!cookieJar.has(host)) cookieJar.set(host, new Map());
  const jar = cookieJar.get(host);
  for (const cookie of cookies) {
    const pair = String(cookie).split(';', 1)[0];
    const separator = pair.indexOf('=');
    if (separator > 0) jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1).trim());
  }
}

function cookieHeaderFor(url) {
  try {
    const jar = cookieJar.get(new URL(url).hostname);
    if (!jar?.size) return '';
    return [...jar].map(([name, value]) => `${name}=${value}`).join('; ');
  } catch {
    return '';
  }
}

export async function fetchText(url, options = {}) {
  const { timeoutMs = 20000, retries = 1, retryBaseMs = 500 } = options;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      let currentUrl = url;
      let response;
      let hops = 0;
      for (;;) {
        const headers = {
          'user-agent': USER_AGENT,
          accept: 'text/html,application/xml,application/json,text/plain,*/*;q=0.8',
          'accept-language': 'zh-CN,zh;q=0.9'
        };
        const cookie = cookieHeaderFor(currentUrl);
        if (cookie) headers.cookie = cookie;
        response = await fetch(currentUrl, {
          signal: AbortSignal.timeout(timeoutMs),
          redirect: 'manual',
          headers
        });
        rememberCookies(currentUrl, response);
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location');
          if (!location) throw new HttpError(`HTTP ${response.status}`, response.status);
          await response.arrayBuffer().catch(() => {});
          hops += 1;
          if (hops > 8) throw new Error('redirect count exceeded');
          currentUrl = new URL(location, currentUrl).href;
          continue;
        }
        break;
      }
      if (response.status === 404) throw new HttpError('HTTP 404', 404);
      if (!response.ok) throw new HttpError(`HTTP ${response.status}`, response.status);
      return { text: await response.text(), finalUrl: currentUrl };
    } catch (error) {
      lastError = error;
      if (error instanceof HttpError && error.status === 404) break;
      if (attempt < retries) await wait(retryBaseMs * (attempt + 1));
    }
  }
  if (lastError instanceof HttpError) throw lastError;
  const reason = lastError?.cause?.code || lastError?.message || 'unknown error';
  throw new Error(`${url} 请求失败：${reason}`);
}

let nextApiSlotAt = 0;
const API_SPACING_MS = 300;

async function fetchCctvApiText(url) {
  const now = Date.now();
  const slot = Math.max(now, nextApiSlotAt);
  nextApiSlotAt = slot + API_SPACING_MS;
  if (slot > now) await wait(slot - now);
  return fetchText(url, { timeoutMs: 25000, retries: 2, retryBaseMs: 1500 });
}

export async function mapLimit(values, limit, worker) {
  const results = new Array(values.length);
  let cursor = 0;
  async function run() {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= values.length) return;
      results[index] = await worker(values[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, () => run()));
  return results;
}

/* -------------------------------------------------------------------------- */
/* Text and HTML helpers                                                      */
/* -------------------------------------------------------------------------- */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', mdash: '—', ndash: '–',
  hellip: '…', middot: '·', bull: '•', laquo: '«', raquo: '»', times: '×',
  divide: '÷', copy: '©', reg: '®', deg: '°', ensp: ' ', emsp: ' '
};

export function decodeEntities(value = '') {
  return String(value).replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const isHex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function normalizeInline(value = '') {
  return String(value)
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripTags(html = '') {
  return normalizeInline(
    decodeEntities(
      String(html)
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
    )
  );
}

export function normalizeUrl(value, base = undefined) {
  if (!value) return '';
  try {
    const raw = String(value).trim();
    const fallbackBase = base || (raw.startsWith('//') ? 'https://tv.cctv.com/' : undefined);
    const url = new URL(raw, fallbackBase);
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.href;
  } catch {
    return '';
  }
}

export function parseDuration(value = '') {
  const match = String(value).match(/(\d{1,3}):(\d{2}):(\d{2})/);
  if (match) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  const short = String(value).match(/(\d{1,3}):(\d{2})/);
  if (short) return Number(short[1]) * 60 + Number(short[2]);
  return 0;
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${String(Math.floor(total / 3600)).padStart(2, '0')}:${String(
    Math.floor((total % 3600) / 60)
  ).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function cleanCctvTitle(value = '') {
  let title = decodeEntities(String(value).replace(/<[^>]+>/g, ' '));
  title = normalizeInline(title);
  title = title.replace(/^(?:完整版\s*)+/u, '');
  title = title.replace(/^(?:\[视频\]|【视频】|视频[:：])\s*/u, '');
  title = title.replace(/^(?:完整版\s*)+/u, '');
  return title.trim();
}

/**
 * 单条视频的标题通常带 [栏目标签]，如 “[新闻30分]习近平会见德国总理”。
 * 展示时去掉栏目前缀；栏目标签不参与排序之外的任何判断。
 */
export function cleanClipTitle(value = '', programName = '') {
  let title = cleanCctvTitle(value);
  if (programName) {
    const name = programName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    title = title.replace(
      new RegExp(`^\\s*[\\[【〔]\\s*${name}\\s*[\\]】〕]\\s*`, 'u'),
      ''
    );
    title = title.replace(new RegExp(`^《${name}》\\s*`, 'u'), '');
  }
  return title.trim();
}

function stripNoise(html = '') {
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
}

function extractContainerFromIndex(html, start, openingEnd, tagName = 'div') {
  const tokenPattern = new RegExp(`<${tagName}\\b[^>]*>|<\\/${tagName}\\s*>`, 'gi');
  tokenPattern.lastIndex = openingEnd + 1;
  let depth = 1;
  let token;
  while ((token = tokenPattern.exec(html)) !== null) {
    if (/^<\//.test(token[0])) {
      depth -= 1;
      if (depth === 0) return html.slice(openingEnd + 1, token.index);
    } else {
      depth += 1;
    }
  }
  return html.slice(openingEnd + 1);
}

export function extractContainerByMarkup(html, openingPattern) {
  const match = openingPattern.exec(html);
  if (!match) return '';
  const tag = html.slice(match.index).match(/^<([a-z0-9]+)\b/i)?.[1] || 'div';
  const openingEnd = html.indexOf('>', match.index);
  if (openingEnd < 0) return '';
  return extractContainerFromIndex(html, match.index, openingEnd, tag);
}

function extractAllContainersByMarkup(html, openingPatternGlobal) {
  const containers = [];
  let match;
  while ((match = openingPatternGlobal.exec(html)) !== null) {
    const openingEnd = html.indexOf('>', match.index);
    if (openingEnd < 0) continue;
    containers.push(extractContainerFromIndex(html, match.index, openingEnd, 'div'));
    openingPatternGlobal.lastIndex = Math.max(openingPatternGlobal.lastIndex, openingEnd + 1);
  }
  return containers;
}

const PARAGRAPH_BOILERPLATE =
  /^(?:(?:责任编辑|责编|编辑|来源|稿源|原标题|作者|摄影|摄像|监制|制片人|主编|统筹|审核|校对|值班主任|本期编辑)\s*[:：]|扫一扫|分享到?|【编辑|【纠错|相关阅读|推荐阅读|延伸阅读|打印本页|关闭窗口|返回顶部|上一篇|下一篇|阅读原文|更多精彩|相关新闻|相关链接|网站地图|关于我们|联系我们|版权声明|版权所有|未经授权|违法和不良信息举报)/;

export function htmlFragmentToParagraphs(fragment = '') {
  const source = stripNoise(fragment);
  const blocks = [];
  const blockPattern = /<(p|h[1-4]|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  let match;
  while ((match = blockPattern.exec(source)) !== null) {
    blocks.push(match[2]);
  }
  let paragraphs = blocks.map(stripTags).filter(Boolean);
  if (paragraphs.join('').length < 100) {
    const fallback = decodeEntities(
      source
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    )
      .split(/\n+/)
      .map(normalizeInline)
      .filter(Boolean);
    if (fallback.join('').length > paragraphs.join('').length) paragraphs = fallback;
  }
  const result = [];
  for (const paragraph of paragraphs) {
    const text = normalizeInline(paragraph);
    if (text.length < 2 || text.length > 12000) continue;
    if (text.length < 110 && PARAGRAPH_BOILERPLATE.test(text)) continue;
    if (/^(?:（完）|\(完\)|完)$/.test(text)) continue;
    if (result.at(-1) === text) continue;
    result.push(text);
  }
  return result;
}

/**
 * 从 tv.cctv.com 的视频页中提取完整文字稿。
 * 不同年代的页面分别使用 #content_area 或 .cnt_bd。
 */
export function extractTranscript(html = '') {
  const source = stripNoise(html);
  const candidates = [];
  const patterns = [
    /<div\b[^>]*\bid\s*=\s*["']content_area["'][^>]*>/i,
    /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bcontent_area\b[^"']*["'][^>]*>/i,
    /<div\b[^>]*\bclass\s*=\s*["'][^"']*\bcnt_bd\b[^"']*["'][^>]*>/gi
  ];
  for (let index = 0; index < patterns.length; index += 1) {
    if (index === 2) {
      candidates.push(...extractAllContainersByMarkup(source, patterns[index]));
    } else {
      const container = extractContainerByMarkup(source, patterns[index]);
      if (container) candidates.push(container);
    }
  }

  let best = [];
  let bestScore = 0;
  for (const candidate of candidates) {
    const paragraphs = htmlFragmentToParagraphs(candidate);
    const text = paragraphs.join('');
    const score = text.length + (/央视网消息|央视新闻/.test(text) ? 5000 : 0);
    if (score > bestScore) {
      best = paragraphs;
      bestScore = score;
    }
  }

  if (!best.length) {
    // 最后兜底：从全页中寻找第一条“央视网消息”段落，并尽量向后收集正文段落。
    const paragraphs = [...source.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
      .map((match) => stripTags(match[1]))
      .filter(Boolean);
    const start = paragraphs.findIndex((paragraph) => paragraph.includes('央视网消息'));
    if (start >= 0) {
      const tail = [];
      for (let index = start; index < paragraphs.length; index += 1) {
        const paragraph = paragraphs[index];
        if (tail.length && PARAGRAPH_BOILERPLATE.test(paragraph) && paragraph.length < 110) break;
        if (paragraph.length >= 2) tail.push(paragraph);
      }
      best = tail;
    }
  }

  return best;
}

/* -------------------------------------------------------------------------- */
/* Xinwen Lianbo daily page                                                   */
/* -------------------------------------------------------------------------- */

function extractTitleFromBlock(block) {
  const candidates = [];
  for (const attribute of ['title', 'alt']) {
    const expression = new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']+)["']`, 'gi');
    let match;
    while ((match = expression.exec(block)) !== null) {
      const value = decodeEntities(match[1]);
      if (value.trim()) candidates.push(value);
    }
  }
  const anchorMatch = block.match(/<a\b[^>]*href\s*=\s*["'][^"']*(?:VIDE|VIDEO)[^"']*["'][^>]*>([\s\S]*?)<\/a>/i);
  if (anchorMatch) candidates.push(stripTags(anchorMatch[1]));
  for (const candidate of candidates) {
    const cleaned = cleanCctvTitle(candidate);
    if (cleaned.length > 3) return cleaned;
  }
  return '';
}

/**
 * 解析《新闻联播》每日节目页。返回的 items 保持官方页面中的播出顺序。
 */
export function parseXwlbDayPage(html = '') {
  const blocks = html.match(/<li\b[^>]*>[\s\S]*?<\/li>/gi) || [];
  const rawItems = [];
  const seen = new Set();
  for (const block of blocks) {
    const urls = [...block.matchAll(/href\s*=\s*["']([^"']+)["']/gi)]
      .map((match) => normalizeUrl(decodeEntities(match[1]), 'https://tv.cctv.com/'))
      .filter((url) => url && /\/(?:VIDE|VIDEO)[^/]+\.shtml/i.test(url));
    if (!urls.length) continue;
    const url = urls[0];
    if (seen.has(url)) continue;
    seen.add(url);

    const title = extractTitleFromBlock(block);
    if (!title) continue;
    const duration = block.match(/\b\d{2}:\d{2}:\d{2}\b/)?.[0] || '';
    const imageMatch = block.match(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/i);
    const image = imageMatch ? normalizeUrl(decodeEntities(imageMatch[1])) : '';
    const isFullEpisode = /^《新闻联播》/.test(title);
    rawItems.push({
      title,
      url,
      duration,
      durationSeconds: parseDuration(duration),
      image,
      isFullEpisode
    });
  }

  let fullIndex = rawItems.findIndex(
    (item) =>
      item.isFullEpisode ||
      (item.durationSeconds >= 25 * 60 && /新闻联播/.test(item.title))
  );
  if (fullIndex < 0) fullIndex = rawItems.findIndex((item) => /完整版/.test(item.title));
  const fullEpisode = fullIndex >= 0 ? rawItems.splice(fullIndex, 1)[0] : null;
  return {
    fullEpisode: fullEpisode
      ? {
          title: fullEpisode.title,
          url: fullEpisode.url,
          duration: fullEpisode.duration,
          durationSeconds: fullEpisode.durationSeconds,
          image: fullEpisode.image
        }
      : null,
    items: rawItems
  };
}

/* -------------------------------------------------------------------------- */
/* Program list API and briefs                                               */
/* -------------------------------------------------------------------------- */

export function parseJsonpPayload(text = '') {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('返回内容不是有效的 JSONP');
  return JSON.parse(text.slice(start, end + 1));
}

export function briefToPoints(brief = '', programName = '') {
  let text = normalizeInline(brief);
  text = text.replace(/^本期节目主要内容[：:]\s*/u, '');
  text = text.replace(/[（(]\s*《[^》]+》[^（）()]{0,60}[）)]\s*$/u, '');
  text = text.trim();
  if (!text) return [];

  const parts = [];
  for (const chunk of text.split(/[；;\n]+/u)) {
    let point = normalizeInline(chunk);
    point = point.replace(/^\d+\s*[.、．]\s*/u, '');
    point = point.replace(/^[（(]\d+[）)]\s*/u, '');
    point = point.replace(/\s*[。.]\s*$/u, '');
    if (point.length >= 2) parts.push(point);
  }

  if (!parts.length && text.length >= 2) parts.push(text);
  return parts;
}

export function extractProgramSubtitle(program, title = '') {
  let value = cleanCctvTitle(title);
  value = value.replace(new RegExp(`^《${program.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}》`), '');
  value = value.replace(/^\s*\d{8}(?:\s+\d{1,2}:\d{2})?(?:\s+\d+\/\d+)?\s*/u, '');
  value = value.replace(/^\s*\d{1,2}:\d{2}\s*/u, '');
  value = value.replace(/^[-—–|｜·\s]+/u, '').trim();
  return value;
}

function cleanBriefSummary(brief = '') {
  return normalizeInline(
    String(brief)
      .replace(/^本期节目主要内容[：:]\s*/u, '')
      .replace(/[（(]\s*《[^》]+》[^（）()]{0,60}[）)]\s*$/u, '')
  );
}

async function requestProgramList(program, dateStr, { mode = 0, sort = 'desc', page = 1, n = 100 } = {}) {
  const compactDate = dateStr.replaceAll('-', '');
  const query = new URLSearchParams({
    id: program.topicId,
    n: String(n),
    sort,
    p: String(page),
    bd: compactDate,
    mode: String(mode),
    serviceId: 'tvcctv',
    cb: 'cb'
  });
  const { text } = await fetchCctvApiText(
    `https://api.cntv.cn/NewVideo/getVideoListByColumn?${query}`
  );
  const payload = parseJsonpPayload(text);
  if (payload?.errcode && String(payload.errcode) !== '0') {
    throw new Error(`节目列表接口返回错误 ${payload.errcode}：${payload.msg || ''}`);
  }
  const list = payload?.data?.list;
  return {
    list: Array.isArray(list) ? list : [],
    total: Number(payload?.data?.total) || 0
  };
}

function airTimeFromRaw(raw) {
  const timeMatch = String(raw.time || '').match(/\b(\d{1,2}):(\d{2})/);
  const titleTime = String(raw.title || '').match(/\b(\d{1,2}):(\d{2})\b/);
  const airTimeRaw = timeMatch || titleTime;
  return airTimeRaw
    ? `${String(airTimeRaw[1]).padStart(2, '0')}:${airTimeRaw[2]}`
    : '';
}

function episodeFromApiRow(program, dateStr, raw) {
  const url = normalizeUrl(raw.url);
  if (!url) return null;
  const compactDate = dateStr.replaceAll('-', '');
  const title = cleanCctvTitle(raw.title || `${program.name} ${compactDate}`);
  const duration = raw.length || '';
  const points = briefToPoints(raw.brief || '', program.name);
  return {
    programId: program.id,
    programName: program.name,
    channels: [...program.channels],
    date: dateStr,
    airTime: airTimeFromRaw(raw),
    duration,
    durationSeconds: parseDuration(duration),
    image: normalizeUrl(raw.image),
    episodeUrl: url,
    episodeTitle: title,
    subtitle: extractProgramSubtitle(program, title),
    summary: cleanBriefSummary(raw.brief || ''),
    summaryPoints: points,
    transcriptMode: program.mode,
    items: [],
    itemCount: 0,
    transcriptCount: 0,
    transcriptChars: 0,
    segments: [],
    segmentCount: 0,
    fetchedAt: new Date().toISOString()
  };
}

function segmentFromApiRow(program, raw) {
  const url = normalizeUrl(raw.url);
  if (!url) return null;
  const title = cleanClipTitle(raw.title || '', program.name);
  if (!title) return null;
  const duration = raw.length || '';
  return {
    id: '',
    order: 0,
    title,
    url,
    duration,
    durationSeconds: parseDuration(duration),
    brief: normalizeInline(raw.brief || ''),
    image: normalizeUrl(raw.image),
    airTime: airTimeFromRaw(raw)
  };
}

export async function fetchProgramEpisodes(program, dateStr) {
  const { list } = await requestProgramList(program, dateStr, { mode: 0, sort: 'desc' });
  const seen = new Set();
  const episodes = [];
  for (const raw of list) {
    const url = normalizeUrl(raw.url);
    if (!url || seen.has(url)) continue;
    if (raw.mode !== undefined && Number(raw.mode) !== 0) continue;
    seen.add(url);
    const episode = episodeFromApiRow(program, dateStr, raw);
    if (episode) episodes.push(episode);
  }
  return episodes;
}

/**
 * 非全文节目：官方没有逐字稿，但同一栏目接口在 mode=2 下会给出该期的每条
 * 单条视频。sort=asc 时先出现整期节目，随后是该期拆出的每条视频，再接下期。
 * 这些标题、简述与时长都是央视网官方字段，用来把笼统的“节目要目”细化到
 * 具体的一条条新闻，而不是代替逐字稿。
 */
export async function fetchProgramEpisodesWithSegments(program, dateStr) {
  const rows = [];
  const seen = new Set();
  let total = 0;

  for (let page = 1; page <= 8; page += 1) {
    const result = await requestProgramList(program, dateStr, {
      mode: 2,
      sort: 'asc',
      page,
      n: 100
    });
    total = result.total || total;
    const before = rows.length;
    for (const raw of result.list) {
      const url = normalizeUrl(raw.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      rows.push(raw);
    }
    if (rows.length >= total || result.list.length === 0 || rows.length === before) break;
  }

  return groupProgramSegments(program, dateStr, rows);
}

/**
 * mode=2 / sort=asc 的结果整理成节目与分条。单独导出，方便用固定样本做单元测试。
 */
export function groupProgramSegments(program, dateStr, rows = []) {
  const episodes = [];
  let current = null;
  const leadingSegments = [];

  for (const raw of rows) {
    const mode = raw.mode === undefined ? 0 : Number(raw.mode);
    if (mode === 0) {
      const episode = episodeFromApiRow(program, dateStr, raw);
      if (!episode) continue;
      episode.id = makeProgramKey(program.id, dateStr, episode.episodeUrl);
      current = episode;
      episodes.push(episode);
    } else {
      const segment = segmentFromApiRow(program, raw);
      if (!segment) continue;
      if (current) current.segments.push(segment);
      else leadingSegments.push(segment);
    }
  }

  // 正常排序下每期整片总是该组第一条；万一接口顺序变了，按同一时段补回。
  for (const segment of leadingSegments) {
    const episode = episodes.find((item) => item.airTime === segment.airTime) || episodes[0];
    if (episode) episode.segments.unshift(segment);
  }

  for (const episode of episodes) {
    episode.segments = episode.segments.map((segment, index) => ({
      ...segment,
      order: index + 1,
      id: `${episode.id}-seg-${String(index + 1).padStart(2, '0')}`
    }));
    episode.segmentCount = episode.segments.length;
  }
  return episodes;
}

export function makeProgramKey(programId, dateStr, episodeUrl) {
  const date = dateStr.replaceAll('-', '');
  if (programId === 'xwlb') return `xwlb-${date}`;
  const hash = createHash('sha1').update(`${programId}|${episodeUrl}`).digest('hex').slice(0, 6);
  return `${programId}-${date}-${hash}`;
}

/* -------------------------------------------------------------------------- */
/* Full-text programs                                                         */
/* -------------------------------------------------------------------------- */

function programEntryMeta(programId, dateStr, url) {
  return {
    id: makeProgramKey(programId, dateStr, url),
    programId,
    programName: PROGRAM_BY_ID[programId]?.name || programId,
    channels: [...(PROGRAM_BY_ID[programId]?.channels || [])],
    date: dateStr
  };
}

async function fetchXwlbTranscript(parsed, dateStr, existingProgram, errors) {
  const program = PROGRAM_BY_ID.xwlb;
  const compactDate = dateStr.replaceAll('-', '');
  const key = `xwlb-${compactDate}`;
  const existingItems = new Map(
    (existingProgram?.items || []).map((item) => [item.url, item])
  );

  const transcriptResults = await mapLimit(parsed.items, 5, async (item, index) => {
    const previous = existingItems.get(item.url);
    if (previous?.paragraphs?.length) {
      return { ...item, paragraphs: previous.paragraphs, reused: true };
    }
    try {
      const { text } = await fetchText(item.url, { timeoutMs: 20000 });
      const paragraphs = extractTranscript(text);
      return { ...item, paragraphs };
    } catch (error) {
      if (!(error instanceof HttpError && error.status === 404)) {
        errors.push({
          programId: 'xwlb',
          url: item.url,
          message: String(error?.message || error)
        });
      }
      return { ...item, paragraphs: [] };
    }
  });

  const items = transcriptResults.map((item, index) => {
    const paragraphs = item.paragraphs || [];
    const textLength = paragraphs.join('').length;
    return {
      id: `${key}-${String(index + 1).padStart(2, '0')}`,
      order: index + 1,
      title: item.title,
      url: item.url,
      duration: item.duration,
      durationSeconds: item.durationSeconds,
      image: item.image,
      paragraphs,
      transcriptAvailable: paragraphs.length > 0,
      textLength
    };
  });

  const totalSeconds =
    parsed.fullEpisode?.durationSeconds ||
    items.reduce((sum, item) => sum + (item.durationSeconds || 0), 0);
  const totalChars = items.reduce((sum, item) => sum + item.textLength, 0);
  const full = parsed.fullEpisode;
  const entry = {
    ...programEntryMeta('xwlb', dateStr, full?.url || ''),
    id: key,
    airTime: program.airTimeDefault,
    duration: full?.duration || formatDuration(totalSeconds),
    durationSeconds: totalSeconds,
    image: full?.image || items.find((item) => item.image)?.image || '',
    episodeUrl: full?.url || '',
    episodeTitle: full?.title || `《新闻联播》 ${compactDate} 19:00`,
    subtitle: '',
    summary: items.slice(0, 3).map((item) => item.title).join('；'),
    summaryPoints: [],
    transcriptMode: 'full',
    items,
    itemCount: items.length,
    transcriptCount: items.filter((item) => item.transcriptAvailable).length,
    transcriptChars: totalChars,
    fetchedAt: new Date().toISOString()
  };
  return entry;
}

async function fetchXwlbProgram(dateStr, existingProgram, errors) {
  const compactDate = dateStr.replaceAll('-', '');
  let html;
  try {
    const result = await fetchText(`https://tv.cctv.com/lm/xwlb/day/${compactDate}.shtml`, {
      timeoutMs: 20000,
      retries: 2
    });
    html = result.text;
  } catch (error) {
    // 当天节目尚未播出时节目页为 404，这是正常情况。
    if (error instanceof HttpError && error.status === 404) return null;
    throw error;
  }
  const parsed = parseXwlbDayPage(html);
  if (!parsed.items.length && !parsed.fullEpisode) return null;
  return fetchXwlbTranscript(parsed, dateStr, existingProgram, errors);
}

async function enrichFocusInterview(episodes, dateStr, existingDay, errors) {
  const existingByUrl = new Map();
  const existingFocus = (existingDay?.programs || []).find((program) => program.programId === 'jdft');
  if (existingFocus?.items?.length) {
    existingByUrl.set(existingFocus.episodeUrl, existingFocus.items[0].paragraphs || []);
  }
  return mapLimit(episodes, 2, async (episode) => {
    let paragraphs = existingByUrl.get(episode.episodeUrl);
    if (!paragraphs?.length) {
      try {
        const { text } = await fetchText(episode.episodeUrl, { timeoutMs: 20000 });
        paragraphs = extractTranscript(text);
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 404)) {
          errors.push({
            programId: 'jdft',
            url: episode.episodeUrl,
            message: String(error?.message || error)
          });
        }
        paragraphs = [];
      }
    }
    if (!paragraphs.length) {
      return {
        ...episode,
        transcriptMode: 'outline',
        items: [],
        itemCount: 0,
        transcriptCount: 0,
        transcriptChars: 0
      };
    }
    const item = {
      id: `${episode.id}-01`,
      order: 1,
      title: '本期文字稿',
      url: episode.episodeUrl,
      duration: episode.duration,
      durationSeconds: episode.durationSeconds,
      image: episode.image,
      paragraphs,
      transcriptAvailable: true,
      textLength: paragraphs.join('').length
    };
    return {
      ...episode,
      transcriptMode: 'full',
      items: [item],
      itemCount: 1,
      transcriptCount: 1,
      transcriptChars: item.textLength
    };
  });
}

/**
 * 获取并整理某一天的全部节目。已有节目中已经提取过的文字稿会被复用。
 */
export async function buildDayData(dateStr, options = {}) {
  const existingDay = options.existingDay || null;
  const errors = [];
  const existingXwlb =
    existingDay?.programs?.find((program) => program.programId === 'xwlb') || null;

  const apiPrograms = PROGRAMS.filter((program) => program.kind === 'api');
  const xwlbTask = fetchXwlbProgram(dateStr, existingXwlb, errors).catch((error) => {
    errors.push({ programId: 'xwlb', message: String(error?.message || error) });
    return null;
  });
  const apiGroupsPromise = mapLimit(apiPrograms, 3, async (program) => {
    try {
      let episodes = await fetchProgramEpisodesWithSegments(program, dateStr);
      for (const episode of episodes) episode.id = makeProgramKey(program.id, dateStr, episode.episodeUrl);
      if (program.id === 'jdft') {
        episodes = await enrichFocusInterview(episodes, dateStr, existingDay, errors);
      }
      return episodes;
    } catch (error) {
      errors.push({ programId: program.id, message: String(error?.message || error) });
      return [];
    }
  });

  const [xwlbProgram, episodeGroups] = await Promise.all([xwlbTask, apiGroupsPromise]);
  const programs = episodeGroups.flat();
  if (xwlbProgram) programs.push(xwlbProgram);

  programs.sort((a, b) => {
    const time = String(a.airTime || '99:99').localeCompare(String(b.airTime || '99:99'));
    if (time !== 0) return time;
    const orderA = PROGRAM_BY_ID[a.programId]?.order ?? 99;
    const orderB = PROGRAM_BY_ID[b.programId]?.order ?? 99;
    if (orderA !== orderB) return orderA - orderB;
    return String(a.episodeTitle || '').localeCompare(String(b.episodeTitle || ''), 'zh-CN');
  });

  return {
    date: dateStr,
    fetchedAt: new Date().toISOString(),
    programs,
    errors
  };
}

export { PROGRAMS };
