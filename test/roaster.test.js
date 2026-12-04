import test from 'node:test';
import assert from 'node:assert/strict';
import { writeRoast } from '../server/roaster.js';
import { Session, countWords, DUET_MAX_WORDS } from '../server/humor.js';

// A fake model: replies with the scripted texts in order, each taking `ms` milliseconds. Records every request.
function fakeChat(replies, ms = 30) {
  const calls = [];
  const queue = [...replies];
  const chat = async (args) => {
    calls.push(args);
    await new Promise((r) => setTimeout(r, ms));
    return { text: queue.shift() ?? '', firstTokenMs: 10, totalMs: ms };
  };
  return { chat, calls };
}
const ctx = { momentType: 'typed', moment: 'I drove straight into the ocean for the third time.', transcript: '', seconds: 8 };
const duetReply = (list, best = 1) => JSON.stringify({ duets: list.map(([a, b]) => ({ a, b })), best });
const selfReply = (roasts, best = 1) => JSON.stringify({ roasts, best });

test('a duet comes back as two segments, each spoken by its own character', async () => {
  const { chat, calls } = fakeChat([duetReply([['Third dive, folks! The car is a boat!', 'Whoa, it floats!']])]);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'duet', 'announcer', null, 0, { chat });
  assert.equal(r.mode, 'duet');
  assert.equal(r.partner, 'kid'); // the announcer's partner
  assert.deepEqual(r.segments, [
    { character: 'announcer', text: 'Third dive, folks! The car is a boat!' },
    { character: 'kid', text: 'Whoa, it floats!' },
  ]);
  assert.equal(r.text, 'Third dive, folks! The car is a boat! Whoa, it floats!');
  assert.equal(r.fellBackFrom, undefined);
  assert.equal(calls.length, 1, 'a duet is written in one call');
  assert.match(calls[0].system, /## Second voice: Hyper Kid/); // the writer was told about both voices
  assert.match(calls[0].user, /two-line exchanges/);
});

test('a duet may use an explicit partner', async () => {
  const { chat } = fakeChat([duetReply([['Oh dear, sweetheart, the ocean again.', 'Great. Splash.']])]);
  const r = await writeRoast(ctx, 'gentle', new Session(), 'duet', 'grandma', 'tired', 0, { chat });
  assert.deepEqual(r.segments.map((s) => s.character), ['grandma', 'tired']);
});

test('a duet accepts up to the duet word cap, which is above the single-roast cap', async () => {
  const a = 'one two three four five six seven eight nine, folks!'; // 10 words
  const b = 'whoa one two three four five six, wow!'; // 8 words -> 18 in total
  assert.equal(countWords(a) + countWords(b), DUET_MAX_WORDS);
  const { chat } = fakeChat([duetReply([[a, b]])]);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'duet', 'announcer', null, 0, { chat });
  assert.equal(r.segments.length, 2);
  assert.equal(r.maxWords, DUET_MAX_WORDS);
});

test('an unusable duet falls back to ONE single roast after ONE duet attempt, and says so', async () => {
  const { chat, calls } = fakeChat([
    duetReply([['way too long '.repeat(8).trim(), 'and so is this reply it just keeps going on']]), // nothing fits
    selfReply(['Ocean number three, the car is a boat.', 'Wet again.', 'Splash zone regular.'], 1),
  ]);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'duet', 'announcer', null, 0, { chat });
  assert.equal(calls.length, 2, 'one duet attempt, then one single-roast call: no wasteful retry in between');
  assert.match(calls[0].user, /two-line exchanges/);
  assert.match(calls[1].user, /"roasts"/);
  assert.doesNotMatch(calls[1].system, /Second voice/);
  assert.equal(r.fellBackFrom, 'duet');
  assert.equal(r.mode, 'self');
  assert.equal(r.segments.length, 1);
  assert.equal(r.segments[0].character, 'announcer');
});

test('when a duet falls back, the time of the failed attempt is counted, not hidden', async () => {
  const { chat } = fakeChat([duetReply([['x '.repeat(30).trim(), 'y']]), selfReply(['A fine roast here.', 'Another roast here.', 'Third roast here.'])], 80);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'duet', 'tired', null, 0, { chat });
  assert.equal(r.fellBackFrom, 'duet');
  assert.ok(r.candMs >= 150, `candMs should include both calls (about 160 ms), got ${r.candMs}`);
});

test('garbage from the model never crashes a duet: it falls back', async () => {
  for (const bad of ['', 'not json at all', '{"duets":"nope"}', '{"duets":[null,{"a":1}]}']) {
    const { chat } = fakeChat([bad, selfReply(['Plain fallback roast here.', 'Second one here.', 'Third one here.'])]);
    const r = await writeRoast(ctx, 'spicy', new Session(), 'duet', 'announcer', null, 0, { chat });
    assert.equal(r.fellBackFrom, 'duet', JSON.stringify(bad));
    assert.ok(r.text.length > 0);
  }
});

test('a normal best-of-3 roast is unchanged: one call, one speaker, the writer\'s pick', async () => {
  const { chat, calls } = fakeChat([selfReply(['First roast here.', 'Second roast here.', 'Third roast here.'], 2)]);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'self', 'classic', null, 0, { chat });
  assert.equal(calls.length, 1);
  assert.equal(r.text, 'Second roast here.');
  assert.equal(r.pickedBy, 'self');
  assert.equal(r.partner, null);
  assert.deepEqual(r.segments, [{ character: 'classic', text: 'Second roast here.' }]);
  assert.equal(r.fellBackFrom, undefined);
});

test('a single roast that is unusable gets one strict retry (only duets skip the retry)', async () => {
  const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen';
  const { chat, calls } = fakeChat([selfReply([long, long + ' again', long + ' once more']), selfReply(['Short roast here.', 'Another short one.', 'Third short one.'])]);
  const r = await writeRoast(ctx, 'spicy', new Session(), 'self', 'classic', null, 0, { chat });
  assert.equal(calls.length, 2);
  assert.match(calls[1].user, /too long/);
  assert.ok(countWords(r.text) <= 15);
});

test('a duet is remembered in the session as one line, so callbacks can use it', async () => {
  const session = new Session();
  const { chat } = fakeChat([duetReply([['Ocean again, folks! Truly unbelievable!', 'He is a fish now!']])]);
  await writeRoast(ctx, 'spicy', session, 'duet', 'announcer', null, 0, { chat });
  assert.match(session.summary('crash'), /Ocean again, folks! Truly unbelievable! He is a fish now!/);
});
