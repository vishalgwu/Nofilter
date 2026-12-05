// Scans your own sound clips (sounds/ at the project root) so they can be used as roasts.
//   node --env-file=.env scripts/scan-memes.mjs           scan new or changed clips (cached ones are skipped)
//   node --env-file=.env scripts/scan-memes.mjs --retag   keep the transcripts, ask the model to tag everything again
// For every clip it: measures length, loudness and the silence at the start; transcribes what is said;
// and asks the model to describe it and tag it (vibe, the moments it fits, roast level, safe for a stream).
// The result is humor/memes.json. Your audio files are never changed: the page plays them with a per-clip
// gain and start offset instead. You can edit memes.json by hand: set "enabled": false to retire a clip.

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodedSeconds } from './audio-polish.mjs';
import { chatStream } from '../server/llm.js';
import { VIBES, MEME_MOMENTS, LEVELS_ALL } from '../server/memes.js';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, process.env.MEMES_DIR || 'sounds');
const OUT = path.join(ROOT, 'humor', 'memes.json');
const KEY = process.env.OPENAI_API_KEY;
const DG = process.env.DEEPGRAM_API_KEY;
if (!KEY && !DG) { console.error('Need DEEPGRAM_API_KEY (to transcribe) and OPENAI_API_KEY (to tag) in .env'); process.exit(1); }
const retag = process.argv.includes('--retag');

const old = JSON.parse(await readFile(OUT, 'utf8').catch(() => '{"clips":[]}'));
const byHash = new Map(old.clips.map((c) => [c.hash, c]));

// ---------- measuring ----------
async function stderrOf(args) {
  try { return (await run('ffmpeg', ['-hide_banner', '-nostats', ...args], { maxBuffer: 1 << 24 })).stderr; } catch (e) { return e.stderr || ''; }
}
async function measure(file) {
  const seconds = await decodedSeconds(file);
  const vol = await stderrOf(['-i', file, '-af', 'volumedetect', '-f', 'null', '-']);
  const mean = Number(vol.match(/mean_volume: (-?[\d.]+)/)?.[1]);
  const max = Number(vol.match(/max_volume: (-?[\d.]+)/)?.[1]);
  // silence at the very start (so a clip starts the instant it is played)
  const sil = await stderrOf(['-i', file, '-af', 'silencedetect=noise=-45dB:d=0.05', '-f', 'null', '-']);
  const first = sil.match(/silence_start: (-?[\d.]+)[\s\S]*?silence_end: ([\d.]+)/);
  const offset = first && Number(first[1]) <= 0.01 ? Math.min(Number(first[2]), 1.5) : 0;
  // play every clip at about the same loudness, never pushing a peak over -1 dB
  const gainDb = Math.max(-14, Math.min(8, -18 - mean, -1 - max));
  return { seconds: Number(seconds.toFixed(2)), meanDb: mean, maxDb: max, offset: Number(offset.toFixed(2)), gain: Number((10 ** (gainDb / 20)).toFixed(3)) };
}

// Transcribe with Deepgram (the project's speech-to-text, and it detects the language), or OpenAI as a fallback.
async function transcribe(file) {
  if (DG) {
    try {
      const res = await fetch('https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&detect_language=true', {
        method: 'POST', headers: { Authorization: `Token ${DG}`, 'Content-Type': 'audio/mpeg' }, body: await readFile(file),
      });
      if (res.ok) {
        const ch = (await res.json()).results?.channels?.[0];
        return { transcript: String(ch?.alternatives?.[0]?.transcript || '').trim(), heardLanguage: ch?.detected_language || null };
      }
    } catch { /* try OpenAI */ }
  }
  if (!KEY) return { transcript: '', error: 'transcription failed' };
  return transcribeOpenAI(file);
}

async function transcribeOpenAI(file) {
  const form = new FormData();
  form.append('model', 'gpt-4o-mini-transcribe');
  form.append('file', new Blob([await readFile(file)], { type: 'audio/mpeg' }), path.basename(file));
  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: form });
  if (!res.ok) return { transcript: '', error: `transcribe ${res.status}` };
  return { transcript: String((await res.json()).text || '').trim() };
}

// ---------- tagging ----------
const TAG_SYSTEM = `You catalogue short audio clips (meme sounds, movie and TV lines, songs, sound effects) for a live roasting app
that reacts to people playing video games. For each clip you get its file name, its length and what speech-to-text heard
(often empty or wrong for music and effects, so trust the file name too). Reply with JSON only:
{"clips":[{"id":"...","title":"short human name","description":"what it is and how it sounds, one sentence",
"kind":"speech|music|sfx|mixed","language":"english|hindi|spanish|other|none",
"vibes":[...],"moments":[...],"levels":[...],"roastable":true,"safe":true,"note":"why not, if roastable or safe is false"}]}
vibes: 1-3 of ${VIBES.join(', ')}.
moments: 1-4 of ${MEME_MOMENTS.join(', ')} (which game moments this clip would be a funny reaction to; general = anything).
levels: which roast levels fit (gentle = soft teasing, spicy = sharper, savage = over the top).
roastable: false if it would not work as a reaction (too long a song with no hook, background music, unclear).
safe: false if it has slurs, sexual content, hate, real violence, or strong swearing in any language (mild words like "hell" are fine).`;

