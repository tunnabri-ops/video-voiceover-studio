# Video Voiceover Studio

Write a timed Bangla or English voiceover script over your own video,
preview it with text-to-speech, record your real voice, and export a
finished WebM — entirely in the browser. No uploads, no account, no
server: the video file never leaves your device.

**ভিডিও ভয়েসওভার স্টুডিও** — নিজের ভিডিওর উপর বাংলা বা ইংরেজি
ভয়েসওভার স্ক্রিপ্ট লিখুন, টেক্সট-টু-স্পিচ দিয়ে প্রিভিউ শুনুন, নিজের
কণ্ঠ রেকর্ড করুন, তারপর সাবটাইটেলসহ WebM ভিডিও এক্সপোর্ট করুন।
সবকিছু ব্রাউজারেই চলে; ফাইল কোথাও আপলোড হয় না।

## Features

- **Load any local video** by file picker or drag-and-drop (object URL,
  nothing is uploaded).
- **Timed script segments** — add a segment at the playhead, edit start
  and end seconds, duplicate or delete lines, shift the whole script
  earlier or later. Each card shows word count, estimated spoken length
  (≈130 words/minute) and a fits / tight / too-long indicator, and
  overlapping neighbours are flagged.
- **Timeline** with one block per segment (green once a voice is
  recorded), click to seek, live playhead, and the active segment is
  highlighted in the list, on the timeline, and as a subtitle overlay
  on the video.
- **Text-to-speech preview** — voices are listed Bangla (`bn-BD`) first,
  then English, with rate and pitch controls. *Preview with voice*
  plays the video and speaks each line when its moment arrives; a
  single line can be spoken from its card.
- **Record your own voice** with the microphone, either per segment
  (video seeks to the segment and plays muted while you read the line)
  or as one full track recorded against playback from the start.
  Recordings can be played back, downloaded (full track), or removed.
- **Subtitle import/export** — import SRT or WebVTT as segments
  (markup, cue ids and settings are handled; malformed blocks are
  skipped), export the script back to SRT or VTT.
- **Project save/load** — script and settings in `localStorage`, plus
  JSON export/import to move a project between browsers or share it.
- **WebM export** — the video is replayed through a canvas while
  recorded segment voices, the full track, or a live microphone are
  mixed with the original sound through Web Audio, then recorded with
  `MediaRecorder`. Subtitles can be burned into the picture. Progress
  and cancel are built in, and the result can be previewed before
  download.

## Honest limits

These are browser platform limits, stated plainly instead of hidden:

- **Preview voice is not in the export.** Web pages cannot capture
  `speechSynthesis` audio into a file in current browsers. If you want
  narration inside the exported video, record your own voice (per
  segment, full track, or live during export). The UI says this where
  it matters; nothing is faked.
- **Bangla text-to-speech needs a Bangla voice on the device.** If no
  `bn-BD` voice is installed, the studio warns you and Bangla lines may
  be read with an English voice or skipped. Installing a Bangla voice
  in your operating system fixes it.
- **Export runs in real time.** It records playback as it happens, so
  a 2-minute video takes 2 minutes, and the tab should stay in front.
  Output is WebM (VP9/VP8 + Opus), capped at 1920 px wide, 8 Mbps.
- **Microphone and export need a secure context** — HTTPS or
  `localhost`. Opening the page as a plain `file://` may block the
  microphone in some browsers; serve the folder instead (see below).
- **Projects do not store media.** Saved/JSON projects keep the script
  and settings only — not the video file or voice recordings. Keep the
  originals and re-load them.
- Video formats depend on what your browser can play (MP4/WebM in
  practice). Very large files are limited by device memory.

## Run it

Any static file server works. From this folder:

```sh
npx serve .
# or
python3 -m http.server 8000
```

Then open the printed URL. For publishing, drop the folder on GitHub
Pages, Cloudflare Pages, Netlify, or any static host — there is no
build step and no backend.

## Tests

Pure logic (subtitle parsing/formatting, segment timing, speech-length
estimation) lives in `js/core.js` and is covered by Node's built-in
test runner:

```sh
npm test
# equivalent to: node --test tests/*.test.js
```

## Project layout

```
index.html        Page structure
css/styles.css    Dark studio theme
js/core.js        Pure logic: SRT/VTT, timing, estimation (tested)
js/app.js         Browser app: video, TTS, recording, export
tests/            Node test suite for js/core.js
```

## License

MIT — see [LICENSE](LICENSE).
