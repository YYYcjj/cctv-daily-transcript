import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  briefToPoints,
  cleanClipTitle,
  cleanCctvTitle,
  decodeEntities,
  extractProgramSubtitle,
  extractTranscript,
  formatDuration,
  groupProgramSegments,
  makeProgramKey,
  normalizeUrl,
  parseDuration,
  parseJsonpPayload,
  parseXwlbDayPage
} from '../lib/cctv.mjs';

test('decodeEntities handles named and numeric entities', () => {
  assert.equal(decodeEntities('A &amp; B &ldquo;新闻&rdquo; &nbsp; &#39; &#x4e2d;'), 'A & B “新闻”   \' 中');
  assert.equal(decodeEntities('&not-a-real-entity;'), '&not-a-real-entity;');
});

test('cleanCctvTitle removes video markers and full-version prefixes', () => {
  assert.equal(cleanCctvTitle('[视频] 习近平对甘肃白银市会宁县5.8级地震作出重要指示'), '习近平对甘肃白银市会宁县5.8级地震作出重要指示');
  assert.equal(cleanCctvTitle('<em>完整版</em> 《新闻联播》 20261214 19:00'), '《新闻联播》 20261214 19:00');
  assert.equal(cleanCctvTitle('【视频】焦点访谈：三十而砺 翼击长空'), '焦点访谈：三十而砺 翼击长空');
  assert.equal(cleanCctvTitle('  视频： 新闻30分　　'), '新闻30分');
});

test('cleanClipTitle removes the programme tag but keeps in-story brackets', () => {
  assert.equal(
    cleanClipTitle('[新闻30分]习近平会见德国总理', '新闻30分'),
    '习近平会见德国总理'
  );
  assert.equal(
    cleanClipTitle('[朝闻天下]全球网络安全事件频发 美国网站遭攻击', '朝闻天下'),
    '全球网络安全事件频发 美国网站遭攻击'
  );
  assert.equal(
    cleanClipTitle('【感知中国活力】中国“入世”25年', '晚间新闻'),
    '【感知中国活力】中国“入世”25年'
  );
  assert.equal(cleanClipTitle('《新闻1+1》会宁5.8级地震', '新闻1+1'), '会宁5.8级地震');
});

test('normalizeUrl upgrades http, resolves protocol-relative URLs and rejects junk', () => {
  assert.equal(
    normalizeUrl('//p1.img.cctvpic.com/photo.jpg'),
    'https://p1.img.cctvpic.com/photo.jpg'
  );
  assert.equal(
    normalizeUrl('http://tv.cctv.com/2026/12/14/VIDEabc.shtml'),
    'https://tv.cctv.com/2026/12/14/VIDEabc.shtml'
  );
  assert.equal(normalizeUrl(' /path/video.shtml ', 'https://tv.cctv.com/'), 'https://tv.cctv.com/path/video.shtml');
  assert.equal(normalizeUrl(''), '');
  assert.equal(normalizeUrl('http://[bad'), '');
});

test('duration helpers parse and format lengths', () => {
  assert.equal(parseDuration('00:30:00'), 1800);
  assert.equal(parseDuration('01:02:03'), 3723);
  assert.equal(parseDuration('12:34'), 754);
  assert.equal(parseDuration('时长未知'), 0);
  assert.equal(formatDuration(1800), '00:30:00');
  assert.equal(formatDuration(3723), '01:02:03');
  assert.equal(formatDuration(0), '00:00:00');
});

