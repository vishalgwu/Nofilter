import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARACTERS, CHARACTER_IDS, DUETS, partnerOf, duetSection, matchesVoice, castExamples,
} from '../server/cast.js';
import {
  MODES, MAX_WORDS, DUET_MAX_WORDS, DUET_A_MAX, DUET_B_MAX, countWords, buildSystemPrompt, buildUserPrompt, parseDuets, selectDuet, copiesExample,
} from '../server/humor.js';
import { stripId3, normalizeSegments } from '../server/speech.js';
import { pickPre } from '../client/soundbank.js';

const duetsJson = (list, best) => JSON.stringify({ duets: list.map(([a, b]) => ({ a, b })), best });

// ---------- the cast side of a duet ----------
test('there are four roast modes, including duet', () => {
  assert.deepEqual(MODES, ['self', 'best', 'quick', 'duet']);
});

test('every character has a different partner for duets', () => {
  for (const id of CHARACTER_IDS) {
    const p = partnerOf(id);
    assert.ok(CHARACTERS[p], `${id}: partner ${p} does not exist`);
    assert.notEqual(p, id, `${id} cannot be its own partner`);
  }
  assert.equal(partnerOf('announcer'), 'kid');
  assert.equal(partnerOf('tired'), 'grandma');
  assert.equal(partnerOf('nobody'), 'announcer'); // unknown ids still get a partner
});

test('the hand-written duets are valid: within the word limits and each line in its own speaker\'s voice', () => {
  assert.ok(DUETS.length >= 4);
  for (const d of DUETS) {
    assert.ok(CHARACTERS[d.a] && CHARACTERS[d.b] && d.a !== d.b, `${d.a}/${d.b}`);
    const [lineA, lineB] = d.lines;
    assert.ok(countWords(lineA) <= DUET_A_MAX, `A is ${countWords(lineA)} words: ${lineA}`);
    assert.ok(countWords(lineB) <= DUET_B_MAX, `B is ${countWords(lineB)} words: ${lineB}`);
    assert.ok(countWords(lineA) + countWords(lineB) <= MAX_WORDS, `total over ${MAX_WORDS}`);
    assert.ok(matchesVoice(d.a, lineA), `${d.a} line is off-voice: ${lineA}`);
    assert.ok(matchesVoice(d.b, lineB), `${d.b} line is off-voice: ${lineB}`);
  }
});

test('the duet lines are protected by the copy guard', () => {
  assert.ok(castExamples().includes('He\'s a fish now!'));
  assert.equal(copiesExample('Third dive in, folks! He\'s a fish now! Truly.'), true);
});

