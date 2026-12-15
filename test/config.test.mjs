import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHIVE_START,
  CHANNELS,
  CHANNEL_DEFAULT_PROGRAM,
  PROGRAMS,
  addDays,
  isValidDateString,
  shanghaiDateString,
  todayShanghai
} from '../lib/config.mjs';

test('date helpers use Asia/Shanghai and UTC-safe arithmetic', () => {
  assert.equal(shanghaiDateString(new Date('2026-12-14T15:59:59Z')), '2026-12-14');
  assert.equal(shanghaiDateString(new Date('2026-12-14T16:00:00Z')), '2026-12-15');
  assert.equal(todayShanghai(new Date('2026-12-14T16:00:00Z')), '2026-12-15');
  assert.equal(shanghaiDateString(new Date('2026-12-14T16:00:00Z'), 1), '2026-12-16');
  assert.equal(addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(addDays('2024-02-28', 2), '2024-03-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(isValidDateString('2024-02-29'), true);
  assert.equal(isValidDateString('2025-02-29'), false);
  assert.equal(isValidDateString('2026-13-01'), false);
  assert.equal(isValidDateString('2026-7-1'), false);
});

test('channel and programme configuration is internally consistent', () => {
  assert.equal(ARCHIVE_START, '2016-07-01');
  assert.deepEqual(
    CHANNELS.map((channel) => channel.id),
    ['cctv1', 'cctv2', 'cctv4', 'cctv13']
  );
  assert.equal(PROGRAMS.find((program) => program.id === 'xwlb').mode, 'full');
  assert.equal(PROGRAMS.find((program) => program.id === 'jdft').mode, 'full');
  assert.equal(PROGRAMS.filter((program) => program.mode === 'outline').length, 8);
  const channelIds = new Set(CHANNELS.map((channel) => channel.id));
  for (const program of PROGRAMS) {
    assert.ok(program.channels.length > 0, `${program.id} must be on at least one channel`);
    for (const channel of program.channels) assert.ok(channelIds.has(channel), `${program.id} channel ${channel}`);
  }
  assert.deepEqual(CHANNEL_DEFAULT_PROGRAM, {
    all: 'xwlb',
    cctv1: 'xwlb',
    cctv13: 'xwlb',
    cctv4: 'jrgz',
    cctv2: 'dysj'
  });
});
