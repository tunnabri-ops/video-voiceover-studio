/*
 * Video Voiceover Studio — pure logic.
 *
 * Subtitle parsing/formatting, segment timing helpers and speech-length
 * estimation. No DOM access here, so the same file runs in the browser
 * (as window.VVCore) and under Node for the test suite.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.VVCore = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Timestamps                                                          */
  /* ------------------------------------------------------------------ */

  // "00:01:23,456" / "00:01:23.456" / "01:23.456" -> seconds (float).
  // Returns null when the text is not a recognisable timestamp.
  function parseTimestamp(text) {
    if (typeof text !== 'string') return null;
    var m = text.trim().match(/^(?:(\d+):)?([0-5]?\d):([0-5]\d)[.,](\d{1,3})$/);
    if (!m) return null;
    var hours = m[1] ? parseInt(m[1], 10) : 0;
    var minutes = parseInt(m[2], 10);
    var seconds = parseInt(m[3], 10);
    var millis = parseInt((m[4] + '000').slice(0, 3), 10);
    return hours * 3600 + minutes * 60 + seconds + millis / 1000;
  }

  // Seconds -> "00:01:23,456" (SRT, comma) or "00:01:23.456" (VTT, dot).
  function formatTimestamp(totalSeconds, separator) {
    var sep = separator === '.' ? '.' : ',';
    var safe = Math.max(0, Number(totalSeconds) || 0);
    var millis = Math.round((safe - Math.floor(safe)) * 1000);
    var whole = Math.floor(safe);
    if (millis === 1000) { whole += 1; millis = 0; }
    var hours = Math.floor(whole / 3600);
    var minutes = Math.floor((whole % 3600) / 60);
    var seconds = whole % 60;
    return pad(hours, 2) + ':' + pad(minutes, 2) + ':' + pad(seconds, 2) +
      sep + pad(millis, 3);
  }

  // Seconds -> short clock label for the UI, e.g. "1:23.4" or "1:02:03".
  function formatClock(totalSeconds) {
    var safe = Math.max(0, Number(totalSeconds) || 0);
    var whole = Math.floor(safe);
    var hours = Math.floor(whole / 3600);
    var minutes = Math.floor((whole % 3600) / 60);
    var seconds = whole % 60;
    if (hours > 0) {
      return hours + ':' + pad(minutes, 2) + ':' + pad(seconds, 2);
    }
    var tenths = Math.floor((safe - whole) * 10);
    return minutes + ':' + pad(seconds, 2) + '.' + tenths;
  }

  function pad(value, width) {
    var s = String(value);
    while (s.length < width) s = '0' + s;
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* Subtitle parsing                                                    */
  /* ------------------------------------------------------------------ */

  var TIMING_LINE = /(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}:\d{2}[.,]\d{1,3}|\d{1,2}:\d{2}[.,]\d{1,3})/;

  // Shared cue parser for SRT and WebVTT. Returns
  // [{ start, end, text }] with times in seconds, in file order.
  // Malformed blocks are skipped rather than aborting the whole import.
  function parseCues(input) {
    if (typeof input !== 'string') return [];
    var text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var blocks = text.split(/\n\s*\n/);
    var cues = [];

    blocks.forEach(function (block) {
      var lines = block.split('\n').filter(function (line) {
        return line.trim() !== '';
      });
      if (lines.length === 0) return;
      if (/^WEBVTT/i.test(lines[0])) lines.shift();
      if (lines.length === 0) return;
      if (/^(NOTE|STYLE|REGION)\b/i.test(lines[0])) return;

      var timingIndex = -1;
      var timing = null;
      for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(TIMING_LINE);
        if (m) { timingIndex = i; timing = m; break; }
      }
      if (!timing) return;

      var start = parseTimestamp(timing[1]);
      var end = parseTimestamp(timing[2]);
      if (start === null || end === null || end <= start) return;

      var body = lines.slice(timingIndex + 1).join('\n').trim();
      // Strip simple markup (<i>, <b>, <font ...>, VTT voice/class tags)
      // but keep the spoken words.
      body = body.replace(/<[^>]+>/g, '').trim();
      if (body === '') return;

      cues.push({ start: round3(start), end: round3(end), text: body });
    });

    return cues;
  }

  function parseSRT(input) { return parseCues(input); }
  function parseVTT(input) { return parseCues(input); }

  /* ------------------------------------------------------------------ */
  /* Subtitle formatting                                                 */
  /* ------------------------------------------------------------------ */

  function sortedSegments(segments) {
    return (segments || []).slice().sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      return a.end - b.end;
    });
  }

  function formatSRT(segments) {
    var cues = sortedSegments(segments).filter(hasText);
    return cues.map(function (seg, i) {
      return (i + 1) + '\n' +
        formatTimestamp(seg.start, ',') + ' --> ' + formatTimestamp(seg.end, ',') + '\n' +
        seg.text.trim();
    }).join('\n\n') + (cues.length ? '\n' : '');
  }

  function formatVTT(segments) {
    var cues = sortedSegments(segments).filter(hasText);
    var body = cues.map(function (seg) {
      return formatTimestamp(seg.start, '.') + ' --> ' + formatTimestamp(seg.end, '.') + '\n' +
        seg.text.trim();
    }).join('\n\n');
    return 'WEBVTT\n\n' + body + (cues.length ? '\n' : '');
  }

  function hasText(seg) {
    return seg && typeof seg.text === 'string' && seg.text.trim() !== '' &&
      isFinite(seg.start) && isFinite(seg.end) && seg.end > seg.start;
  }

  /* ------------------------------------------------------------------ */
  /* Segment timing                                                      */
  /* ------------------------------------------------------------------ */

  // Returns a list of human-readable problems with one segment.
  // An empty list means the segment is usable.
  function validateSegment(seg, duration) {
    var problems = [];
    if (!seg || !isFinite(seg.start) || !isFinite(seg.end)) {
      return ['start/end must be numbers'];
    }
    if (seg.start < 0) problems.push('start is before 0');
    if (seg.end <= seg.start) problems.push('end must be after start');
    if (typeof seg.text !== 'string' || seg.text.trim() === '') {
      problems.push('text is empty');
    }
    if (isFinite(duration) && duration > 0 && seg.start >= duration) {
      problems.push('start is past the end of the video');
    }
    return problems;
  }

  // The segment whose [start, end) window contains `time`, or null.
  // When segments overlap, the one that started latest wins.
  function activeSegmentAt(segments, time) {
    var best = null;
    (segments || []).forEach(function (seg) {
      if (time >= seg.start && time < seg.end) {
        if (!best || seg.start > best.start) best = seg;
      }
    });
    return best;
  }

  // Pairs of segment indexes (in sorted order) that overlap in time.
  function findOverlaps(segments) {
    var sorted = sortedSegments(segments);
    var pairs = [];
    for (var i = 1; i < sorted.length; i++) {
      if (sorted[i].start < sorted[i - 1].end) {
        pairs.push([sorted[i - 1], sorted[i]]);
      }
    }
    return pairs;
  }

  // Shift every segment by `delta` seconds, clamped so nothing starts
  // before 0. Returns new objects; the input is not mutated.
  function shiftSegments(segments, delta) {
    var d = Number(delta) || 0;
    return (segments || []).map(function (seg) {
      var start = Math.max(0, seg.start + d);
      var end = Math.max(start + 0.1, seg.end + d);
      return Object.assign({}, seg, { start: round3(start), end: round3(end) });
    });
  }

  // Merge neighbouring segments separated by at most `maxGap` seconds
  // (default 0.4) into one segment with joined text. Handy after
  // importing subtitles that split one sentence across several cues.
  // Returns new objects; the input is not mutated.
  function mergeAdjacentSegments(segments, maxGap) {
    var gap = isFinite(maxGap) && maxGap >= 0 ? maxGap : 0.4;
    var out = [];
    sortedSegments(segments).forEach(function (seg) {
      var last = out[out.length - 1];
      if (last && seg.start - last.end <= gap) {
        last.end = round3(Math.max(last.end, seg.end));
        last.text = (last.text.trim() + ' ' + String(seg.text || '').trim()).trim();
      } else {
        out.push(Object.assign({}, seg));
      }
    });
    return out;
  }

  // Split a long segment into sentence-sized pieces, sharing the time
  // window in proportion to each piece's word count. Bangla danda and
  // Latin sentence punctuation both count as sentence ends. A segment
  // with a single sentence is returned unchanged (as a copy).
  function splitSegmentBySentence(seg) {
    var text = String((seg && seg.text) || '').trim();
    var pieces = text.match(/[^.!?।]+[.!?।]+\s*|[^.!?।]+$/g) || [];
    pieces = pieces.map(function (s) { return s.trim(); }).filter(Boolean);
    if (!seg || pieces.length <= 1 || !(seg.end > seg.start)) {
      return [Object.assign({}, seg)];
    }
    var totalWords = pieces.reduce(function (sum, s) {
      return sum + Math.max(1, countWords(s));
    }, 0);
    var span = seg.end - seg.start;
    var cursor = seg.start;
    return pieces.map(function (piece, i) {
      var share = Math.max(1, countWords(piece)) / totalWords;
      var end = i === pieces.length - 1
        ? seg.end
        : round3(cursor + span * share);
      var out = Object.assign({}, seg, {
        start: round3(cursor), end: end, text: piece
      });
      cursor = end;
      return out;
    });
  }

  function segmentDuration(seg) {
    return Math.max(0, round3((seg.end || 0) - (seg.start || 0)));
  }

  /* ------------------------------------------------------------------ */
  /* Speech-length estimation                                            */
  /* ------------------------------------------------------------------ */

  function countWords(text) {
    if (typeof text !== 'string') return 0;
    var words = text.trim().split(/\s+/).filter(Boolean);
    return text.trim() === '' ? 0 : words.length;
  }

  // Rough spoken length in seconds. Bangla narration typically lands
  // around 120-140 words per minute; English around 150. This is a
  // planning hint for segment length, not a measurement.
  function estimateSpeechSeconds(text, wordsPerMinute) {
    var wpm = wordsPerMinute > 0 ? wordsPerMinute : 130;
    return round3(countWords(text) / wpm * 60);
  }

  // 'fits' | 'tight' | 'over' — does the script fit the segment window?
  function fitStatus(seg, wordsPerMinute) {
    var needed = estimateSpeechSeconds(seg.text, wordsPerMinute);
    var window_ = segmentDuration(seg);
    if (needed <= window_ * 0.9) return 'fits';
    if (needed <= window_) return 'tight';
    return 'over';
  }

  // Whole-script totals for the status line: segment/word counts,
  // covered seconds, and the narration speed the script implies.
  function scriptStats(segments) {
    var segs = (segments || []).filter(hasText);
    var words = segs.reduce(function (sum, s) { return sum + countWords(s.text); }, 0);
    var covered = segs.reduce(function (sum, s) { return sum + segmentDuration(s); }, 0);
    return {
      segments: segs.length,
      words: words,
      coveredSeconds: round3(covered),
      wordsPerMinute: covered > 0 ? Math.round(words / covered * 60) : 0,
      firstStart: segs.length ? round3(Math.min.apply(null, segs.map(function (s) { return s.start; }))) : 0,
      lastEnd: segs.length ? round3(Math.max.apply(null, segs.map(function (s) { return s.end; }))) : 0
    };
  }

  function round3(value) {
    return Math.round(value * 1000) / 1000;
  }

  return {
    parseTimestamp: parseTimestamp,
    formatTimestamp: formatTimestamp,
    formatClock: formatClock,
    parseSRT: parseSRT,
    parseVTT: parseVTT,
    formatSRT: formatSRT,
    formatVTT: formatVTT,
    sortedSegments: sortedSegments,
    validateSegment: validateSegment,
    activeSegmentAt: activeSegmentAt,
    findOverlaps: findOverlaps,
    shiftSegments: shiftSegments,
    mergeAdjacentSegments: mergeAdjacentSegments,
    splitSegmentBySentence: splitSegmentBySentence,
    segmentDuration: segmentDuration,
    countWords: countWords,
    estimateSpeechSeconds: estimateSpeechSeconds,
    fitStatus: fitStatus,
    scriptStats: scriptStats
  };
});
