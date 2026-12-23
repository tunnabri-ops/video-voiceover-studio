'use strict';
/*
 * Video Voiceover Studio — browser application.
 *
 * Everything is local: the video is read through an object URL, the
 * script lives in memory / localStorage, preview uses the browser's
 * speech synthesis, narration is recorded with MediaRecorder, and the
 * export mixes canvas video + Web Audio into a WebM download.
 *
 * Honest limit: speech-synthesis audio cannot be captured into a file
 * by web pages in current browsers, so preview voice is preview-only.
 * Recorded microphone audio (per segment, full track, or live during
 * export) does go into the exported file.
 */

const core = window.VVCore;
const $ = (id) => document.getElementById(id);

const els = {
  video: $('video'),
  stage: $('stage'),
  stageEmpty: $('stage-empty'),
  subtitleOverlay: $('subtitle-overlay'),
  fileVideo: $('file-video'),
  btnPlay: $('btn-play'),
  iconPlay: $('icon-play'),
  iconPause: $('icon-pause'),
  seek: $('seek'),
  timeLabel: $('time-label'),
  videoVolume: $('video-volume'),
  btnChangeVideo: $('btn-change-video'),
  videoMeta: $('video-meta'),
  timeline: $('timeline'),
  segmentList: $('segment-list'),
  segmentEmpty: $('segment-empty'),
  scriptSummary: $('script-summary'),
  btnAddSegment: $('btn-add-segment'),
  btnSample: $('btn-sample'),
  fileSubtitles: $('file-subtitles'),
  btnExportSrt: $('btn-export-srt'),
  btnExportVtt: $('btn-export-vtt'),
  shiftAmount: $('shift-amount'),
  btnShiftBack: $('btn-shift-back'),
  btnShiftFwd: $('btn-shift-fwd'),
  voiceSelect: $('voice-select'),
  voiceRate: $('voice-rate'),
  voicePitch: $('voice-pitch'),
  rateOut: $('rate-out'),
  pitchOut: $('pitch-out'),
  voiceNote: $('voice-note'),
  btnPreview: $('btn-preview'),
  btnStopPreview: $('btn-stop-preview'),
  btnRecordTrack: $('btn-record-track'),
  recordStatus: $('record-status'),
  trackPlayer: $('track-player'),
  trackAudio: $('track-audio'),
  trackDownload: $('track-download'),
  btnClearTrack: $('btn-clear-track'),
  optBurnSubs: $('opt-burn-subs'),
  optKeepVideoAudio: $('opt-keep-video-audio'),
  optVoiceSource: $('opt-voice-source'),
  btnExport: $('btn-export'),
  btnCancelExport: $('btn-cancel-export'),
  exportProgress: $('export-progress'),
  exportStatus: $('export-status'),
  exportResult: $('export-result'),
  exportPreview: $('export-preview'),
  exportDownload: $('export-download'),
  btnSave: $('btn-save'),
  btnLoad: $('btn-load'),
  btnExportJson: $('btn-export-json'),
  fileImportJson: $('file-import-json'),
  toast: $('toast')
};

const STORAGE_KEY = 'video-voiceover-studio.project.v1';

const state = {
  videoName: '',
  videoUrl: null,
  duration: 0,
  segments: [],          // {id, start, end, text, recordingBlob, recordingUrl}
  nextId: 1,
  previewing: false,
  spokenInPreview: new Set(),
  trackBlob: null,
  trackUrl: null,
  recordingSegmentId: null,
  exporting: false
};

let toastTimer = null;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 3600);
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function baseName() {
  const name = state.videoName.replace(/\.[^.]+$/, '').trim();
  return name || 'voiceover';
}

/* ================================================================== */
/* Video loading                                                       */
/* ================================================================== */

function loadVideoFile(file) {
  if (!file) return;
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.videoUrl = URL.createObjectURL(file);
  state.videoName = file.name;
  els.video.src = state.videoUrl;
  els.stageEmpty.hidden = true;
  els.btnChangeVideo.hidden = false;
  toast('Video loaded: ' + file.name);
}

els.fileVideo.addEventListener('change', () => {
  loadVideoFile(els.fileVideo.files[0]);
  els.fileVideo.value = '';
});
els.btnChangeVideo.addEventListener('click', () => els.fileVideo.click());

['dragenter', 'dragover'].forEach((name) =>
  els.stage.addEventListener(name, (e) => {
    e.preventDefault();
    els.stage.classList.add('drag-over');
  }));
['dragleave', 'drop'].forEach((name) =>
  els.stage.addEventListener(name, (e) => {
    e.preventDefault();
    els.stage.classList.remove('drag-over');
  }));
