import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import {
  VIBES, MEME_MOMENTS, LEVELS_ALL, MAX_PLAY_SECONDS, loadMemes, usable, fileForRequest, publicClip,
  candidatesFor, rulePick, pickMeme, buildMemePrompt, parseMemePick,
} from '../server/memes.js';
import { Session, buildUserPrompt } from '../server/humor.js';
import { analyze } from '../server/laugh.js';

const { clips } = loadMemes();
const seq = (...n) => { let i = 0; return () => n[i++ % n.length]; };

// ---------- the reviewed catalogue (humor/memes.json) ----------
test('the catalogue exists and every clip was measured', () => {
  assert.ok(clips.length > 100, 'expected the reviewed catalogue in humor/memes.json');
  for (const c of clips) {
    assert.ok(c.id && c.file && c.hash, `${c.file}: id/file/hash`);
    assert.ok(c.seconds > 0, `${c.file}: length`);
    assert.ok(c.gain > 0.1 && c.gain < 3, `${c.file}: gain ${c.gain}`);
    assert.ok(c.offset >= 0 && c.offset <= 1.5, `${c.file}: offset`);
  }
});

test('every enabled clip is tagged with known vibes, moments and levels, and is safe and roastable', () => {
  const on = usable(clips);
  assert.ok(on.length > 50);
  for (const c of on) {
    assert.ok(c.title && c.description, `${c.file}: title/description`);
    assert.ok(c.vibes.length && c.vibes.every((v) => VIBES.includes(v)), `${c.file}: vibes ${c.vibes}`);
    assert.ok(c.moments.length && c.moments.every((m) => MEME_MOMENTS.includes(m)), `${c.file}: moments ${c.moments}`);
    assert.ok(c.levels.length && c.levels.every((l) => LEVELS_ALL.includes(l)), `${c.file}: levels ${c.levels}`);
    assert.equal(c.safe, true, `${c.file} is enabled but not safe`);
    assert.equal(c.roastable, true, `${c.file} is enabled but not roastable`);
  }
});

test('every disabled clip says why, and nothing unsafe is enabled', () => {
  for (const c of clips.filter((x) => !x.enabled)) assert.ok(c.note, `${c.file}: disabled without a reason`);
  for (const c of clips.filter((x) => x.safe === false)) assert.equal(c.enabled, false, `${c.file} is unsafe but enabled`);
});

test('the catalogue never stores the words of an unsafe clip (it may be committed to a public repo)', () => {
  for (const c of clips.filter((x) => x.safe === false)) {
    assert.equal(c.transcript, '[not stored: marked unsafe]', `${c.file} keeps its transcript`);
    assert.equal(c.quote, '', `${c.file} keeps a quote`);
  }
});

test('the clips with slurs, attacks on a person, sexual or self-harm content are all off', () => {
  const off = ['ftc-roast-mp3.mp3', 'this-mf-just-got-roasted.mp3', 'why-are-u-gae.mp3', 'gay_nsbHFzP.mp3',
    'he-s-just-an-old-racist-asshole-that-s-his-deal.mp3', 'peter-griffin-you-stupid-n_FwLkIRO.mp3', 'gachimuchi-aaaahhhh.mp3',
    'wee-weee-weee.mp3', 'anime-girl-voice.mp3', 'fuck.mp3', 'calm-the-fuck-down.mp3', 'no_that_would_be_your.mp3'];
  for (const f of off) {
    const c = clips.find((x) => x.file === f || (x.aliases || []).includes(f));
    assert.ok(c, `${f} should be in the catalogue`);
    assert.equal(c.enabled, false, `${f} must be disabled`);
  }
});

test('every moment type and every level has clips to choose from', () => {
  for (const m of MEME_MOMENTS) assert.ok(usable(clips).filter((c) => c.moments.includes(m)).length >= 10, `few clips for ${m}`);
  for (const l of LEVELS_ALL) assert.ok(usable(clips).filter((c) => c.levels.includes(l)).length >= 20, `few clips for ${l}`);
});

test('duplicate files are folded into one clip', () => {
  const calm = clips.find((c) => c.file === 'calm-down-man (1).mp3' || c.file === 'calm-down-man.mp3');
  assert.equal(calm.aliases.length, 1);
  assert.equal(new Set(clips.map((c) => c.hash)).size, clips.length);
});

test('the enabled clips are on disk (skipped when the sounds folder is not here, e.g. a fresh clone)', (t) => {
  if (!existsSync(new URL('../sounds', import.meta.url))) return t.skip('no sounds folder');
  for (const c of usable(clips)) assert.ok(existsSync(new URL(`../sounds/${c.file}`, import.meta.url)), `${c.file} missing`);
});

