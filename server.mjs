#!/usr/bin/env node
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import { REFRESH_INTERVAL_MS, isValidDateString, todayShanghai } from './lib/config.mjs';
import {
  ArchiveError,
  getArchiveStatus,
  getMeta,
  getOrLoadDay,
  initArchive,
  refreshRecent
} from './lib/archive.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number.parseInt(process.env.PORT || '4173', 10);
// 默认监听所有 IPv4 网卡：同一 Wi-Fi / 局域网里的手机、平板和其他电脑都能打开。
// 只想允许本机访问时，用 HOST=127.0.0.1 启动。
const HOST = process.env.HOST || '0.0.0.0';
const AUTO_REFRESH = process.env.AUTO_REFRESH !== '0';
// Render 免费 Web Service 闲置约 15 分钟会休眠。部署到 Render 后，用它自动提供的
// RENDER_EXTERNAL_URL 每隔几分钟请求一次自己的健康检查，避免免费实例闲置休眠。
// 本地运行或没有设置这个变量时不会发送任何请求。
const SELF_URL = (process.env.RENDER_EXTERNAL_URL || process.env.SELF_URL || '').replace(/\/+$/, '');
const SELF_PING_INTERVAL_MS = Math.max(
  1000,
  Number.parseInt(process.env.SELF_PING_INTERVAL_MS || '', 10) || 9 * 60 * 1000
);
const gzip = promisify(zlib.gzip);

