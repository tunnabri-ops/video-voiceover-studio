'use strict';
/* Run with: node --test tests/*.test.js  (or npm test) */

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../js/core.js');

test('parseTimestamp handles SRT, VTT and short forms', () => {
  assert.equal(core.parseTimestamp('00:01:23,456'), 83.456);
  assert.equal(core.parseTimestamp('00:01:23.456'), 83.456);
  assert.equal(core.parseTimestamp('01:23.5'), 83.5);
  assert.equal(core.parseTimestamp('1:02:03,000'), 3723);
  assert.equal(core.parseTimestamp('not a time'), null);
  assert.equal(core.parseTimestamp('00:99:00,000'), null);
  assert.equal(core.parseTimestamp(42), null);
});

test('formatTimestamp round-trips and rolls milliseconds over', () => {
  assert.equal(core.formatTimestamp(83.456, ','), '00:01:23,456');
  assert.equal(core.formatTimestamp(83.456, '.'), '00:01:23.456');
  assert.equal(core.formatTimestamp(0, ','), '00:00:00,000');
  assert.equal(core.formatTimestamp(59.9999, ','), '00:01:00,000');
  assert.equal(core.formatTimestamp(-5, ','), '00:00:00,000');
  assert.equal(core.parseTimestamp(core.formatTimestamp(3723.25, ',')), 3723.25);
});

test('formatClock labels short and long times', () => {
  assert.equal(core.formatClock(0), '0:00.0');
  assert.equal(core.formatClock(83.46), '1:23.4');
  assert.equal(core.formatClock(3723), '1:02:03');
});

const SRT_SAMPLE = [
  '1',
  '00:00:00,000 --> 00:00:04,000',
  'আসসালামু আলাইকুম, আজকের ভিডিওতে স্বাগতম।',
  '',
  '2',
  '00:00:04,500 --> 00:00:09,000',
  'Second line',
  'over two rows',
  '',
  '3',
  'broken block without timing',
  '',
  '4',
  '00:00:10,000 --> 00:00:09,000',
  'End before start is skipped',
  ''
].join('\n');

test('parseSRT reads cues, keeps Bangla, skips malformed blocks', () => {
  const cues = core.parseSRT(SRT_SAMPLE);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    start: 0, end: 4,
    text: 'আসসালামু আলাইকুম, আজকের ভিডিওতে স্বাগতম।'
  });
  assert.equal(cues[1].start, 4.5);
  assert.equal(cues[1].text, 'Second line\nover two rows');
});

test('parseVTT handles header, cue ids, settings and markup', () => {
  const vtt = [
    'WEBVTT - demo',
    '',
    'NOTE this is a comment',
    '',
    'cue-1',
    '00:00:01.000 --> 00:00:03.500 align:center',
    '<v Narrator>Hello <b>world</b></v>',
    '',
    '00:04.000 --> 00:06.000',
    'Short timestamps work too',
    ''
  ].join('\n');
  const cues = core.parseVTT(vtt);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], { start: 1, end: 3.5, text: 'Hello world' });
  assert.deepEqual(cues[1], { start: 4, end: 6, text: 'Short timestamps work too' });
});

test('formatSRT sorts, numbers and skips empty segments', () => {
  const out = core.formatSRT([
    { start: 4.5, end: 9, text: 'Second' },
    { start: 0, end: 4, text: 'First' },
    { start: 9, end: 10, text: '   ' }
  ]);
  assert.equal(out,
    '1\n00:00:00,000 --> 00:00:04,000\nFirst\n\n' +
    '2\n00:00:04,500 --> 00:00:09,000\nSecond\n');
});

test('formatVTT writes header and dot timestamps', () => {
  const out = core.formatVTT([{ start: 0, end: 2.25, text: 'Hello' }]);
  assert.equal(out, 'WEBVTT\n\n00:00:00.000 --> 00:00:02.250\nHello\n');
  assert.equal(core.formatVTT([]), 'WEBVTT\n\n');
});

test('SRT export re-imports to the same segments', () => {
  const segments = [
    { start: 0, end: 4, text: 'আসসালামু আলাইকুম।' },
    { start: 4.5, end: 9.25, text: 'Second line' }
  ];
  assert.deepEqual(core.parseSRT(core.formatSRT(segments)), segments);
  assert.deepEqual(core.parseVTT(core.formatVTT(segments)), segments);
});

test('validateSegment reports each problem', () => {
  assert.deepEqual(
    core.validateSegment({ start: 0, end: 4, text: 'ok' }, 60), []);
  assert.ok(core.validateSegment({ start: -1, end: 4, text: 'x' })
    .includes('start is before 0'));
  assert.ok(core.validateSegment({ start: 5, end: 5, text: 'x' })
    .includes('end must be after start'));
  assert.ok(core.validateSegment({ start: 0, end: 4, text: ' ' })
    .includes('text is empty'));
  assert.ok(core.validateSegment({ start: 70, end: 74, text: 'x' }, 60)
    .includes('start is past the end of the video'));
});