els.stage.addEventListener('drop', (e) => {
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file && file.type.startsWith('video/')) loadVideoFile(file);
  else toast('Please drop a video file. · ভিডিও ফাইল ছাড়ুন।');
});

els.video.addEventListener('loadedmetadata', () => {
  state.duration = els.video.duration || 0;
  els.seek.max = String(state.duration || 0);
  const w = els.video.videoWidth;
  const h = els.video.videoHeight;
  els.videoMeta.textContent =
    state.videoName + ' — ' + core.formatClock(state.duration) +
    (w && h ? ', ' + w + '×' + h : '') +
    '. Segments past the end of the video are flagged.';
  renderTimeline();
  renderSegments();
});

/* ================================================================== */
/* Transport                                                           */
/* ================================================================== */

function setPlayIcon() {
  const playing = !els.video.paused && !els.video.ended;
  els.iconPlay.hidden = playing;
  els.iconPause.hidden = !playing;
}

els.btnPlay.addEventListener('click', () => {
  if (!els.video.src) { toast('Load a video first. · আগে ভিডিও লোড করুন।'); return; }
  if (els.video.paused) els.video.play(); else els.video.pause();
});
els.video.addEventListener('play', setPlayIcon);
els.video.addEventListener('pause', setPlayIcon);
els.video.addEventListener('ended', () => { setPlayIcon(); stopPreview(); });

els.seek.addEventListener('input', () => {
  els.video.currentTime = Number(els.seek.value);
});
els.videoVolume.addEventListener('input', () => {
  els.video.volume = Number(els.videoVolume.value);
});

els.timeline.addEventListener('click', (e) => {
  if (!state.duration) return;
  const rect = els.timeline.getBoundingClientRect();
  const ratio = (e.clientX - rect.left) / rect.width;
  els.video.currentTime = Math.min(state.duration, Math.max(0, ratio * state.duration));
});

document.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) || '';
  const typing = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT';
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveProject();
    return;
  }
  if (e.code === 'Space' && !typing && els.video.src) {
    e.preventDefault();
    if (els.video.paused) els.video.play(); else els.video.pause();
  }
});

/* ================================================================== */
/* Segments                                                            */
/* ================================================================== */

function newSegment(start, end, text) {
  return {
    id: state.nextId++,
    start: Math.max(0, start),
    end: Math.max(start + 0.5, end),
    text: text || '',
    recordingBlob: null,
    recordingUrl: null
  };
}

function addSegmentAtPlayhead() {
  const start = els.video.src ? els.video.currentTime : lastSegmentEnd();
  const seg = newSegment(start, start + 4, '');
  state.segments.push(seg);
  renderSegments();
  renderTimeline();
  const area = els.segmentList.querySelector(
    '[data-segment-id="' + seg.id + '"] textarea');
  if (area) area.focus();
}

function lastSegmentEnd() {
  return state.segments.reduce((max, s) => Math.max(max, s.end), 0);
}

els.btnAddSegment.addEventListener('click', addSegmentAtPlayhead);

els.btnSample.addEventListener('click', () => {
  if (state.segments.length &&
      !confirm('Replace the current script with the sample script?')) return;
  const sample = [
    [0, 4, 'আসসালামু আলাইকুম, আজকের ভিডিওতে স্বাগতম।'],
    [4, 9, 'আজ আমরা দেখব কীভাবে সহজে ভয়েসওভার তৈরি করা যায়।'],
    [9, 15, 'প্রথমে ভিডিওটি লোড করুন, তারপর প্রতিটি অংশে লাইন লিখুন।'],
    [15, 21, 'শেষে নিজের কণ্ঠ রেকর্ড করে ভিডিও এক্সপোর্ট করুন। ধন্যবাদ!']
  ];
  clearSegmentRecordings();
  state.segments = sample.map(([s, e, t]) => newSegment(s, e, t));
  renderSegments();
  renderTimeline();
  toast('Sample script loaded. Edit any line, or import your own subtitles.');
});

function clearSegmentRecordings() {
  state.segments.forEach((s) => {
    if (s.recordingUrl) URL.revokeObjectURL(s.recordingUrl);
  });
}

function sortedStateSegments() {
  return core.sortedSegments(state.segments);
}

