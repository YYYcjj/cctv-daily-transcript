export const CHANNELS = [
  { id: 'cctv1', number: 1, name: 'CCTV-1 综合', shortName: '综合', fullName: '综合频道', tone: 'red' },
  { id: 'cctv2', number: 2, name: 'CCTV-2 财经', shortName: '财经', fullName: '财经频道', tone: 'green' },
  { id: 'cctv4', number: 4, name: 'CCTV-4 中文国际', shortName: '中文国际', fullName: '中文国际频道', tone: 'gold' },
  { id: 'cctv13', number: 13, name: 'CCTV-13 新闻', shortName: '新闻', fullName: '新闻频道', tone: 'blue' }
];

export const CHANNEL_BY_ID = Object.fromEntries(CHANNELS.map((channel) => [channel.id, channel]));

/**
 * 只收录中央电视台的主要新闻节目。
 * mode = 'full'    官方节目页提供逐条完整文字稿
 * mode = 'outline' 官方节目页提供本期要目 / 看点（整期视频仍可观看）
 */
export const PROGRAMS = [
  {
    id: 'xwlb',
    name: '新闻联播',
    channels: ['cctv1', 'cctv13'],
    mode: 'full',
    kind: 'xwlb',
    order: 1,
    airTimeDefault: '19:00',
    description: '中央电视台旗舰新闻节目，每晚 19:00 首播。官方节目页提供按播出顺序排列的完整文字稿。'
  },
  {
    id: 'jdft',
    name: '焦点访谈',
    channels: ['cctv1', 'cctv13'],
    mode: 'full',
    kind: 'api',
    topicId: 'TOPC1451558976694518',
    order: 2,
    description: '每晚播出的新闻评论节目。官方节目页提供完整文字稿。'
  },
  {
    id: 'zwtx',
    name: '朝闻天下',
    channels: ['cctv13'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451558496100826',
    order: 3,
    description: '早间新闻节目，汇总隔夜与当日清晨的要闻。'
  },
  {
    id: 'xw30f',
    name: '新闻30分',
    channels: ['cctv1', 'cctv13'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451559097947700',
    order: 4,
    description: '午间新闻节目，聚焦当日重要时事。'
  },
  {
    id: 'dfsk',
    name: '东方时空',
    channels: ['cctv13'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451558532019883',
    order: 5,
    description: '晚间新闻杂志节目，关注当日热点与深度话题。'
  },
  {
    id: 'xw1j1',
    name: '新闻1+1',
    channels: ['cctv13'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451559066181661',
    order: 6,
    description: '新闻评论节目，对当日热点进行深入解读。'
  },
  {
    id: 'zgxw',
    name: '中国新闻',
    channels: ['cctv4'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451539894330405',
    order: 7,
    description: '中文国际频道各时段主要新闻节目。'
  },
  {
    id: 'jrgz',
    name: '今日关注',
    channels: ['cctv4'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451540389082713',
    order: 8,
    description: '中文国际频道晚间新闻评论节目。'
  },
  {
    id: 'dysj',
    name: '第一时间',
    channels: ['cctv2'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451530259915198',
    order: 9,
    description: '财经频道早间新闻节目。'
  },
  {
    id: 'wjxw',
    name: '晚间新闻',
    channels: ['cctv1'],
    mode: 'outline',
    kind: 'api',
    topicId: 'TOPC1451528792881669',
    order: 10,
    description: '综合频道晚间新闻节目，汇总当日要闻。'
  }
];

export const PROGRAM_BY_ID = Object.fromEntries(PROGRAMS.map((program) => [program.id, program]));

/** 从某频道被选中、且没有可沿用的节目时，优先展示的节目。 */
export const CHANNEL_DEFAULT_PROGRAM = {
  all: 'xwlb',
  cctv1: 'xwlb',
  cctv13: 'xwlb',
  cctv4: 'jrgz',
  cctv2: 'dysj'
};

/** 最早的《新闻联播》逐日节目页；更早的日期暂不支持。 */
export const ARCHIVE_START = '2016-07-01';

/** 首次部署时预热的天数（含今天）。更早的日期按需从央视网调取。 */
export const RECENT_DAYS = 30;

export const REFRESH_INTERVAL_MS = 15 * 60 * 1000;
export const STALE_AFTER_MS = 20 * 60 * 1000;

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export function shanghaiDateString(input = new Date(), offsetDays = 0) {
  const timestamp =
    (input instanceof Date ? input.getTime() : Date.parse(input)) + offsetDays * 86400000;
  return new Date(timestamp + SHANGHAI_OFFSET_MS).toISOString().slice(0, 10);
}

export function todayShanghai(now = new Date()) {
  return shanghaiDateString(now, 0);
}

export function addDays(dateStr, delta) {
  const [year, month, day] = String(dateStr).split('-').map(Number);
  const timestamp = Date.UTC(year, month - 1, day) + delta * 86400000;
  return new Date(timestamp).toISOString().slice(0, 10);
}

export function isValidDateString(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return false;
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}
