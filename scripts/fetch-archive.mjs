#!/usr/bin/env node
import {
  ensureDay,
  getMeta,
  initArchive,
  preloadDays,
  refreshRecent
} from '../lib/archive.mjs';
import { ARCHIVE_START, todayShanghai } from '../lib/config.mjs';

function readOption(name) {
  const withEquals = process.argv.find((argument) => argument.startsWith(`--${name}=`));
  if (withEquals) return withEquals.slice(name.length + 3);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0) return process.argv[index + 1] || '';
  return '';
}

function printMeta(meta) {
  console.log(`已存档 ${meta.totals.days} 天，共 ${meta.totals.programs} 档节目、${meta.totals.transcripts} 篇全文文字稿`);
  console.log(`存档范围：${meta.earliestDate || '—'} → ${meta.latestDate || '—'}`);
  console.log(`最新完整一期：${meta.latestCompleteDate || '—'}（《新闻联播》文字稿已上线）`);
  const recent = Object.values(meta.dates)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 3);
  for (const day of recent) {
    console.log(
      `  ${day.date}：${day.programCount} 档节目，${day.transcriptCount} 篇全文${day.complete ? '' : '（新闻联播待更新）'}`
    );
  }
  if (meta.lastRefreshError) console.log(`最近一次更新提示：${meta.lastRefreshError}`);
}

const force = process.argv.includes('--force');
const date = readOption('date');
const daysOption = readOption('days');

try {
  await initArchive();

  if (date) {
    const day = await ensureDay(date, { force });
    console.log(
      `${day.date}：${day.programs.length} 档节目，${day.programs.reduce((sum, program) => sum + (program.transcriptCount || 0), 0)} 篇全文文字稿，${day.errors.length} 个抓取提示`
    );
    printMeta(getMeta());
  } else if (daysOption) {
    const days = Number.parseInt(daysOption, 10);
    if (!Number.isInteger(days) || days < 1 || days > 400) {
      throw new Error('--days 需要是 1 到 400 之间的整数');
    }
    console.log(`开始回填最近 ${days} 天（含今天 ${todayShanghai()}）…`);
    const result = await preloadDays(days, { force, concurrency: 2 });
    const succeeded = result.outcomes.filter((outcome) => outcome.ok).length;
    const failed = result.outcomes.filter((outcome) => outcome.ok === false);
    console.log(`完成：${succeeded} 天成功，${failed.length} 天失败。`);
    for (const failure of failed.slice(0, 10)) console.log(`  ${failure.date}：${failure.error}`);
    if (failed.length) process.exitCode = 1;
    printMeta(result.meta);
  } else {
    const result = await refreshRecent();
    for (const error of result.errors) console.log(`  ${error}`);
    printMeta(result.meta);
  }
  console.log(`可回查范围：${ARCHIVE_START} → ${todayShanghai()}`);
} catch (error) {
  console.error(`操作失败：${String(error?.message || error)}`);
  process.exitCode = 1;
}