function renderSegments() {
  const sorted = sortedStateSegments();
  const overlapIds = new Set();
  core.findOverlaps(state.segments).forEach(([a, b]) => {
    overlapIds.add(a.id); overlapIds.add(b.id);
  });

  els.segmentEmpty.hidden = sorted.length > 0;
  els.segmentList.innerHTML = '';

  sorted.forEach((seg, index) => {
    const card = document.createElement('article');
    card.className = 'segment' + (overlapIds.has(seg.id) ? ' overlap' : '');
    card.dataset.segmentId = String(seg.id);

    const fit = core.fitStatus(seg);
    const fitLabel = { fits: 'Fits ✓', tight: 'Tight', over: 'Too long' }[fit];
    const words = core.countWords(seg.text);
    const spoken = core.estimateSpeechSeconds(seg.text);

    card.innerHTML =
      '<div class="segment-top">' +
        '<span class="segment-index">' + (index + 1) + '</span>' +
        '<input class="time-input" data-field="start" type="number" min="0" step="0.1" value="' + seg.start.toFixed(1) + '" aria-label="Start seconds">' +
        '<span aria-hidden="true">→</span>' +
        '<input class="time-input" data-field="end" type="number" min="0" step="0.1" value="' + seg.end.toFixed(1) + '" aria-label="End seconds">' +
        '<span class="words">' + core.formatClock(seg.start) + ' – ' + core.formatClock(seg.end) + '</span>' +
        '<span class="fit fit-' + fit + '">' + fitLabel + '</span>' +
        '<span class="words">' + words + ' words · ≈' + spoken.toFixed(1) + 's spoken</span>' +
        (overlapIds.has(seg.id) ? '<span class="fit fit-tight">Overlaps neighbour</span>' : '') +
      '</div>' +
      '<textarea data-field="text" placeholder="এই অংশের লাইন লিখুন… / Write the line for this moment…"></textarea>' +
      '<div class="segment-actions">' +
        '<button class="btn btn-ghost" data-action="seek" type="button">Go to</button>' +
        '<button class="btn btn-ghost" data-action="speak" type="button">Speak</button>' +
        '<button class="btn btn-record" data-action="record" type="button">' +
          (state.recordingSegmentId === seg.id ? '■ Stop recording' : '● Record voice') + '</button>' +
        '<button class="btn btn-ghost" data-action="duplicate" type="button">Duplicate</button>' +
        '<button class="btn btn-ghost" data-action="delete" type="button">Delete</button>' +
      '</div>';

    const textarea = card.querySelector('textarea');
    textarea.value = seg.text;

    if (seg.recordingUrl) {
      const actions = card.querySelector('.segment-actions');
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.src = seg.recordingUrl;
      const remove = document.createElement('button');
      remove.className = 'btn btn-ghost';
      remove.type = 'button';
      remove.textContent = 'Remove voice';
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(seg.recordingUrl);
        seg.recordingBlob = null;
        seg.recordingUrl = null;
        renderSegments();
        renderTimeline();
      });
      actions.appendChild(audio);
      actions.appendChild(remove);
    }

    card.querySelectorAll('.time-input').forEach((input) => {
      input.addEventListener('change', () => {
        const value = Math.max(0, Number(input.value) || 0);
        if (input.dataset.field === 'start') seg.start = value;
        else seg.end = Math.max(seg.start + 0.1, value);
        renderSegments();
        renderTimeline();
      });
    });

    textarea.addEventListener('input', () => {
      seg.text = textarea.value;
      updateScriptSummary();
    });
    textarea.addEventListener('change', renderSegments);

    card.querySelector('[data-action="seek"]').addEventListener('click', () => {
      if (els.video.src) els.video.currentTime = seg.start;
    });
    card.querySelector('[data-action="speak"]').addEventListener('click', () => speak(seg.text));
    card.querySelector('[data-action="record"]').addEventListener('click', () => toggleSegmentRecording(seg));
    card.querySelector('[data-action="duplicate"]').addEventListener('click', () => {
      const copy = newSegment(seg.end, seg.end + (seg.end - seg.start), seg.text);
      state.segments.push(copy);
      renderSegments();
      renderTimeline();
    });
    card.querySelector('[data-action="delete"]').addEventListener('click', () => {
      if (seg.recordingUrl) URL.revokeObjectURL(seg.recordingUrl);
      state.segments = state.segments.filter((s) => s.id !== seg.id);
      renderSegments();
      renderTimeline();
    });

    els.segmentList.appendChild(card);
  });

  updateScriptSummary();
  markActiveSegment();
}

function updateScriptSummary() {
  const n = state.segments.length;
  if (!n) { els.scriptSummary.textContent = ''; return; }
  const words = state.segments.reduce((sum, s) => sum + core.countWords(s.text), 0);
  const recorded = state.segments.filter((s) => s.recordingBlob).length;
  els.scriptSummary.textContent =
    n + ' segment' + (n === 1 ? '' : 's') + ' · ' + words + ' words · ' +
    recorded + ' with recorded voice.';
}

