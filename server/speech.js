// The voice. As soon as a roast's text exists the server starts the text-to-speech request
// (ElevenLabs, OpenAI as fallback) and buffers the audio in a "tee". The browser's request for
// the audio then attaches to that tee: it gets what has already arrived, then the live rest.
// So the voice request overlaps the browser round trip, and a replay costs nothing.
// Stage 2: every character in humor/cast.json has its own voice and its own tuning.

import { CHARACTERS, DEFAULT_CHARACTER, isCharacter, chooseVoice } from './cast.js';

export class AudioTee {
  constructor() {
    this.chunks = [];
    this.done = false;
    this.error = null;
    this.subs = new Set();
  }

  push(chunk) {
    this.chunks.push(chunk);
    for (const s of this.subs) s.onChunk(chunk);
  }

  end(err = null) {
    this.done = true;
    this.error = err;
    for (const s of this.subs) s.onEnd(err);
    this.subs.clear();
  }

  // Replays what we have, then follows live. Returns an unsubscribe function.
  subscribe(sub) {
    for (const c of this.chunks) sub.onChunk(c);
    if (this.done) { sub.onEnd(this.error); return () => {}; }
    this.subs.add(sub);
    return () => this.subs.delete(sub);
  }
}

const jobs = new Map(); // roast id -> job (also guarantees we only ever voice text we wrote)
const MAX_JOBS = 60;

// ---------- who is each character? ----------
// character id -> { voiceId, name }, filled in once from the account's voice list.
const castVoices = new Map();
let castLoading = null;

async function loadCastVoices() {
  const res = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY } });
  if (!res.ok) throw new Error(`ElevenLabs voices ${res.status}`);
  const { voices = [] } = await res.json();
  for (const [id, c] of Object.entries(CHARACTERS)) {
    // ELEVENLABS_VOICE_ID (optional) still overrides the Classic voice, as before the cast existed
    if (id === DEFAULT_CHARACTER && process.env.ELEVENLABS_VOICE_ID) {
      castVoices.set(id, { voiceId: process.env.ELEVENLABS_VOICE_ID, name: 'custom' });
      continue;
    }
    const v = chooseVoice(voices, c.voice);
    if (v) castVoices.set(id, { voiceId: v.voice_id, name: v.name });
  }
  console.log('Cast: ' + [...castVoices].map(([id, v]) => `${id}=${v.name.split(' - ')[0]}`).join(', '));
}

// Resolve every character's voice (once; later calls reuse the result).
export function resolveCastVoices() {
  if (!castLoading) castLoading = loadCastVoices().catch((err) => { castLoading = null; throw err; });
  return castLoading;
}

export const voiceName = (character) => castVoices.get(isCharacter(character) ? character : DEFAULT_CHARACTER)?.name || null;

// ---------- the two voice providers ----------
async function elevenStream(text, character) {
  await resolveCastVoices();
  const v = castVoices.get(character) || castVoices.get(DEFAULT_CHARACTER);
  if (!v) throw new Error('No ElevenLabs voice available');
  return fetch(`https://api.elevenlabs.io/v1/text-to-speech/${v.voiceId}/stream?output_format=mp3_44100_64`, {
    method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({
      text,
      model_id: 'eleven_flash_v2_5',
      voice_settings: CHARACTERS[character].settings, // stability, similarity and speed tuned per character
    }),
  });
}

function openaiSpeech(text, character) {
  const o = CHARACTERS[character].openai;
  return fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: o.voice,
      input: text,
      instructions: o.instructions, // acting direction for this character
      response_format: 'mp3',
    }),
  });
}

// Open the voice for one piece of text: ElevenLabs first, OpenAI as the fallback. null if both fail.
async function openVoice(text, character) {
  let upstream = null;
  let provider = 'elevenlabs';
  if (process.env.ELEVENLABS_API_KEY) {
    try {
      upstream = await elevenStream(text, character);
      if (!upstream.ok) {
        console.warn('ElevenLabs TTS failed', upstream.status, (await upstream.text()).slice(0, 200));
        upstream = null;
      }
    } catch (err) {
      console.warn('ElevenLabs TTS error', err.message);
      upstream = null;
    }
  }
  if (!upstream && process.env.OPENAI_API_KEY) {
    provider = 'openai';
    try { upstream = await openaiSpeech(text, character); } catch (err) { console.warn('OpenAI TTS error', err.message); }
  }
  return upstream && upstream.ok && upstream.body ? { upstream, provider } : null;
}