// ---------- serving clips safely ----------
test('only enabled catalogued files (or their duplicates) can be served: nothing else on disk', () => {
  const on = usable(clips)[0];
  assert.equal(fileForRequest(clips, on.file), on.file);
  const dup = clips.find((c) => c.enabled && c.aliases.length);
  if (dup) assert.equal(fileForRequest(clips, dup.aliases[0]), dup.file);
  for (const bad of ['../.env', '..\\.env', '../server/index.js', '/etc/passwd', 'ftc-roast-mp3.mp3', '', 'nope.mp3']) {
    assert.equal(fileForRequest(clips, bad), null, `served ${bad}`);
  }
});

test('publicClip gives the page a safe url, the loudness, the start offset and a capped play length', () => {
  const c = publicClip({ id: 'x', title: 'T', file: 'a b?#c.mp3', seconds: 30, offset: 0.4, gain: 0.5, transcript: 'hello', vibes: ['silly'] });
  assert.equal(c.url, '/memes/a%20b%3F%23c.mp3');
  assert.equal(c.playSeconds, MAX_PLAY_SECONDS); // a 30 s song is cut to 8 s
  assert.equal(c.offset, 0.4);
  assert.equal(c.gain, 0.5);
  assert.equal(publicClip({ id: 'y', title: 'S', file: 's.mp3', seconds: 1.2, offset: 0.2 }).playSeconds, 1); // short clips play whole
  assert.equal(publicClip({ id: 'z', title: 'Z', file: 'z.mp3', seconds: 0.1, offset: 0 }).playSeconds, 0.3); // never zero
});

test('the reviewed quote wins over a misheard transcript, and an empty quote hides it', () => {
  assert.equal(publicClip({ id: 'f', title: 'FAHHH', file: 'f.mp3', seconds: 1, transcript: '2', quote: 'FAHHH!' }).quote, 'FAHHH!');
  assert.equal(publicClip({ id: 'm', title: 'Music', file: 'm.mp3', seconds: 9, transcript: 'Music.', quote: '' }).quote, '');
  assert.equal(publicClip({ id: 'n', title: 'New clip', file: 'n.mp3', seconds: 1, transcript: 'Hello there.' }).quote, 'Hello there.'); // not reviewed yet
  const fahh = clips.find((c) => c.file === 'fahhhhh.mp3');
  assert.equal(publicClip(fahh).quote, 'FAHHH!'); // the real catalogue: no more "2" on stage
});

// ---------- choosing a clip ----------
const fake = [
  { id: 'a', file: 'a.mp3', title: 'Crash gentle', enabled: true, moments: ['crash'], levels: ['gentle'], vibes: ['sad'] },
  { id: 'b', file: 'b.mp3', title: 'Crash savage', enabled: true, moments: ['crash'], levels: ['savage'], vibes: ['mocking'] },
  { id: 'c', file: 'c.mp3', title: 'Any', enabled: true, moments: ['general'], levels: ['gentle', 'spicy', 'savage'], vibes: ['silly'] },
  { id: 'd', file: 'd.mp3', title: 'Off', enabled: false, moments: ['crash'], levels: ['savage'], vibes: ['mocking'] },
];

test('candidates follow the moment type and the level, and fall back rather than come back empty', () => {
  assert.deepEqual(candidatesFor(fake, { type: 'crash', level: 'savage' }).map((c) => c.id), ['b']); // d is disabled
  assert.deepEqual(candidatesFor(fake, { type: 'crash', level: 'spicy' }).map((c) => c.id), ['a', 'b']); // level falls away
  assert.deepEqual(candidatesFor(fake, { type: 'silence', level: 'spicy' }).map((c) => c.id), ['c']); // general clips
  assert.deepEqual(candidatesFor(fake, { type: 'nonsense' }).map((c) => c.id), ['c']);
  assert.deepEqual(candidatesFor([], { type: 'crash' }), []);
});

test('the tag pick avoids clips played recently, unless nothing else fits', () => {
  assert.equal(rulePick(fake, { type: 'crash', level: 'spicy', recent: ['a'] }, () => 0).id, 'b');
  assert.equal(rulePick(fake, { type: 'crash', level: 'savage', recent: ['b'] }, () => 0).id, 'b'); // only one fits
  assert.equal(rulePick([], { type: 'crash' }), null);
});