function renderTimeline() {
  els.timeline.innerHTML = '';
  const span = Math.max(state.duration, lastSegmentEnd(), 1);
  sortedStateSegments().forEach((seg) => {
    const block = document.createElement('div');
    block.className = 'timeline-block' + (seg.recordingBlob ? ' has-voice' : '');
    block.dataset.segmentId = String(seg.id);
    block.style.left = (seg.start / span * 100) + '%';
    block.style.width = Math.max(0.4, (seg.end - seg.start) / span * 100) + '%';
    block.title = core.formatClock(seg.start) + ' ' + seg.text.slice(0, 60);
    els.timeline.appendChild(block);
  });
  const playhead = document.createElement('div');
  playhead.className = 'timeline-playhead';
  playhead.id = 'timeline-playhead';
  els.timeline.appendChild(playhead);
  updatePlayhead();
}

function updatePlayhead() {
  const playhead = $('timeline-playhead');
  if (!playhead) return;
  const span = Math.max(state.duration, lastSegmentEnd(), 1);
  playhead.style.left = (els.video.currentTime / span * 100) + '%';
}

function markActiveSegment() {
  const active = core.activeSegmentAt(state.segments, els.video.currentTime);
  els.segmentList.querySelectorAll('.segment').forEach((card) => {
    card.classList.toggle('active',
      active !== null && Number(card.dataset.segmentId) === active.id);
  });
  els.timeline.querySelectorAll('.timeline-block').forEach((block) => {
    block.classList.toggle('active',
      active !== null && Number(block.dataset.segmentId) === active.id);
  });
  if (active && active.text.trim()) {
    els.subtitleOverlay.textContent = active.text.trim();
    els.subtitleOverlay.hidden = false;
  } else {
    els.subtitleOverlay.hidden = true;
  }
  return active;
}

els.video.addEventListener('timeupdate', () => {
  const t = els.video.currentTime;
  els.seek.value = String(t);
  els.timeLabel.textContent =
    core.formatClock(t) + ' / ' + core.formatClock(state.duration);
  updatePlayhead();
  const active = markActiveSegment();

  if (state.previewing && active && active.text.trim() &&
      !state.spokenInPreview.has(active.id)) {
    state.spokenInPreview.add(active.id);
    speak(active.text);
  }
});

/* Shift all segments */
function shiftAll(sign) {
  const amount = Math.abs(Number(els.shiftAmount.value) || 0) * sign;
  if (!amount || !state.segments.length) return;
  const shifted = core.shiftSegments(state.segments, amount);
  state.segments.forEach((seg, i) => {
    seg.start = shifted[i].start;
    seg.end = shifted[i].end;
  });
  renderSegments();
  renderTimeline();
}
els.btnShiftBack.addEventListener('click', () => shiftAll(-1));
els.btnShiftFwd.addEventListener('click', () => shiftAll(1));

/* ================================================================== */
/* Subtitle import / export                                            */
/* ================================================================== */

els.fileSubtitles.addEventListener('change', async () => {
  const file = els.fileSubtitles.files[0];
  els.fileSubtitles.value = '';
  if (!file) return;
  const text = await file.text();
  const cues = /\.vtt$/i.test(file.name) ? core.parseVTT(text) : core.parseSRT(text);
  if (!cues.length) {
    toast('No subtitle cues found in that file.');
    return;
  }
  if (state.segments.length &&
      !confirm('Replace the current script with ' + cues.length + ' imported cues?')) return;
  clearSegmentRecordings();
  state.segments = cues.map((cue) => newSegment(cue.start, cue.end, cue.text));
  renderSegments();
  renderTimeline();
  toast('Imported ' + cues.length + ' segments from ' + file.name + '.');
});

function exportSubtitles(kind) {
  if (!state.segments.length) { toast('Write or import a script first.'); return; }
  const content = kind === 'vtt'
    ? core.formatVTT(state.segments)
    : core.formatSRT(state.segments);
  download(new Blob([content], { type: 'text/plain;charset=utf-8' }),
    baseName() + '.' + kind);
  toast('Subtitles exported as ' + kind.toUpperCase() + '.');
}
els.btnExportSrt.addEventListener('click', () => exportSubtitles('srt'));
els.btnExportVtt.addEventListener('click', () => exportSubtitles('vtt'));

/* ================================================================== */
/* Text-to-speech preview                                              */
/* ================================================================== */

const synth = window.speechSynthesis || null;