// Every mp3 starts with a small ID3 metadata tag. Fine at the start of a stream, but the tag of the SECOND
// segment would land in the middle of the first one and make decoders report "Header missing". So later
// segments are appended without it. (ID3v2: "ID3", version, flags, then the tag size as 4 "syncsafe" bytes.)
export function stripId3(buf) {
  if (buf.length >= 10 && buf.toString('latin1', 0, 3) === 'ID3') {
    const size = ((buf[6] & 0x7f) << 21) | ((buf[7] & 0x7f) << 14) | ((buf[8] & 0x7f) << 7) | (buf[9] & 0x7f);
    const footer = buf[5] & 0x10 ? 10 : 0; // an optional 10-byte footer
    return buf.subarray(10 + size + footer);
  }
  return buf;
}

async function readAll(upstream) {
  const chunks = [];
  const reader = upstream.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }
  return chunks;
}

// A roast is one or more segments, each spoken by its own character (a duet has two).
// Accepts a plain string (spoken by `character`) or [{ text, character }].
export function normalizeSegments(speech, character = DEFAULT_CHARACTER) {
  const list = typeof speech === 'string' ? [{ text: speech, character }] : speech;
  return list
    .filter((seg) => seg && String(seg.text || '').trim())
    .map((seg) => ({ text: String(seg.text), character: isCharacter(seg.character) ? seg.character : DEFAULT_CHARACTER }));
}

async function run(job) {
  const t0 = performance.now();
  // Every segment's request starts NOW, in parallel: while the first plays, the others are already downloading.
  const opened = job.segments.map((seg) => openVoice(seg.text, seg.character));
  const first = await opened[0];
  if (!first) {
    job.tee.end(new Error('The voice failed. Check the ElevenLabs / OpenAI keys.'));
    job.settle();
    return;
  }
  job.provider = first.provider;
  job.settle();
  // the later segments are read in the background and only appended once the first one has finished
  const later = opened.slice(1).map((p) => p.then((o) => (o ? readAll(o.upstream) : [])).catch(() => []));
  try {
    const reader = first.upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (job.firstByteMs == null) job.firstByteMs = Math.round(performance.now() - t0);
      job.tee.push(Buffer.from(value));
    }
    for (const chunks of later) {
      const joined = Buffer.concat(await chunks); // a segment that failed is simply skipped
      if (joined.length) job.tee.push(stripId3(joined));
    }
    job.tee.end();
  } catch (err) {
    job.tee.end(err);
  }
}

// Start voicing a roast right now (does not wait for the audio).
//   speech: a string spoken by `character`, or [{ text, character }, ...] for a multi-voice roast
export function startSpeech(id, speech, character = DEFAULT_CHARACTER) {
  const segments = normalizeSegments(speech, character);
  let settle;
  const job = {
    id, segments, text: segments.map((s) => s.text).join(' '), character: segments[0]?.character || DEFAULT_CHARACTER,
    tee: new AudioTee(), provider: null, firstByteMs: null,
    ready: new Promise((r) => { settle = r; }),
    settle: () => settle(),
  };
  jobs.set(id, job);
  if (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value);
  if (!segments.length) { job.tee.end(new Error('Nothing to say.')); job.settle(); return job; }
  run(job).catch((err) => { job.tee.end(err); job.settle(); });
  return job;
}

export const getSpeech = (id) => jobs.get(id);

// Resolve the voices and open connections before the first roast, so it does not pay for them.
export async function warmSpeech() {
  const t0 = performance.now();
  if (process.env.ELEVENLABS_API_KEY) await resolveCastVoices().catch((e) => console.warn('Voice warm-up failed:', e.message));
  return Math.round(performance.now() - t0);
}

// Used by scripts that make sample files: the exact text-to-speech request for a character.
export const ttsForCharacter = (text, character) => elevenStream(text, character);