test('parseXwlbDayPage keeps broadcast order and separates the full episode (modern layout)', () => {
  const html = `
    <html><body><ul class="list">
      <li>
        <a href="https://tv.cctv.com/2026/12/14/VIDEfull20261214.shtml" title="《新闻联播》 20261214 19:00">
          <img src="//p1.img.cctvpic.com/full.jpg">
        </a>
        <div><a href="https://tv.cctv.com/2026/12/14/VIDEfull20261214.shtml">《新闻联播》 20261214 19:00</a><span>00:30:00</span></div>
      </li>
      <li>
        <a href="https://tv.cctv.com/2026/12/14/VIDEseg001.shtml" title="[视频]习近平对甘肃白银市会宁县5.8级地震作出重要指示">
          <img src="//p1.img.cctvpic.com/seg1.jpg">
        </a>
        <span>00:01:57</span>
      </li>
      <li>
        <a href="https://tv.cctv.com/2026/12/14/VIDEseg002.shtml" title="[视频]习近平抵达迈阿密出席二十国集团领导人第二十一次峰会">习近平抵达迈阿密出席二十国集团领导人第二十一次峰会</a>
        <span>00:01:09</span>
      </li>
      <li><span>没有视频链接的导航内容</span></li>
      <li><a href="https://tv.cctv.com/2026/12/14/VIDEseg001.shtml" title="[视频]重复条目"></a></li>
    </ul></body></html>
  `;
  const parsed = parseXwlbDayPage(html);
  assert.equal(parsed.fullEpisode.title, '《新闻联播》 20261214 19:00');
  assert.equal(parsed.fullEpisode.url, 'https://tv.cctv.com/2026/12/14/VIDEfull20261214.shtml');
  assert.equal(parsed.fullEpisode.duration, '00:30:00');
  assert.equal(parsed.fullEpisode.durationSeconds, 1800);
  assert.equal(parsed.fullEpisode.image, 'https://p1.img.cctvpic.com/full.jpg');
  assert.equal(parsed.items.length, 2);
  assert.deepEqual(
    parsed.items.map((item) => item.title),
    ['习近平对甘肃白银市会宁县5.8级地震作出重要指示', '习近平抵达迈阿密出席二十国集团领导人第二十一次峰会']
  );
  assert.equal(parsed.items[0].duration, '00:01:57');
  assert.equal(parsed.items[0].durationSeconds, 117);
  assert.equal(parsed.items[0].image, 'https://p1.img.cctvpic.com/seg1.jpg');
  assert.equal(parsed.items[1].durationSeconds, 69);
  assert.equal(parsed.items[1].image, '');
});

test('parseXwlbDayPage supports older pages with the full episode last', () => {
  const html = `
    <ul>
      <li><a href="https://tv.cctv.com/2016/07/01/VIDEsegA.shtml">[视频]庆祝中国共产党成立95周年大会在京隆重举行</a><span>00:20:00</span></li>
      <li><a href="https://tv.cctv.com/2016/07/01/VIDEsegB.shtml">[视频]习近平发表重要讲话</a><span>00:05:20</span></li>
      <li><a href="https://tv.cctv.com/2016/07/01/VIDEfull.shtml">《新闻联播》 20160701 19:00</a><span>00:30:00</span></li>
    </ul>
  `;
  const parsed = parseXwlbDayPage(html);
  assert.equal(parsed.fullEpisode.url, 'https://tv.cctv.com/2016/07/01/VIDEfull.shtml');
  assert.deepEqual(
    parsed.items.map((item) => item.title),
    ['庆祝中国共产党成立95周年大会在京隆重举行', '习近平发表重要讲话']
  );
  assert.equal(parsed.items[0].durationSeconds, 1200);
  assert.equal(parseXwlbDayPage('<html><body>暂无节目</body></html>').items.length, 0);
});

test('extractTranscript reads #content_area and drops editor boilerplate', () => {
  const html = `
    <html><head><script>const decoy = '<p>不应读取的脚本文字</p>';</script></head>
    <body><div class="wrap">
      <div id="content_area" class="text">
        <p>央视网消息（新闻联播）：12月14日5时13分许，甘肃白银市会宁县发生5.8级地震，造成重大人员伤亡。</p>
        <p>地震发生后，党中央、国务院高度重视。正在美国出席二十国集团领导人峰会的中国国家主席习近平作出重要指示。</p>
        <p>责任编辑：张三</p>
        <p>扫一扫分享到朋友圈</p>
        <div class="share"><p>更多精彩，请关注央视网。</p></div>
      </div>
    </div></body></html>
  `;
  const paragraphs = extractTranscript(html);
  assert.equal(paragraphs.length, 2);
  assert.match(paragraphs[0], /^央视网消息（新闻联播）/);
  assert.match(paragraphs[1], /高度重视/);
  assert.ok(!paragraphs.join('').includes('不应读取'));
  assert.ok(!paragraphs.join('').includes('责任编辑'));
});

test('extractTranscript supports older .cnt_bd pages and picks the text container', () => {
  const html = `
    <html><body>
      <div class="cnt_bd"><p>责任编辑：李四</p></div>
      <div class="cnt_bd">
        <p>央视网消息：今天，2022年元旦假期第一天，全国铁路预计发送旅客一千一百万人次。</p>
        <p>各地在做好疫情防控的同时，保障旅客安全有序出行。</p>
      </div>
      <div class="page_nr">1</div>
    </body></html>
  `;
  const paragraphs = extractTranscript(html);
  assert.equal(paragraphs.length, 2);
  assert.match(paragraphs[0], /^央视网消息/);
  assert.match(paragraphs[1], /疫情防控/);
});

test('briefToPoints splits CCTV programme briefs into ordered points', () => {
  const points = briefToPoints(
    '本期节目主要内容：\r\n 1. 第一项内容；2. 第二项内容。\n（《新闻1+1》 20261214 21:30）',
    '新闻1+1'
  );
  assert.deepEqual(points, ['第一项内容', '第二项内容']);
  assert.deepEqual(briefToPoints('（1）甲新闻；（2）乙新闻'), ['甲新闻', '乙新闻']);
  assert.deepEqual(briefToPoints('只有一条内容。'), ['只有一条内容']);
  assert.deepEqual(briefToPoints(''), []);
});