function populateVoices() {
  if (!synth) {
    els.voiceNote.textContent = 'Speech synthesis is not available in this browser.';
    els.btnPreview.disabled = true;
    return;
  }
  const voices = synth.getVoices();
  if (!voices.length) {
    els.voiceNote.textContent = 'Loading voices…';
    return;
  }
  const previous = els.voiceSelect.value;
  // Bangla first, then English, then everything else.
  const rank = (v) => /^bn/i.test(v.lang) ? 0 : /^en/i.test(v.lang) ? 1 : 2;
  const sorted = voices.slice().sort((a, b) =>
    rank(a) - rank(b) || a.name.localeCompare(b.name));

  els.voiceSelect.innerHTML = '';
  sorted.forEach((voice) => {
    const option = document.createElement('option');
    option.value = voice.name;
    option.textContent = voice.name + ' (' + voice.lang + ')' +
      (voice.default ? ' — default' : '');
    els.voiceSelect.appendChild(option);
  });

  const bangla = sorted.find((v) => /^bn/i.test(v.lang));
  els.voiceSelect.value = previous && sorted.some((v) => v.name === previous)
    ? previous
    : (bangla ? bangla.name : sorted[0].name);

  els.voiceNote.textContent = bangla
    ? 'Bangla voice found: ' + bangla.name + '.'
    : 'No Bangla (bn-BD) voice on this device — Bangla text may be read ' +
      'with an English voice or skipped. Installing a Bangla voice in your ' +
      'operating system fixes this.';
}

if (synth) {
  populateVoices();
  synth.addEventListener('voiceschanged', populateVoices);
} else {
  populateVoices();
}

function selectedVoice() {
  if (!synth) return null;
  return synth.getVoices().find((v) => v.name === els.voiceSelect.value) || null;
}

function speak(text) {
  if (!synth || !text || !text.trim()) return;
  const utterance = new SpeechSynthesisUtterance(text.trim());
  const voice = selectedVoice();
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  }
  utterance.rate = Number(els.voiceRate.value);
  utterance.pitch = Number(els.voicePitch.value);
  synth.speak(utterance);
}

els.voiceRate.addEventListener('input', () => {
  els.rateOut.textContent = Number(els.voiceRate.value).toFixed(2) + '×';
});
els.voicePitch.addEventListener('input', () => {
  els.pitchOut.textContent = Number(els.voicePitch.value).toFixed(2);
});

els.btnPreview.addEventListener('click', () => {
  if (!state.segments.length) { toast('Write or import a script first.'); return; }
  if (!els.video.src) {
    // No video: just read the whole script in order.
    synth.cancel();
    sortedStateSegments().forEach((seg) => speak(seg.text));
    toast('Reading the script aloud (no video loaded).');
    return;
  }
  state.previewing = true;
  state.spokenInPreview.clear();
  els.btnStopPreview.disabled = false;
  els.video.currentTime = 0;
  els.video.play();
  toast('Previewing — each line is spoken when its moment arrives.');
});

function stopPreview() {
  if (!state.previewing) return;
  state.previewing = false;
  els.btnStopPreview.disabled = true;
  if (synth) synth.cancel();
}
els.btnStopPreview.addEventListener('click', () => {
  stopPreview();
  els.video.pause();
});

/* ================================================================== */
/* Microphone recording                                                */
/* ================================================================== */

function pickRecorderMime() {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus'
  ];
  if (typeof MediaRecorder === 'undefined') return null;
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

async function getMicStream() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('Microphone access is not available in this browser/context. Use HTTPS or localhost.');
  }
  return navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true }
  });
}

// Records from the microphone until stop() is called on the returned
// handle; resolves with the recorded Blob.
async function startMicRecording() {
  const stream = await getMicStream();
  const mimeType = pickRecorderMime();
  const recorder = new MediaRecorder(stream,
    mimeType ? { mimeType } : undefined);
  const chunks = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size) chunks.push(e.data);
  });
  const done = new Promise((resolve) => {
    recorder.addEventListener('stop', () => {
      stream.getTracks().forEach((track) => track.stop());
      resolve(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
    });
  });
  recorder.start(250);
  return {
    stop() { if (recorder.state !== 'inactive') recorder.stop(); },
    done
  };
}

let segmentRecorder = null;

async function toggleSegmentRecording(seg) {
  if (state.recordingSegmentId === seg.id && segmentRecorder) {
    segmentRecorder.stop();
    return;
  }
  if (state.recordingSegmentId !== null) {
    toast('Finish the current segment recording first.');
    return;
  }
  try {
    segmentRecorder = await startMicRecording();
  } catch (err) {
    toast('Microphone blocked: ' + err.message);
    return;
  }
  state.recordingSegmentId = seg.id;
  renderSegments();
  if (els.video.src) {
    els.video.currentTime = seg.start;
    els.video.muted = true; // avoid feedback while recording
    els.video.play();
  }
  toast('Recording segment voice… press Stop when the line is done.');

  const blob = await segmentRecorder.done;
  segmentRecorder = null;
  state.recordingSegmentId = null;
  els.video.pause();
  els.video.muted = false;
  if (seg.recordingUrl) URL.revokeObjectURL(seg.recordingUrl);
  seg.recordingBlob = blob;
  seg.recordingUrl = URL.createObjectURL(blob);
  renderSegments();
  renderTimeline();
  toast('Segment voice recorded (' + Math.round(blob.size / 1024) + ' KB).');
}

