// Your own sound clips as roasts (the sounds/ folder, catalogued by scripts/scan-memes.mjs into humor/memes.json).
// Picks the clip that fits a moment:
//   - moments without words (a scream, a crash, a silence): by tags, instantly
//   - moments with words (something said or typed): the model reads the clip descriptions and picks the best fit
// Pure logic + one injectable model call, so it is tested without the network.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VIBES = ['mocking', 'shocked', 'sad', 'triumphant', 'awkward', 'creepy', 'angry', 'chaotic', 'dramatic',
  'silly', 'disappointed', 'celebration', 'panic', 'calm', 'sarcastic', 'cringe'];
export const MEME_MOMENTS = ['crash', 'scream', 'silence', 'lucky_win', 'rage_quit', 'panic', 'general'];
export const LEVELS_ALL = ['gentle', 'spicy', 'savage'];
export const MAX_PLAY_SECONDS = 8; // a long song or scene is cut (with a fade) so it stays a reaction
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'humor', 'memes.json');

// ---------- the catalogue ----------
let cache = { mtime: 0, clips: [], dir: 'sounds' };
export function loadMemes(file = MANIFEST) {
  try {
    const mtime = statSync(file).mtimeMs;
    if (mtime !== cache.mtime) {
      const data = JSON.parse(readFileSync(file, 'utf8'));
      cache = { mtime, clips: data.clips || [], dir: data.dir || 'sounds' };
    }
  } catch { cache = { mtime: 0, clips: [], dir: 'sounds' }; } // no catalogue yet: memes are simply unavailable
  return cache;
}
export const memesDir = () => path.join(ROOT, loadMemes().dir);
export const usable = (clips) => clips.filter((c) => c.enabled && c.title && c.file);
// What a clip says: the reviewed quote when there is one (speech-to-text mishears short shouts), else the transcript.
export const quoteOf = (c) => String(c.quote ?? c.transcript ?? '');

// The file a clip may be served from (its own name or a duplicate's). Anything else is refused.
export function fileForRequest(clips, name) {
  return clips.find((c) => c.enabled && (c.file === name || (c.aliases || []).includes(name)))?.file || null;
}

// What the page needs to play a clip.
export function publicClip(c) {
  return {
    id: c.id, title: c.title, quote: quoteOf(c).slice(0, 140), vibes: c.vibes || [],
    url: `/memes/${encodeURIComponent(c.file)}`, gain: c.gain ?? 1, offset: c.offset ?? 0,
    playSeconds: Math.max(0.3, Math.min(MAX_PLAY_SECONDS, (c.seconds ?? MAX_PLAY_SECONDS) - (c.offset ?? 0))),
  };
}

// ---------- picking by tags ----------
// Clips for this moment type and level; falls back (level first, then to "general" clips) so there is always one.
export function candidatesFor(clips, { type = 'general', level = 'spicy' } = {}) {
  const pool = usable(clips);
  const t = MEME_MOMENTS.includes(type) ? type : 'general';
  const tiers = [
    pool.filter((c) => c.moments?.includes(t) && c.levels?.includes(level)),
    pool.filter((c) => c.moments?.includes(t)),
    pool.filter((c) => c.moments?.includes('general') && c.levels?.includes(level)),
    pool.filter((c) => c.moments?.includes('general')),
    pool,
  ];
  return tiers.find((x) => x.length) || [];
}

// A random fitting clip that was not played recently.
export function rulePick(clips, { type, level, recent = [] } = {}, rand = Math.random) {
  const all = candidatesFor(clips, { type, level });
  const fresh = all.filter((c) => !recent.includes(c.id));
  const pool = fresh.length ? fresh : all;
  return pool.length ? pool[Math.floor(rand() * pool.length)] : null;
}

// ---------- picking with the model (when there are words to match) ----------
export const MEME_PICK_SYSTEM =
  'You are the sound person on a live roast show for people playing video games. Something just happened. ' +
  'From the list of sound clips, pick the ONE that is the funniest, most fitting reaction to exactly this moment: ' +
  'match what was said or done and its vibe. A clip whose words answer the moment beats a generic one. ' +
  'Reply with JSON only: {"id":"..."}';

export function buildMemePrompt({ moment, transcript, type, level }, clips) {
  const lines = clips.map((c) => `${c.id} | ${c.title} | ${(c.vibes || []).join(', ')} | ${c.description || ''}${quoteOf(c) ? ` | says: "${quoteOf(c).slice(0, 80)}"` : ''}`);
  return [
    `Moment (${type}, roast level ${level}): ${moment || 'a ' + type.replace('_', ' ')}`,
    transcript ? `Heard just before: "${transcript.slice(-200)}"` : '',
    'Clips:',
    ...lines,
  ].filter(Boolean).join('\n');
}

export function parseMemePick(raw, clips) {
  try {
    const id = JSON.parse(raw).id;
    return clips.find((c) => c.id === id) || null;
  } catch { return null; }
}

// Choose a clip for a moment. With words and a model, the model chooses among up to `max` fitting clips; otherwise
// (or if the model fails) a random fitting clip. Returns { clip, by: 'ai' | 'rule', ms } or null with no catalogue.
export async function pickMeme({ type = 'general', moment = '', transcript = '', level = 'spicy', recent = [] }, { chat, clips, max = 45, rand = Math.random } = {}) {
  const all = clips || loadMemes().clips;
  if (!usable(all).length) return null;
  const t0 = performance.now();
  const words = `${moment} ${transcript}`.trim();
  if (chat && words.length >= 3) {
    // the moment's own clips first, then general ones; never the recently played ones
    const own = candidatesFor(all, { type, level }).filter((c) => !recent.includes(c.id));
    const general = usable(all).filter((c) => c.moments?.includes('general') && !recent.includes(c.id) && !own.includes(c));
    const shortlist = [...own, ...general].slice(0, max);
    if (shortlist.length) {
      try {
        const out = await chat({ model: process.env.OPENAI_MODEL || 'gpt-4.1-mini', system: MEME_PICK_SYSTEM,
          user: buildMemePrompt({ moment, transcript, type, level }, shortlist), maxTokens: 30, temperature: 0.3, json: true, timeoutMs: 3000 });
        const clip = parseMemePick(out.text, shortlist);
        if (clip) return { clip, by: 'ai', ms: Math.round(performance.now() - t0) };
      } catch { /* fall back to tags */ }
    }
  }
  const clip = rulePick(all, { type, level, recent }, rand);
  return clip ? { clip, by: 'rule', ms: Math.round(performance.now() - t0) } : null;
}