async function tagBatch(batch) {
  const user = batch.map((c) => `id: ${c.id} | file: ${c.file} | ${c.seconds}s | heard: "${(c.transcript || '').slice(0, 300)}"`).join('\n');
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await chatStream({ model: 'gpt-4.1-mini', system: TAG_SYSTEM, user, maxTokens: 4000, temperature: 0.2, json: true, timeoutMs: 60000 });
    try {
      const list = JSON.parse(out.text).clips;
      if (Array.isArray(list)) return new Map(list.map((t) => [t.id, t]));
    } catch { /* try once more */ }
  }
  return new Map();
}
const pick = (xs, allowed) => [...new Set((Array.isArray(xs) ? xs : []).filter((x) => allowed.includes(x)))];

// ---------- main ----------
const files = (await readdir(DIR)).filter((f) => /\.(mp3|wav|ogg|m4a)$/i.test(f)).sort();
const seen = new Map(); // hash -> clip (duplicates become aliases)
const clips = [];
let measured = 0, transcribed = 0;
const queue = [];
for (const file of files) {
  const full = path.join(DIR, file);
  const hash = createHash('md5').update(await readFile(full)).digest('hex').slice(0, 12);
  if (seen.has(hash)) { seen.get(hash).aliases.push(file); continue; }
  const cached = byHash.get(hash);
  const clip = cached ? { ...cached, file, aliases: [] } : { id: `m${hash.slice(0, 8)}`, hash, file, aliases: [] };
  seen.set(hash, clip);
  clips.push(clip);
  if (!cached) queue.push(clip);
}
console.log(`${files.length} files, ${clips.length} unique clips, ${queue.length} new to measure and transcribe`);

// measure + transcribe new clips, 6 at a time
for (let i = 0; i < queue.length; i += 6) {
  await Promise.all(queue.slice(i, i + 6).map(async (c) => {
    const full = path.join(DIR, c.file);
    Object.assign(c, await measure(full)); measured++;
    Object.assign(c, await transcribe(full)); transcribed++;
  }));
  process.stdout.write(`\r  measured and transcribed ${Math.min(i + 6, queue.length)}/${queue.length}`);
}
if (queue.length) console.log();

const save = () => writeFile(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), dir: path.relative(ROOT, DIR), clips }, null, 2) + '\n');
await save(); // measurements and transcripts are kept even if tagging fails below

// tag clips that are new (or everything with --retag), 15 per request
const toTag = clips.filter((c) => retag || !c.title);
for (let i = 0; i < toTag.length; i += 15) {
  const batch = toTag.slice(i, i + 15);
  let tags = new Map();
  try {
    tags = await tagBatch(batch);
  } catch (err) {
    console.error(`\nTagging stopped: ${err.message} Measurements and transcripts are saved; fix the key and run this again.`);
    break;
  }
  for (const c of batch) {
    const t = tags.get(c.id);
    if (!t) continue;
    c.title = String(t.title || c.file).slice(0, 60);
    c.description = String(t.description || '').slice(0, 200);
    c.kind = ['speech', 'music', 'sfx', 'mixed'].includes(t.kind) ? t.kind : 'mixed';
    c.language = String(t.language || 'other');
    c.vibes = pick(t.vibes, VIBES);
    c.moments = pick(t.moments, MEME_MOMENTS);
    c.levels = pick(t.levels, LEVELS_ALL);
    c.roastable = t.roastable !== false;
    c.safe = t.safe !== false;
    c.note = t.note ? String(t.note).slice(0, 160) : undefined;
    if (c.enabled === undefined) c.enabled = c.roastable && c.safe; // you can flip this by hand later
    // never keep the words of an unsafe clip in the catalogue (it may be committed to a public repo)
    if (!c.safe) { c.transcript = '[not stored: marked unsafe]'; c.quote = ''; }
  }
  await save(); // progress is kept batch by batch
  process.stdout.write(`\r  tagged ${Math.min(i + 15, toTag.length)}/${toTag.length}`);
}
if (toTag.length) console.log();

const untagged = clips.filter((c) => !c.title).length;
await save();

// Only enabled clips may go into git (and so online). Disabled clips (unsafe or unidentified) and duplicate copies
// stay on this computer. Rewritten on every run, so enabling or disabling a clip and re-running keeps it right.
const escapeGlob = (name) => name.replace(/[\\[\]*?!#]/g, (ch) => `\\${ch}`);
const allowed = clips.filter((c) => c.enabled).map((c) => `!${escapeGlob(c.file)}`);
await writeFile(path.join(DIR, '.gitignore'), [
  '# Generated by scripts/scan-memes.mjs: only the enabled clips are committed.',
  '# Disabled clips (unsafe or unidentified) and duplicate copies stay on this computer only.',
  '*', '!.gitignore', ...allowed, '',
].join('\n'));
const on = clips.filter((c) => c.enabled);
console.log(`Saved ${path.relative(ROOT, OUT)}: ${clips.length} clips, ${on.length} enabled, ${clips.length - on.length} disabled${untagged ? `, ${untagged} could not be tagged (run again)` : ''}`);