/* Full-track recording: video plays from the start while you narrate. */

let trackRecorder = null;

els.btnRecordTrack.addEventListener('click', async () => {
  if (trackRecorder) {
    trackRecorder.stop();
    return;
  }
  if (!els.video.src) {
    toast('Load a video first — the full track records against playback.');
    return;
  }
  try {
    trackRecorder = await startMicRecording();
  } catch (err) {
    toast('Microphone blocked: ' + err.message);
    return;
  }
  els.btnRecordTrack.textContent = '■ Stop recording';
  els.btnRecordTrack.classList.add('recording');
  els.recordStatus.textContent = 'Recording… narrate along with the video.';
  els.video.currentTime = 0;
  els.video.muted = true;
  els.video.play();

  const blob = await trackRecorder.done;
  trackRecorder = null;
  els.video.pause();
  els.video.muted = false;
  els.btnRecordTrack.textContent = '● Record full track';
  els.btnRecordTrack.classList.remove('recording');
  els.recordStatus.textContent = 'Full track recorded. It can be mixed into the export.';

  if (state.trackUrl) URL.revokeObjectURL(state.trackUrl);
  state.trackBlob = blob;
  state.trackUrl = URL.createObjectURL(blob);
  els.trackAudio.src = state.trackUrl;
  els.trackDownload.href = state.trackUrl;
  els.trackDownload.download = baseName() + '-voiceover-track.webm';
  els.trackPlayer.hidden = false;
});

els.btnClearTrack.addEventListener('click', () => {
  if (state.trackUrl) URL.revokeObjectURL(state.trackUrl);
  state.trackBlob = null;
  state.trackUrl = null;
  els.trackPlayer.hidden = true;
});

/* ================================================================== */
/* Project save / load                                                 */
/* ================================================================== */

function projectData() {
  return {
    app: 'video-voiceover-studio',
    version: 1,
    savedAt: new Date().toISOString(),
    videoName: state.videoName,
    segments: sortedStateSegments().map((s) => ({
      start: s.start, end: s.end, text: s.text
    })),
    settings: {
      voiceName: els.voiceSelect.value,
      rate: Number(els.voiceRate.value),
      pitch: Number(els.voicePitch.value),
      burnSubtitles: els.optBurnSubs.checked,
      keepVideoAudio: els.optKeepVideoAudio.checked,
      voiceSource: els.optVoiceSource.value
    }
  };
}

function applyProject(data) {
  if (!data || !Array.isArray(data.segments)) {
    throw new Error('Not a Video Voiceover Studio project file.');
  }
  clearSegmentRecordings();
  state.segments = data.segments
    .filter((s) => isFinite(s.start) && isFinite(s.end))
    .map((s) => newSegment(Number(s.start), Number(s.end), String(s.text || '')));
  const settings = data.settings || {};
  if (settings.rate) {
    els.voiceRate.value = settings.rate;
    els.rateOut.textContent = Number(settings.rate).toFixed(2) + '×';
  }
  if (settings.pitch) {
    els.voicePitch.value = settings.pitch;
    els.pitchOut.textContent = Number(settings.pitch).toFixed(2);
  }
  if (settings.voiceName) els.voiceSelect.value = settings.voiceName;
  els.optBurnSubs.checked = settings.burnSubtitles !== false;
  els.optKeepVideoAudio.checked = settings.keepVideoAudio !== false;
  if (settings.voiceSource) els.optVoiceSource.value = settings.voiceSource;
  renderSegments();
  renderTimeline();
}

function saveProject() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projectData()));
    toast('Project saved in this browser. Recordings and the video file are not stored — keep the originals.');
  } catch (err) {
    toast('Could not save: ' + err.message);
  }
}
els.btnSave.addEventListener('click', saveProject);

els.btnLoad.addEventListener('click', () => {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) { toast('No saved project in this browser yet.'); return; }
  try {
    applyProject(JSON.parse(raw));
    toast('Saved project loaded.');
  } catch (err) {
    toast('Saved project is unreadable: ' + err.message);
  }
});

els.btnExportJson.addEventListener('click', () => {
  download(
    new Blob([JSON.stringify(projectData(), null, 2)],
      { type: 'application/json' }),
    baseName() + '-voiceover-project.json');
});

els.fileImportJson.addEventListener('change', async () => {
  const file = els.fileImportJson.files[0];
  els.fileImportJson.value = '';
  if (!file) return;
  try {
    applyProject(JSON.parse(await file.text()));
    toast('Project imported from ' + file.name + '.');
  } catch (err) {
    toast('Import failed: ' + err.message);
  }
});

/* ================================================================== */
/* Export: canvas picture + mixed audio -> WebM                        */
/* ================================================================== */