test('extractProgramSubtitle strips programme name, date and clock', () => {
  assert.equal(
    extractProgramSubtitle({ name: '新闻1+1' }, '《新闻1+1》 20261214 21:30 会宁5.8级地震，救援安置进行时'),
    '会宁5.8级地震，救援安置进行时'
  );
  assert.equal(
    extractProgramSubtitle({ name: '焦点访谈' }, '《焦点访谈》 20261213 19:38 三十而砺 翼击长空'),
    '三十而砺 翼击长空'
  );
  assert.equal(extractProgramSubtitle({ name: '新闻联播' }, '[视频]《新闻联播》 20261214 19:00'), '');
});

test('parseJsonpPayload extracts the payload object', () => {
  const payload = parseJsonpPayload('cb({"data":{"total":1,"list":[{"title":"新闻联播"}]}});');
  assert.equal(payload.data.total, 1);
  assert.equal(payload.data.list[0].title, '新闻联播');
  assert.throws(() => parseJsonpPayload('not json'), /JSONP/);
});

test('makeProgramKey is stable and matches the archive naming convention', () => {
  assert.equal(makeProgramKey('xwlb', '2026-12-14', 'https://tv.cctv.com/x.shtml'), 'xwlb-20261214');
  const url = 'https://tv.cctv.com/2026/12/14/VIDEabc123.shtml';
  const expectedHash = createHash('sha1').update(`jdft|${url}`).digest('hex').slice(0, 6);
  assert.equal(makeProgramKey('jdft', '2026-12-14', url), `jdft-20261214-${expectedHash}`);
  assert.equal(makeProgramKey('jdft', '2026-12-14', url), makeProgramKey('jdft', '2026-12-14', url));
});

test('groupProgramSegments keeps episodes and official clips in sorted order', () => {
  const program = { id: 'zwtx', name: '朝闻天下', channels: ['cctv13'], mode: 'outline' };
  const row = (mode, title, url, time = '2026-12-14 06:00:00', length = '00:01:00', brief = '') => ({
    mode,
    title,
    url,
    time,
    length,
    brief,
    image: 'https://img.example/cover.jpg'
  });
  const rows = [
    row(1, '[朝闻天下]提前出现的一条', 'https://tv.cctv.com/2026/12/14/VIDElead.shtml', '2026-12-14 07:00:00', '00:00:40', '提前出现的一条。'),
    row(0, '《朝闻天下》 20261214 06:00', 'https://tv.cctv.com/2026/12/14/VIDEfullA.shtml', '2026-12-14 06:00:00', '00:50:00', '本期节目主要内容：甲；乙'),
    row(1, '[朝闻天下]第一条新闻', 'https://tv.cctv.com/2026/12/14/VIDEclip1.shtml', '2026-12-14 06:00:00', '00:01:05', '第一条新闻的简要说明。'),
    row(1, '[朝闻天下]第二条新闻', 'https://tv.cctv.com/2026/12/14/VIDEclip2.shtml', '2026-12-14 06:00:00', '00:00:50', '第二条新闻的简要说明。'),
    row(0, '《朝闻天下》 20261214 07:00', 'https://tv.cctv.com/2026/12/14/VIDEfullB.shtml', '2026-12-14 07:00:00', '00:53:00', '本期节目主要内容：丙；丁'),
    row(1, '[朝闻天下]第三条新闻', 'https://tv.cctv.com/2026/12/14/VIDEclip3.shtml', '2026-12-14 07:00:00', '00:01:20', '第三条新闻的简要说明。')
  ];
  const episodes = groupProgramSegments(program, '2026-12-14', rows);
  assert.equal(episodes.length, 2);
  assert.equal(episodes[0].airTime, '06:00');
  assert.equal(episodes[1].airTime, '07:00');
  assert.equal(episodes[0].segmentCount, 2);
  assert.equal(episodes[1].segmentCount, 2);
  assert.equal(episodes[0].segments[0].title, '第一条新闻');
  assert.equal(episodes[0].segments[1].order, 2);
  assert.match(episodes[0].segments[0].id, /^zwtx-20261214-[0-9a-f]{6}-seg-01$/);
  assert.equal(episodes[0].segments[0].brief, '第一条新闻的简要说明。');
  assert.equal(episodes[0].segments[0].durationSeconds, 65);
  assert.deepEqual(
    episodes[1].segments.map((segment) => segment.title),
    ['提前出现的一条', '第三条新闻']
  );
  assert.equal(episodes[1].segments[0].order, 1);
});