function getAccessUrls() {
  if (HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1') {
    return [`http://${HOST === '::1' ? '[::1]' : HOST}:${PORT}`];
  }
  if (HOST !== '0.0.0.0' && HOST !== '::') {
    return [`http://${HOST}:${PORT}`];
  }
  const urls = [`http://127.0.0.1:${PORT}`];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${PORT}`);
      }
    }
  }
  return [...new Set(urls)];
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

let refreshTimer = null;
let selfPingTimer = null;
let lastManualRefreshAt = 0;
let pendingDayLoads = 0;
const MAX_PENDING_DAY_LOADS = 2;

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "img-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "font-src 'self'",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; ')
  );
}

async function sendBody(req, res, status, body, contentType, cacheControl = 'no-cache') {
  const source = Buffer.isBuffer(body) ? body : Buffer.from(body);
  let payload = source;
  if (
    source.length > 1024 &&
    req.method !== 'HEAD' &&
    /\bgzip\b/i.test(req.headers['accept-encoding'] || '') &&
    /^(?:text\/|application\/(?:json|manifest\+json))/.test(contentType)
  ) {
    payload = await gzip(source, { level: 6 });
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
    'Content-Length': payload.length
  });
  res.end(req.method === 'HEAD' ? undefined : payload);
}

function sendJson(req, res, status, value, cacheControl = 'no-store') {
  return sendBody(req, res, status, JSON.stringify(value), 'application/json; charset=utf-8', cacheControl);
}

function methodNotAllowed(req, res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  return sendJson(req, res, 405, { ok: false, error: '请求方法不被允许。' });
}

function jsonDuration(meta) {
  return {
    days: meta.totals.days,
    programs: meta.totals.programs,
    transcripts: meta.totals.transcripts,
    range: [meta.earliestDate, meta.latestDate]
  };
}

async function handleApi(req, res, url) {
  if (url.pathname === '/api/meta') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(req, res, ['GET', 'HEAD']);
    return sendJson(req, res, 200, { ok: true, meta: getMeta() });
  }

  if (url.pathname === '/api/day') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(req, res, ['GET', 'HEAD']);
    const date = url.searchParams.get('date') || '';
    if (!isValidDateString(date)) {
      return sendJson(req, res, 400, { ok: false, code: 'BAD_DATE', error: '日期格式应为 YYYY-MM-DD。' });
    }
    const cached = Boolean(getMeta().dates[date]);
    if (!cached) {
      // 公网访问时，未存档日期的首次调取最耗时；同时最多放行两个，避免被并行刷日期拖慢整站。
      if (pendingDayLoads >= MAX_PENDING_DAY_LOADS) {
        res.setHeader('Retry-After', '5');
        return sendJson(req, res, 429, {
          ok: false,
          error: '当前正在调取的历史日期较多，请稍等几秒再试。'
        });
      }
      pendingDayLoads += 1;
    }
    try {
      const day = await getOrLoadDay(date);
      return sendJson(req, res, 200, { ok: true, day, meta: getMeta() });
    } catch (error) {
      if (error instanceof ArchiveError) {
        const status = error.code === 'OUT_OF_RANGE' ? 400 : error.code === 'NO_CONTENT' ? 404 : 409;
        return sendJson(req, res, status, { ok: false, code: error.code, error: error.message });
      }
      console.error('[day]', date, error);
      return sendJson(req, res, 502, {
        ok: false,
        error: `暂时无法载入 ${date} 的节目。${String(error?.message || error)}`
      });
    } finally {
      if (!cached) pendingDayLoads -= 1;
    }
  }

  if (url.pathname === '/api/refresh') {
    if (req.method !== 'POST') return methodNotAllowed(req, res, ['POST']);
    const now = Date.now();
    if (now - lastManualRefreshAt < 30_000) {
      res.setHeader('Retry-After', '30');
      return sendJson(req, res, 429, { ok: false, error: '刚刚已检查过更新，请稍候再试。', meta: getMeta() });
    }
    lastManualRefreshAt = now;
    try {
      const result = await refreshRecent();
      return sendJson(req, res, 200, { ok: true, meta: result.meta, errors: result.errors });
    } catch (error) {
      console.error('[refresh]', error);
      return sendJson(req, res, 502, {
        ok: false,
        error: `更新失败：${String(error?.message || error)}`,
        meta: getMeta()
      });
    }
  }

  if (url.pathname === '/api/health') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return methodNotAllowed(req, res, ['GET', 'HEAD']);
    const meta = getMeta();
    return sendJson(req, res, 200, {
      ok: true,
      today: todayShanghai(),
      ...getArchiveStatus(),
      accessUrls: getAccessUrls(),
      summary: jsonDuration(meta)
    });
  }

  return sendJson(req, res, 404, { ok: false, error: '接口不存在。' });
}

function safePublicPath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  if (decoded === '/') decoded = '/index.html';
  const absolute = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (absolute !== PUBLIC_DIR && !absolute.startsWith(`${PUBLIC_DIR}${path.sep}`)) return null;
  return absolute;
}

async function handleStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }
  const filePath = safePublicPath(url.pathname);
  if (!filePath) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  let data;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw Object.assign(new Error('not a file'), { code: 'ENOENT' });
    data = await fs.readFile(filePath);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>404</title><body style="font-family:sans-serif;padding:48px"><h1>404</h1><p>这里没有你要找的页面。</p><p><a href="/">返回央视每日新闻文字版</a></p></body></html>'
    );
    return;
  }
  const extension = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[extension] || 'application/octet-stream';
  const cacheControl = extension === '.html' ? 'no-cache' : 'public, max-age=300';
  await sendBody(req, res, 200, data, contentType, cacheControl);
}

async function requestListener(req, res) {
  setSecurityHeaders(res);
  const startedAt = Date.now();
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await handleStatic(req, res, url);
  } catch (error) {
    console.error('[request]', req.method, req.url, error);
    if (!res.headersSent) {
      await sendJson(req, res, 500, { ok: false, error: '服务器内部错误。' });
    } else {
      res.end();
    }
  }

  if (url.pathname.startsWith('/api/')) {
    console.log(`${req.method} ${url.pathname}${url.search} → ${res.statusCode} (${Date.now() - startedAt}ms)`);
  }
}

function scheduleAutoRefresh() {
  if (!AUTO_REFRESH) return;
  const run = () =>
    refreshRecent()
      .then((result) => {
        const meta = result.meta;
        console.log(
          `[refresh] ${meta.latestCompleteDate} 为最新完整一期 · 已存档 ${meta.totals.days} 天 · ${meta.totals.transcripts} 篇全文${result.errors.length ? ` · ${result.errors.length} 条提示` : ''}`
        );
      })
      .catch((error) => console.error('[auto-refresh]', String(error?.message || error)));
  setTimeout(run, 1200).unref?.();
  refreshTimer = setInterval(run, REFRESH_INTERVAL_MS);
  refreshTimer.unref?.();
}

function scheduleSelfPing() {
  if (!SELF_URL) return;
  const ping = () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    fetch(`${SELF_URL}/api/health`, {
      headers: { 'user-agent': 'cctv-daily-self-ping' },
      signal: controller.signal
    })
      .then((response) => {
        if (!response.ok) console.log(`[self-ping] HTTP ${response.status}`);
      })
      .catch((error) => console.log('[self-ping]', String(error?.message || error)))
      .finally(() => clearTimeout(timeout));
  };
  const firstPing = setTimeout(ping, Math.min(60_000, SELF_PING_INTERVAL_MS));
  firstPing.unref?.();
  selfPingTimer = setInterval(ping, SELF_PING_INTERVAL_MS);
  selfPingTimer.unref?.();
  const intervalLabel = SELF_PING_INTERVAL_MS < 60_000
    ? `${SELF_PING_INTERVAL_MS / 1000} 秒`
    : `${Math.round(SELF_PING_INTERVAL_MS / 60_000)} 分钟`;
  console.log(`[self-ping] 每 ${intervalLabel}访问 ${SELF_URL}/api/health`);
}

const server = http.createServer(requestListener);

async function main() {
  await initArchive();
  const meta = getMeta();
  console.log(
    `[archive] 已载入 ${meta.totals.days} 天存档 · ${meta.totals.programs} 档节目 · ${meta.totals.transcripts} 篇全文文字稿`
  );
  console.log(`[archive] 最新完整一期：${meta.latestCompleteDate || '暂无'}`);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });
  const accessUrls = getAccessUrls();
  console.log('\n央视每日新闻文字版');
  console.log(`本机访问：${accessUrls[0]}`);
  for (const url of accessUrls.slice(1)) {
    console.log(`同一局域网：${url}  （手机 / 平板打开这个地址）`);
  }
  if (HOST === '0.0.0.0' && accessUrls.length === 1) {
    console.log('没有检测到局域网 IPv4 地址，请检查网络连接。');
  }
  console.log('');
  scheduleAutoRefresh();
  scheduleSelfPing();
}

main().catch((error) => {
  console.error(String(error?.stack || error));
  process.exitCode = 1;
});

function shutdown() {
  if (refreshTimer) clearInterval(refreshTimer);
  if (selfPingTimer) clearInterval(selfPingTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
