import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARCHIVE_START,
  CHANNELS,
  PROGRAMS,
  RECENT_DAYS,
  addDays,
  isValidDateString,
  todayShanghai
} from './config.mjs';
import { buildDayData, mapLimit } from './cctv.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE_DIR = path.join(ROOT, 'data', 'archive');
const INDEX_FILE = path.join(ARCHIVE_DIR, 'index.json');
const DAY_FILE_PATTERN = /^(\d{4}-\d{2}-\d{2})\.json$/;
const MAX_DAY_CACHE = 18;

/** @type {{version:number, updatedAt:string|null, days:Record<string, any>}} */
let index = { version: 2, updatedAt: null, days: {} };
const dayCache = new Map();
const loadingDays = new Map();
let refreshPromise = null;
let lastRefreshAt = null;
let lastRefreshError = null;

export class ArchiveError extends Error {
  constructor(message, code = 'ARCHIVE_ERROR') {
    super(message);
    this.name = 'ArchiveError';
    this.code = code;
  }
}

function dayFilePath(dateStr) {
  return path.join(ARCHIVE_DIR, `${dateStr}.json`);
}

function summarizeDay(day) {
  const programs = Array.isArray(day.programs) ? day.programs : [];
  const xwlb = programs.find((program) => program.programId === 'xwlb') || null;
  const channelCounts = Object.fromEntries(CHANNELS.map((channel) => [channel.id, 0]));
  for (const program of programs) {
    for (const channel of program.channels || []) {
      if (channel in channelCounts) channelCounts[channel] += 1;
    }
  }

  const fullPrograms = programs.filter((program) => program.transcriptMode === 'full');
  const outlinePrograms = programs.filter((program) => program.transcriptMode === 'outline');
  const transcriptCount = fullPrograms.reduce(
    (sum, program) =>
      sum +
      (program.transcriptCount ??
        (program.items || []).filter((item) => item.transcriptAvailable).length),
    0
  );
  const outlinePoints = outlinePrograms.reduce(
    (sum, program) => sum + (program.summaryPoints?.length || 0),
    0
  );
  const outlineSegments = outlinePrograms.reduce(
    (sum, program) => sum + (program.segmentCount ?? program.segments?.length ?? 0),
    0
  );

  return {
    date: day.date,
    fetchedAt: day.fetchedAt,
    programCount: programs.length,
    fullProgramCount: fullPrograms.length,
    outlineProgramCount: outlinePrograms.length,
    transcriptCount,
    outlinePointCount: outlinePoints,
    outlineSegmentCount: outlineSegments,
    transcriptChars: programs.reduce((sum, program) => sum + (program.transcriptChars || 0), 0),
    hasXwlb: Boolean(xwlb),
    xwlbItemCount: xwlb?.itemCount || 0,
    xwlbTranscriptCount: xwlb?.transcriptCount ?? 0,
    complete: Boolean(xwlb?.transcriptCount > 0),
    channelCounts,
    errorCount: day.errors?.length || 0
  };
}

function sortDateList(dates) {
  return [...dates].sort((a, b) => b.localeCompare(a));
}