test('activeSegmentAt uses [start, end) and latest start wins', () => {
  const segments = [
    { id: 1, start: 0, end: 10, text: 'a' },
    { id: 2, start: 4, end: 6, text: 'b' },
    { id: 3, start: 10, end: 12, text: 'c' }
  ];
  assert.equal(core.activeSegmentAt(segments, 0).id, 1);
  assert.equal(core.activeSegmentAt(segments, 5).id, 2);
  assert.equal(core.activeSegmentAt(segments, 10).id, 3);
  assert.equal(core.activeSegmentAt(segments, 12), null);
  assert.equal(core.activeSegmentAt([], 1), null);
});

test('findOverlaps reports neighbouring overlaps only', () => {
  const pairs = core.findOverlaps([
    { start: 0, end: 5, text: 'a' },
    { start: 4, end: 8, text: 'b' },
    { start: 8, end: 10, text: 'c' }
  ]);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0][0].text, 'a');
  assert.equal(pairs[0][1].text, 'b');
});

test('shiftSegments moves everything and clamps at zero', () => {
  const input = [{ start: 1, end: 3, text: 'a' }];
  const shifted = core.shiftSegments(input, 0.5);
  assert.deepEqual(shifted, [{ start: 1.5, end: 3.5, text: 'a' }]);
  assert.equal(input[0].start, 1, 'input must not be mutated');

  const clamped = core.shiftSegments(input, -5);
  assert.equal(clamped[0].start, 0);
  assert.ok(clamped[0].end > clamped[0].start);
});

test('speech estimation counts words and fits windows', () => {
  assert.equal(core.countWords('  এক দুই তিন  '), 3);
  assert.equal(core.countWords(''), 0);
  // 13 words at 130 wpm = 6 seconds.
  const thirteen = Array(13).fill('শব্দ').join(' ');
  assert.equal(core.estimateSpeechSeconds(thirteen), 6);
  assert.equal(core.fitStatus({ start: 0, end: 10, text: thirteen }), 'fits');
  assert.equal(core.fitStatus({ start: 0, end: 6.2, text: thirteen }), 'tight');
  assert.equal(core.fitStatus({ start: 0, end: 4, text: thirteen }), 'over');
});

test('segmentDuration never goes negative', () => {
  assert.equal(core.segmentDuration({ start: 2, end: 5.5 }), 3.5);
  assert.equal(core.segmentDuration({ start: 5, end: 2 }), 0);
});


test('mergeAdjacentSegments joins close cues, keeps far ones apart', () => {
  const segs = [
    { start: 0, end: 2, text: 'Hello' },
    { start: 2.3, end: 4, text: 'world.' },
    { start: 9, end: 11, text: 'Later line' }
  ];
  const merged = core.mergeAdjacentSegments(segs);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0], { start: 0, end: 4, text: 'Hello world.' });
  assert.equal(merged[1].text, 'Later line');
  // A tighter gap keeps all three; input is not mutated.
  assert.equal(core.mergeAdjacentSegments(segs, 0.1).length, 3);
  assert.equal(segs[0].end, 2);
});


test('splitSegmentBySentence shares time by word count', () => {
  const seg = { start: 0, end: 10, text: 'One two. Three four five six!' };
  const parts = core.splitSegmentBySentence(seg);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].text, 'One two.');
  assert.ok(Math.abs(parts[0].end - 10 * 2 / 6) < 0.01);
  assert.equal(parts[1].start, parts[0].end);
  assert.equal(parts[1].end, 10);
  // Bangla danda sentences split too; single sentence stays whole.
  assert.equal(core.splitSegmentBySentence(
    { start: 0, end: 4, text: 'প্রথম বাক্য। দ্বিতীয় বাক্য।' }).length, 2);
  assert.equal(core.splitSegmentBySentence(
    { start: 0, end: 4, text: 'Only one' }).length, 1);
});


test('scriptStats totals words, coverage and implied speed', () => {
  const stats = core.scriptStats([
    { start: 1, end: 4, text: 'one two three four five six' },
    { start: 5, end: 8, text: 'seven eight nine ten eleven twelve' },
    { start: 9, end: 10, text: '   ' }
  ]);
  assert.deepEqual(stats, {
    segments: 2, words: 12, coveredSeconds: 6,
    wordsPerMinute: 120, firstStart: 1, lastEnd: 8
  });
  assert.equal(core.scriptStats([]).wordsPerMinute, 0);
});