test('with words, the model picks among fitting clips; its choice is used', async () => {
  const calls = [];
  const chat = async (args) => { calls.push(args); return { text: '{"id":"c"}' }; };
  const r = await pickMeme({ type: 'crash', moment: 'I drove into the ocean', level: 'spicy' }, { chat, clips: fake });
  assert.equal(r.clip.id, 'c');
  assert.equal(r.by, 'ai');
  assert.match(calls[0].user, /I drove into the ocean/);
  assert.match(calls[0].user, /a \| Crash gentle/);
  assert.doesNotMatch(calls[0].user, /d \| Off/); // disabled clips are never offered
});

test('without words, or when the model fails or invents an id, the pick falls back to tags', async () => {
  let called = 0;
  const chat = async () => { called++; return { text: '{"id":"zzz"}' }; };
  const noWords = await pickMeme({ type: 'crash', level: 'savage' }, { chat, clips: fake, rand: () => 0 });
  assert.equal(called, 0, 'a scream or crash with no words needs no model call');
  assert.equal(noWords.by, 'rule');
  const invented = await pickMeme({ type: 'crash', moment: 'oops I crashed', level: 'savage' }, { chat, clips: fake, rand: () => 0 });
  assert.equal(invented.by, 'rule');
  const broken = await pickMeme({ type: 'crash', moment: 'oops', level: 'savage' }, { chat: async () => { throw new Error('401'); }, clips: fake });
  assert.equal(broken.by, 'rule');
  assert.equal(await pickMeme({ type: 'crash', moment: 'x y z' }, { chat, clips: [] }), null);
});

test('parseMemePick only accepts an id from the shortlist', () => {
  assert.equal(parseMemePick('{"id":"a"}', fake).id, 'a');
  assert.equal(parseMemePick('{"id":"nope"}', fake), null);
  assert.equal(parseMemePick('garbage', fake), null);
});

test('the clip prompt carries the moment, what was heard, and each clip\'s tags', () => {
  const p = buildMemePrompt({ moment: 'I lost again', transcript: 'no no no', type: 'rage_quit', level: 'savage' }, fake.slice(0, 2));
  assert.match(p, /rage_quit, roast level savage\): I lost again/);
  assert.match(p, /Heard just before: "no no no"/);
  assert.match(p, /b \| Crash savage \| mocking/);
});

// ---------- the session remembers what played; AI roasts set up the clip ----------
test('a session remembers the last 12 clips, without duplicates', () => {
  const s = new Session();
  for (let i = 0; i < 20; i++) s.noteMeme(`m${i}`);
  s.noteMeme('m15');
  assert.equal(s.recentMemes.length, 12);
  assert.equal(s.recentMemes.at(-1), 'm15');
  assert.equal(s.recentMemes.filter((x) => x === 'm15').length, 1);
});

test('an AI roast that comes with a clip is told to set it up and match its vibe', () => {
  const ctx = { momentType: 'typed', moment: 'I crashed', meme: { title: 'Sonic: too slow', quote: "You're too slow", vibes: ['mocking'] } };
  const u = buildUserPrompt(ctx, 'spicy', 'crash', null, false, 'self', 'announcer');
  assert.match(u, /a sound clip plays: "Sonic: too slow", which says "You're too slow" \(vibe: mocking\)/);
  assert.match(u, /sets up that clip and matches its vibe/);
  assert.doesNotMatch(buildUserPrompt({ momentType: 'typed', moment: 'x' }, 'spicy', 'crash', null, false, 'self'), /sound clip/);
});

// ---------- the report ranks your clips ----------
test('the laugh report ranks the clips by laughs, best first', () => {
  const T = '2026-12-04T10:00:00Z';
  const roast = (id, meme, memeTitle, role = 'roast') => ({ ts: T, type: 'roast', id, tester: 'sam', session: 1, mode: 'meme', meme, memeTitle, memeRole: role, roast: memeTitle, moment: 'm', roastStartMs: 400 });
  const laugh = (id, laughScore) => ({ ts: T, type: 'laugh', id, laughScore });
  const a = analyze([roast('1', 'a', 'Too slow'), laugh('1', 3), roast('2', 'b', 'Bruh'), laugh('2', 1), roast('3', 'a', 'Too slow'), laugh('3', 2),
    roast('4', 'c', 'Setup clip', 'setup'), laugh('4', 3), roast('5', 'd', 'Unrated')]);
  assert.deepEqual(a.byClip.map((g) => [g.key, g.avg]), [['Too slow', 2.5], ['Bruh', 1]]); // setups and unrated clips are left out
});