async function writeJsonAtomic(filePath, value) {
  const temporary = `${filePath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value), 'utf8');
  await fs.rename(temporary, filePath);
}

async function writeIndex() {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  index.version = 2;
  index.updatedAt = new Date().toISOString();
  await writeJsonAtomic(INDEX_FILE, index);
}

async function rebuildIndexFromFiles() {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  const files = await fs.readdir(ARCHIVE_DIR);
  const days = {};
  for (const fileName of files) {
    if (!DAY_FILE_PATTERN.test(fileName)) continue;
    try {
      const text = await fs.readFile(path.join(ARCHIVE_DIR, fileName), 'utf8');
      const day = JSON.parse(text);
      if (day?.date && Array.isArray(day.programs)) days[day.date] = summarizeDay(day);
    } catch {
      // 单个损坏的文件不会影响其它日期的阅读。
    }
  }
  index = { version: 2, updatedAt: new Date().toISOString(), days };
  await writeIndex();
}

export async function initArchive() {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  const files = await fs.readdir(ARCHIVE_DIR);
  const fileDates = sortDateList(
    files.map((fileName) => fileName.match(DAY_FILE_PATTERN)?.[1]).filter(Boolean)
  );

  let stored = null;
  try {
    stored = JSON.parse(await fs.readFile(INDEX_FILE, 'utf8'));
  } catch {
    stored = null;
  }

  const storedDates = stored?.days ? sortDateList(Object.keys(stored.days)) : [];
  const matches =
    stored?.version === 2 &&
    fileDates.length === storedDates.length &&
    fileDates.every((date, position) => date === storedDates[position]);

  if (matches) {
    index = stored;
  } else {
    await rebuildIndexFromFiles();
  }
  return getMeta();
}

function computeMeta(now = new Date()) {
  const dateList = sortDateList(Object.keys(index.days));
  const latestDate = dateList[0] || null;
  const latestCompleteDate =
    dateList.find((date) => index.days[date]?.complete) || latestDate;
  const earliestDate = dateList.at(-1) || null;
  const values = Object.values(index.days);

  return {
    archiveStart: ARCHIVE_START,
    today: todayShanghai(now),
    latestDate,
    latestCompleteDate,
    earliestDate,
    dateList,
    dates: index.days,
    channels: CHANNELS,
    programs: PROGRAMS,
    totals: {
      days: dateList.length,
      programs: values.reduce((sum, day) => sum + day.programCount, 0),
      transcripts: values.reduce((sum, day) => sum + day.transcriptCount, 0),
      transcriptChars: values.reduce((sum, day) => sum + day.transcriptChars, 0),
      outlinePoints: values.reduce((sum, day) => sum + day.outlinePointCount, 0),
      outlineSegments: values.reduce((sum, day) => sum + (day.outlineSegmentCount || 0), 0)
    },
    indexUpdatedAt: index.updatedAt,
    updatedAt: latestDate ? index.days[latestDate].fetchedAt : null,
    lastRefreshAt,
    lastRefreshError,
    recentDays: RECENT_DAYS
  };
}

export function getMeta() {
  return computeMeta();
}

function isInArchiveRange(dateStr, now = new Date()) {
  return (
    isValidDateString(dateStr) &&
    dateStr >= ARCHIVE_START &&
    dateStr <= todayShanghai(now)
  );
}

function rememberDay(day) {
  dayCache.set(day.date, day);
  if (dayCache.size > MAX_DAY_CACHE) {
    const oldest = dayCache.keys().next().value;
    if (oldest !== undefined) dayCache.delete(oldest);
  }
}

export async function readStoredDay(dateStr) {
  if (dayCache.has(dateStr)) {
    const cached = dayCache.get(dateStr);
    dayCache.delete(dateStr);
    dayCache.set(dateStr, cached);
    return cached;
  }
  try {
    const text = await fs.readFile(dayFilePath(dateStr), 'utf8');
    const day = JSON.parse(text);
    if (!day || day.date !== dateStr || !Array.isArray(day.programs)) return null;
    rememberDay(day);
    return day;
  } catch {
    return null;
  }
}

async function persistDay(day) {
  await fs.mkdir(ARCHIVE_DIR, { recursive: true });
  await writeJsonAtomic(dayFilePath(day.date), day);
  rememberDay(day);
  index.days[day.date] = summarizeDay(day);
  await writeIndex();
}

function groupProgramsByType(programs = []) {
  const groups = new Map();
  for (const program of programs) {
    if (!groups.has(program.programId)) groups.set(program.programId, []);
    groups.get(program.programId).push(program);
  }
  return groups;
}

function groupTranscriptCount(group) {
  return group.reduce(
    (sum, program) =>
      sum +
      (program.transcriptCount ??
        (program.items || []).filter((item) => item.transcriptAvailable).length),
    0
  );
}

function groupSegmentCount(group) {
  return group.reduce(
    (sum, program) => sum + (program.segmentCount ?? program.segments?.length ?? 0),
    0
  );
}

function comparePrograms(a, b) {
  const time = String(a.airTime || '99:99').localeCompare(String(b.airTime || '99:99'));
  if (time !== 0) return time;
  return String(a.id).localeCompare(String(b.id));
}

/**
 * 某次请求失败时，保留上次已经成功抓到的同节目数据，避免因限流让存档“缩水”。
 */
function mergeWithExisting(existingDay, nextDay) {
  if (!existingDay?.programs?.length) return nextDay;
  const existingGroups = groupProgramsByType(existingDay.programs);
  const nextGroups = groupProgramsByType(nextDay.programs);
  const programIds = new Set([...existingGroups.keys(), ...nextGroups.keys()]);
  const programs = [];

  for (const programId of programIds) {
    const previous = existingGroups.get(programId) || [];
    const incoming = nextGroups.get(programId) || [];
    if (!previous.length) {
      programs.push(...incoming);
      continue;
    }
    if (!incoming.length) {
      programs.push(...previous);
      continue;
    }
    const previousTranscripts = groupTranscriptCount(previous);
    const incomingTranscripts = groupTranscriptCount(incoming);
    const keepIncoming =
      incoming.length !== previous.length
        ? incoming.length > previous.length
        : incomingTranscripts !== previousTranscripts
          ? incomingTranscripts > previousTranscripts
          : groupSegmentCount(incoming) >= groupSegmentCount(previous);
    programs.push(...(keepIncoming ? incoming : previous));
  }

  programs.sort(comparePrograms);
  return { ...nextDay, programs };
}

/**
 * 抓取某一天的节目；如果已经存档则直接返回。不会自动抓取更早的历史日期。
 */
export async function ensureDay(dateStr, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  if (!isInArchiveRange(dateStr, now)) {
    throw new ArchiveError(
      `日期超出可回查范围（${ARCHIVE_START} 至 ${todayShanghai(now)}）。`,
      'OUT_OF_RANGE'
    );
  }
  const force = Boolean(options.force);
  if (!force && index.days[dateStr]) {
    const existing = await readStoredDay(dateStr);
    if (existing) return existing;
  }
  if (loadingDays.has(dateStr)) return loadingDays.get(dateStr);

  const promise = (async () => {
    const existingDay = (await readStoredDay(dateStr)) || null;
    let day = await buildDayData(dateStr, { existingDay, now });
    day = mergeWithExisting(existingDay, day);
    if (!day.programs.length) {
      throw new ArchiveError(
        `央视网暂未提供 ${dateStr} 的节目文字资料。${day.errors?.length ? day.errors[0].message : ''}`,
        'NO_CONTENT'
      );
    }
    day.date = dateStr;
    day.updatedAt = new Date().toISOString();
    day.fetchedAt = day.fetchedAt || new Date().toISOString();
    await persistDay(day);
    return day;
  })();

  loadingDays.set(dateStr, promise);
  try {
    return await promise;
  } finally {
    loadingDays.delete(dateStr);
  }
}

/**
 * 页面请求 /api/day 时使用：已存档直接返回；历史日期按需从央视网调取一次并入库。
 */
export async function getOrLoadDay(dateStr, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  if (!isInArchiveRange(dateStr, now)) {
    throw new ArchiveError(
      `日期超出可回查范围（${ARCHIVE_START} 至 ${todayShanghai(now)}）。`,
      'OUT_OF_RANGE'
    );
  }
  const stored = await readStoredDay(dateStr);
  if (stored) return stored;
  return ensureDay(dateStr, options);
}

/**
 * 刷新最近日期和缺失的近期存档。
 * 对于今日首次抓取会复用已有文字稿，避免重复下载长正文。
 */
export async function refreshRecent(options = {}) {
  if (refreshPromise) return refreshPromise;
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const today = todayShanghai(now);
  lastRefreshAt = new Date().toISOString();

  refreshPromise = (async () => {
    const errors = [];
    const targets = new Set([today]);
    for (let offset = 1; offset <= 3; offset += 1) {
      const date = addDays(today, -offset);
      if (date < ARCHIVE_START) continue;
      const summary = index.days[date];
      if (!summary || !summary.complete) targets.add(date);
    }
    // 跨天停机后补回最近缺失的日期（最多一周）。
    const recentMissing = [];
    for (let offset = 0; offset <= 6; offset += 1) {
      const date = addDays(today, -offset);
      if (date < ARCHIVE_START) continue;
      if (!index.days[date] || (index.days[date].errorCount || 0) > 0) recentMissing.push(date);
    }
    for (const date of recentMissing) targets.add(date);

    for (const date of [...targets].sort().reverse()) {
      try {
        await ensureDay(date, { force: true, now });
      } catch (error) {
        if (error?.code !== 'NO_CONTENT') {
          errors.push(`${date}: ${String(error?.message || error)}`);
        }
      }
    }
    lastRefreshError = errors.length ? errors.join('；') : null;
    return { meta: computeMeta(now), errors };
  })();

  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

/**
 * 首次部署或手动回填时使用。date 升序处理，默认抓取最近 days 天（含今天）。
 */
export async function preloadDays(days = RECENT_DAYS, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const today = todayShanghai(now);
  const concurrency = options.concurrency || 2;
  const dates = [];
  if (options.startDate) {
    for (let offset = 0; offset < days; offset += 1) dates.push(addDays(options.startDate, offset));
  } else {
    for (let offset = Math.max(0, days - 1); offset >= 0; offset -= 1) {
      dates.push(addDays(today, -offset));
    }
  }
  const outcomes = await mapLimit(dates, concurrency, async (date) => {
    if (date < ARCHIVE_START || date > today) return { date, skipped: true };
    try {
      await ensureDay(date, { force: Boolean(options.force), now });
      return { date, ok: true };
    } catch (error) {
      return { date, ok: false, error: String(error?.message || error) };
    }
  });
  return { outcomes, meta: computeMeta(now) };
}

export async function getStoredDaySummary(dateStr) {
  return index.days[dateStr] || null;
}

export function getArchiveStatus() {
  return {
    days: Object.keys(index.days).length,
    latestDate: getMeta().latestDate,
    latestCompleteDate: getMeta().latestCompleteDate,
    refreshing: Boolean(refreshPromise),
    loadingDates: [...loadingDays.keys()],
    lastRefreshAt,
    lastRefreshError
  };
}

export { ARCHIVE_START };