// ---------- the prompts ----------
test('a duet adds the second voice and the duet examples to the prompt; no partner means no second voice', () => {
  const p = buildSystemPrompt('crash', 'announcer', 'kid');
  assert.match(p, /## Your character: The Announcer/);
  assert.match(p, /## Second voice: Hyper Kid/);
  assert.match(p, /Duet examples/);
  assert.match(p, /A \(The Announcer\): And he's in the ocean again, folks!/);
  assert.doesNotMatch(buildSystemPrompt('crash', 'announcer'), /Second voice/);
  assert.equal(duetSection('announcer', 'classic'), ''); // Classic has no style to add
});

test('the duet request names both speakers, asks for 3 exchanges as JSON, and states the word limits', () => {
  const u = buildUserPrompt({ momentType: 'typed', moment: 'I crashed' }, 'spicy', 'crash', null, false, 'duet', 'announcer', 'kid');
  assert.match(u, /spoken by The Announcer/);
  assert.match(u, /spoken by Hyper Kid/);
  assert.match(u, /3 different two-line exchanges/);
  assert.match(u, new RegExp(`at most ${DUET_A_MAX} words`));
  assert.match(u, new RegExp(`at most ${DUET_B_MAX} words`));
  assert.match(u, new RegExp(`at most ${DUET_A_MAX + DUET_B_MAX} words`)); // asks for 16; up to ${DUET_MAX_WORDS} is accepted
  assert.match(u, /"duets":\[\{"a"/);
  // without a partner there is no duet request
  assert.doesNotMatch(buildUserPrompt({ momentType: 'typed', moment: 'x' }, 'spicy', 'crash', null, false, 'duet', 'announcer'), /two-line exchanges/);
});

// ---------- reading and choosing a duet ----------
test('parseDuets reads exchanges and the writer\'s choice, and survives garbage', () => {
  const p = parseDuets(duetsJson([['A one.', 'B one.'], ['A two.', 'B two.']], 2));
  assert.deepEqual(p.duets, [{ a: 'A one.', b: 'B one.' }, { a: 'A two.', b: 'B two.' }]);
  assert.equal(p.best, 1);
  assert.deepEqual(parseDuets('not json').duets, []);
  assert.deepEqual(parseDuets('{"duets":"nope"}').duets, []);
});

test('selectDuet follows the writer\'s own choice and returns both lines', () => {
  const raw = duetsJson([['Ocean three, folks!', 'Whoa, splash!'], ['Another dive, folks.', 'So cool!'], ['Wet again, folks!', 'Whoa!']], 2);
  const r = selectDuet(raw, 'announcer', 'kid');
  assert.equal(r.picked, 1);
  assert.equal(r.pickedBy, 'self');
  assert.deepEqual(r.duets[1], { a: 'Another dive, folks.', b: 'So cool!' });
  assert.equal(r.candidates[1], 'Another dive, folks. / So cool!');
});

test('selectDuet enforces the duet word cap, drops duplicates, and falls back to the shortest', () => {
  const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'; // 15 + 4 = 19 words
  const raw = duetsJson([[long, 'Whoa, so many words!'], ['Short one, folks!', 'Whoa!'], ['Short one, folks!', 'Whoa!'], ['Medium length line, folks!', 'Whoa, nice!']], 1);
  const r = selectDuet(raw, 'announcer', 'kid');
  assert.equal(r.duets.length, 2); // the over-long one and the duplicate are gone
  assert.equal(r.duets.every((d) => countWords(d.a) + countWords(d.b) <= DUET_MAX_WORDS), true);
  assert.equal(r.pickedBy, 'rule'); // the writer's pick (#1) was removed, so the shortest exchange wins
  assert.equal(r.duets[r.picked].a, 'Short one, folks!');
});

test('selectDuet drops copies of the examples and stock phrases when something fresher is left', () => {
  const raw = duetsJson([['And he\'s in the ocean again, folks!', 'He\'s a fish now!'], ['Fresh joke, folks, about spaghetti!', 'Whoa, wobbly!'], ['Official ceremony for the car, folks!', 'Whoa!']], 1);
  const r = selectDuet(raw, 'announcer', 'kid');
  assert.deepEqual(r.duets, [{ a: 'Fresh joke, folks, about spaghetti!', b: 'Whoa, wobbly!' }]);
  assert.equal(r.pickedBy, 'only');
  // ...but never leaves nothing: a lone copy is better than no roast
  const lone = selectDuet(duetsJson([['And he\'s in the ocean again, folks!', 'He\'s a fish now!']], 1), 'announcer', 'kid');
  assert.equal(lone.duets.length, 1);
});

test('selectDuet prefers the exchange where each line is in its own character\'s voice', () => {
  const raw = duetsJson([['A plain line.', 'A plain reply.'], ['Oh dear, sweetheart, a dive.', 'Great. Splash.'], ['Another plain one.', 'Plain too.']], 1);
  const r = selectDuet(raw, 'grandma', 'tired');
  assert.deepEqual(r.duets, [{ a: 'Oh dear, sweetheart, a dive.', b: 'Great. Splash.' }]);
});

test('selectDuet reports nothing usable instead of throwing', () => {
  for (const raw of ['', 'not json', '{"duets":[]}', duetsJson([['', 'x'], ['y', '']], 1)]) {
    const r = selectDuet(raw, 'announcer', 'kid');
    assert.deepEqual([r.candidates.length, r.picked, r.pickedBy], [0, -1, 'none']);
  }
});

// ---------- gluing the audio of two voices together ----------
function id3Tag(bodySize, { footer = false } = {}) {
  // "ID3", version 2.4, flags, then the size as 4 "syncsafe" bytes (7 useful bits each)
  const size = [(bodySize >> 21) & 0x7f, (bodySize >> 14) & 0x7f, (bodySize >> 7) & 0x7f, bodySize & 0x7f];
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 0x04, 0x00, footer ? 0x10 : 0x00, ...size]), Buffer.alloc(bodySize, 0x41), Buffer.alloc(footer ? 10 : 0, 0x42)]);
}

test('stripId3 removes the metadata tag at the start of an mp3 and leaves the audio alone', () => {
  const audio = Buffer.from([0xff, 0xfb, 0x90, 0x00, 1, 2, 3]);
  assert.deepEqual(stripId3(Buffer.concat([id3Tag(34), audio])), audio); // the real tags are 34 bytes of body
  assert.deepEqual(stripId3(Buffer.concat([id3Tag(300), audio])), audio); // sizes use 7 bits per byte: 300 needs two
  assert.deepEqual(stripId3(Buffer.concat([id3Tag(20, { footer: true }), audio])), audio); // optional footer
  assert.deepEqual(stripId3(audio), audio); // no tag: unchanged
  assert.deepEqual(stripId3(Buffer.alloc(4)), Buffer.alloc(4)); // too short to be a tag
});

test('normalizeSegments turns text or a list into speakable segments', () => {
  assert.deepEqual(normalizeSegments('Hello there', 'kid'), [{ text: 'Hello there', character: 'kid' }]);
  assert.deepEqual(normalizeSegments([{ text: 'One', character: 'announcer' }, { text: '   ', character: 'kid' }, { text: 'Two', character: 'ghost' }]),
    [{ text: 'One', character: 'announcer' }, { text: 'Two', character: 'classic' }]); // empty dropped, unknown -> classic
  assert.deepEqual(normalizeSegments([]), []);
});

// ---------- the sound bank in a duet ----------
test('the interjection avoids BOTH duet voices', () => {
  for (let i = 0; i < 80; i++) {
    const pre = pickPre({ type: 'crash', main: ['announcer', 'kid'], level: 'spicy' });
    for (const layer of pre.filter((l) => l.kind === 'voice')) {
      assert.ok(!layer.id.startsWith('announcer-') && !layer.id.startsWith('kid-'), `${layer.id} is a duet voice`);
    }
  }
});