let audioCtx = null;
let videoSourceNode = null;
let monitorGain = null;
let exportGain = null;

// createMediaElementSource may only be called once per element, so the
// graph is built lazily on first export and kept for the page lifetime.
// After that, normal playback is monitored through monitorGain.
function ensureAudioGraph() {
  if (audioCtx) return audioCtx;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) throw new Error('Web Audio is not available in this browser.');
  audioCtx = new Ctx();
  videoSourceNode = audioCtx.createMediaElementSource(els.video);
  monitorGain = audioCtx.createGain();
  exportGain = audioCtx.createGain();
  videoSourceNode.connect(monitorGain);
  monitorGain.connect(audioCtx.destination);
  videoSourceNode.connect(exportGain);
  return audioCtx;
}

els.videoVolume.addEventListener('input', () => {
  if (monitorGain) monitorGain.gain.value = Number(els.videoVolume.value);
});

function pickVideoMime() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

function drawExportFrame(ctx2d, canvas) {
  const vw = els.video.videoWidth || canvas.width;
  const vh = els.video.videoHeight || canvas.height;
  ctx2d.fillStyle = '#000';
  ctx2d.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(canvas.width / vw, canvas.height / vh);
  const w = vw * scale;
  const h = vh * scale;
  ctx2d.drawImage(els.video, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);

  if (!els.optBurnSubs.checked) return;
  const active = core.activeSegmentAt(state.segments, els.video.currentTime);
  if (!active || !active.text.trim()) return;

  const fontSize = Math.max(20, Math.round(canvas.height * 0.042));
  ctx2d.font = '600 ' + fontSize + 'px "Noto Sans Bengali", "Hind Siliguri", sans-serif';
  ctx2d.textAlign = 'center';
  ctx2d.textBaseline = 'bottom';

  const maxWidth = canvas.width * 0.88;
  const lines = [];
  active.text.trim().split('\n').forEach((paragraph) => {
    let line = '';
    paragraph.split(/\s+/).forEach((word) => {
      const trial = line ? line + ' ' + word : word;
      if (ctx2d.measureText(trial).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = trial;
      }
    });
    if (line) lines.push(line);
  });

  const lineHeight = fontSize * 1.35;
  const blockHeight = lines.length * lineHeight;
  const widest = Math.max(...lines.map((l) => ctx2d.measureText(l).width));
  const padX = fontSize * 0.6;
  const padY = fontSize * 0.35;
  const boxY = canvas.height - canvas.height * 0.05 - blockHeight - padY * 2;
  ctx2d.fillStyle = 'rgba(0,0,0,0.72)';
  ctx2d.beginPath();
  const boxX = (canvas.width - widest) / 2 - padX;
  const boxW = widest + padX * 2;
  const boxH = blockHeight + padY * 2;
  if (typeof ctx2d.roundRect === 'function') {
    ctx2d.roundRect(boxX, boxY, boxW, boxH, 10);
  } else {
    ctx2d.rect(boxX, boxY, boxW, boxH);
  }
  ctx2d.fill();
  ctx2d.fillStyle = '#fff';
  lines.forEach((line, i) => {
    ctx2d.fillText(line, canvas.width / 2,
      boxY + padY + lineHeight * (i + 1) - fontSize * 0.25);
  });
}

let exportCancel = null;

els.btnCancelExport.addEventListener('click', () => {
  if (exportCancel) exportCancel();
});

els.btnExport.addEventListener('click', async () => {
  if (state.exporting) return;
  if (!els.video.src || !state.duration) {
    toast('Load a video first. · আগে ভিডিও লোড করুন।');
    return;
  }
  const voiceSource = els.optVoiceSource.value;
  const recordedSegments = state.segments.filter((s) => s.recordingBlob);
  if (voiceSource === 'segments' && !recordedSegments.length) {
    toast('No segment has a recorded voice yet. Record voices, or pick another voice source.');
    return;
  }
  if (voiceSource === 'track' && !state.trackBlob) {
    toast('No full track recorded yet. Record one, or pick another voice source.');
    return;
  }
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
    toast('This browser cannot record canvas video. Try a recent Chrome, Edge or Firefox.');
    return;
  }

  stopPreview();
  state.exporting = true;
  els.btnExport.disabled = true;
  els.btnCancelExport.disabled = false;
  els.exportResult.hidden = true;
  els.exportProgress.hidden = false;
  els.exportProgress.value = 0;
  els.exportStatus.textContent = 'Preparing export…';

  const scheduledSources = [];
  let micStream = null;
  let rafId = null;
  let cancelled = false;

  try {
    const ctx = ensureAudioGraph();
    await ctx.resume();
    const destination = ctx.createMediaStreamDestination();
    exportGain.disconnect();
    exportGain.gain.value = els.optKeepVideoAudio.checked ? 1 : 0;
    exportGain.connect(destination);
    monitorGain.gain.value = Number(els.videoVolume.value);

    // Voice sources are decoded/scheduled against the export start so
    // each recorded line lands on its segment.
    const startAt = ctx.currentTime + 0.35;
    if (voiceSource === 'segments') {
      for (const seg of recordedSegments) {
        const buffer = await ctx.decodeAudioData(await seg.recordingBlob.arrayBuffer());
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(destination);
        source.connect(ctx.destination);
        source.start(startAt + seg.start);
        scheduledSources.push(source);
      }
    } else if (voiceSource === 'track') {
      const buffer = await ctx.decodeAudioData(await state.trackBlob.arrayBuffer());
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.connect(ctx.destination);
      source.start(startAt);
      scheduledSources.push(source);
    } else if (voiceSource === 'mic') {
      micStream = await getMicStream();
      const source = ctx.createMediaStreamSource(micStream);
      source.connect(destination); // not monitored: avoids feedback
      scheduledSources.push(source);
      els.exportStatus.textContent = 'Live microphone is on — narrate while the video plays.';
    }

    const canvas = document.createElement('canvas');
    const cap = 1920;
    const scale = Math.min(1, cap / (els.video.videoWidth || cap));
    canvas.width = Math.max(2, Math.round((els.video.videoWidth || 1280) * scale / 2) * 2);
    canvas.height = Math.max(2, Math.round((els.video.videoHeight || 720) * scale / 2) * 2);
    const ctx2d = canvas.getContext('2d');

    const pictureStream = canvas.captureStream(30);
    const combined = new MediaStream([
      ...pictureStream.getVideoTracks(),
      ...destination.stream.getAudioTracks()
    ]);
    const mimeType = pickVideoMime();
    const recorder = new MediaRecorder(combined, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 8_000_000,
      audioBitsPerSecond: 192_000
    });
    const chunks = [];
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size) chunks.push(e.data);
    });
    const recorded = new Promise((resolve) => {
      recorder.addEventListener('stop', () =>
        resolve(new Blob(chunks, { type: recorder.mimeType || 'video/webm' })));
    });

    exportCancel = () => { cancelled = true; finish(); };

    const drawLoop = () => {
      drawExportFrame(ctx2d, canvas);
      const pct = state.duration
        ? Math.min(100, els.video.currentTime / state.duration * 100)
        : 0;
      els.exportProgress.value = pct;
      if (!els.video.ended) {
        els.exportStatus.textContent =
          'Exporting… ' + Math.floor(pct) + '% (' +
          core.formatClock(els.video.currentTime) + ' / ' +
          core.formatClock(state.duration) + ')';
      }
      rafId = requestAnimationFrame(drawLoop);
    };

    let finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      els.video.pause();
      if (recorder.state !== 'inactive') recorder.stop();
    }
    els.video.addEventListener('ended', finish, { once: true });

    els.video.pause();
    els.video.currentTime = 0;
    els.video.muted = false;
    els.video.volume = 1;
    drawExportFrame(ctx2d, canvas);
    recorder.start(500);
    drawLoop();

    // Small delay so the first scheduled voice lines up with frame one.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await els.video.play();

    const blob = await recorded;
    els.video.removeEventListener('ended', finish);

    if (cancelled) {
      els.exportStatus.textContent = 'Export cancelled. Nothing was saved.';
    } else {
      const url = URL.createObjectURL(blob);
      els.exportPreview.src = url;
      els.exportDownload.href = url;
      els.exportDownload.download = baseName() + '-voiceover.webm';
      els.exportResult.hidden = false;
      els.exportStatus.textContent =
        'Export ready — ' + (blob.size / 1024 / 1024).toFixed(1) + ' MB WebM.';
      toast('Export finished. Download the WebM below.');
    }
  } catch (err) {
    els.exportStatus.textContent = 'Export failed: ' + err.message;
    toast('Export failed: ' + err.message);
  } finally {
    if (rafId) cancelAnimationFrame(rafId);
    scheduledSources.forEach((source) => {
      try { source.stop(); } catch (_) { /* already stopped */ }
      try { source.disconnect(); } catch (_) { /* already gone */ }
    });
    if (micStream) micStream.getTracks().forEach((track) => track.stop());
    if (exportGain) exportGain.disconnect();
    exportCancel = null;
    state.exporting = false;
    els.btnExport.disabled = false;
    els.btnCancelExport.disabled = true;
    els.exportProgress.hidden = true;
    setPlayIcon();
  }
});

/* ================================================================== */
/* Init                                                                */
/* ================================================================== */

renderSegments();
renderTimeline();
els.timeLabel.textContent = '0:00.0 / 0:00.0';
