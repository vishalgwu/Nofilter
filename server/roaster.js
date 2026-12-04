// RoastCast roaster
// Writes the roast in one of four modes (see humor.js MODES) and times every step.

import { chatStream } from './llm.js';
import { dropOffVoice, partnerOf } from './cast.js';
import {
  MAX_WORDS, DUET_MAX_WORDS, MODES, resolveType, buildSystemPrompt, buildUserPrompt, PICK_SYSTEM, buildPickPrompt,
  parseCandidates, validCandidates, dropCopies, dropStock, selectSelf, selectDuet, parsePick, rulePick, capWords, cleanRoast, describeMoment,
} from './humor.js';

const MODEL = () => process.env.OPENAI_MODEL || 'gpt-4.1-mini'; // fast, non-reasoning
const PICK_MODEL = () => process.env.OPENAI_PICK_MODEL || MODEL();
export const defaultMode = () => (MODES.includes(process.env.ROAST_MODE) ? process.env.ROAST_MODE : 'self');

const fail = (message, status = 502) => Object.assign(new Error(message), { status });

// One write attempt in the given mode -> { candidates, picked, pickedBy } (candidates may be empty).
function interpret(mode, raw, character, partner) {
  if (mode === 'self') return selectSelf(raw, character);
  if (mode === 'duet') return selectDuet(raw, character, partner);
  if (mode === 'quick') {
    // A single roast as plain text (if the model sent JSON anyway, take its first roast).
    const text = raw.trim().startsWith('{') ? parseCandidates(raw)[0] || '' : cleanRoast(raw);
    const keep = text ? dropStock(dropCopies(validCandidates([text]))) : [];
    return keep.length ? { candidates: keep, picked: 0, pickedBy: 'only' } : { candidates: [], picked: -1, pickedBy: 'none', loose: text };
  }
  const keep = dropOffVoice(dropStock(dropCopies(validCandidates(parseCandidates(raw)))), character);
  return { candidates: keep, picked: keep.length ? 0 : -1, pickedBy: keep.length > 1 ? 'pending' : 'only', loose: parseCandidates(raw)[0] };
}

// ctx: { momentType, moment, transcript, seconds }   level: gentle | spicy | savage   character: a cast id (cast.json)
// session: a Session from humor.js (running jokes), or null
export async function writeRoast(ctx, level, session = null, mode = defaultMode(), character = 'classic', partner = null, spentMs = 0, deps = {}) {
  const chat = deps.chat || chatStream; // tests pass a fake, so the logic can be checked without the network
  if (!MODES.includes(mode)) mode = defaultMode();
  const duet = mode === 'duet';
  if (duet && !partner) partner = partnerOf(character); // a duet is two different voices

  const tp = performance.now();
  const type = resolveType(ctx);
  const system = buildSystemPrompt(type, character, duet ? partner : null); // the character shapes how the roast is written
  const promptMs = Math.round(performance.now() - tp);

  // 1) the writing call
  const t0 = performance.now();
  let result = { candidates: [] };
  let firstTokenMs = 0;
  let loose = '';
  // a duet gets ONE attempt (a retry costs another second): if it fails we fall back to a single roast
  for (let attempt = 0; attempt < (duet ? 1 : 2) && !result.candidates.length; attempt++) {
    const out = await chat({
      model: MODEL(), system, user: buildUserPrompt(ctx, level, type, session, attempt === 1, mode, character, partner),
      maxTokens: mode === 'quick' ? 60 : duet ? 330 : 240, temperature: 1, json: mode !== 'quick', timeoutMs: 9000,
    });
    firstTokenMs = firstTokenMs || out.firstTokenMs;
    result = interpret(mode, out.text, character, partner);
    loose = result.loose || loose;
  }
  if (!result.candidates.length && duet) {
    // the model could not produce a usable duet: fall back to a single roast rather than failing
    console.warn('No usable duet, writing a single roast instead.');
    const wasted = Math.round(performance.now() - t0) + spentMs; // the failed attempt still cost time: keep it in the numbers
    const single = await writeRoast(ctx, level, session, 'self', character, null, wasted, deps);
    return { ...single, fellBackFrom: 'duet' };
  }
  if (!result.candidates.length) {
    if (!loose) throw fail('The roast writer returned nothing.');
    result = { candidates: [capWords(loose)], picked: 0, pickedBy: 'only' }; // last resort: hard cut at the word limit
  }
  const candMs = Math.round(performance.now() - t0) + spentMs;

  // 2) "best" mode only: a separate judge picks the funniest (this is the extra ~0.4 s)
  let { candidates: valid, picked, pickedBy } = result;
  let pickMs = 0;
  if (mode === 'best' && valid.length > 1) {
    const t1 = performance.now();
    try {
      const pick = await chat({
        model: PICK_MODEL(), system: PICK_SYSTEM, user: buildPickPrompt(ctx, valid),
        maxTokens: 12, temperature: 0, json: true, timeoutMs: 2500,
      });
      const idx = parsePick(pick.text, valid.length);
      if (idx >= 0) { picked = idx; pickedBy = 'judge'; } else { picked = rulePick(valid); pickedBy = 'rule'; }
    } catch (err) {
      console.warn('Judge failed, using the shortest roast:', err.message);
      picked = rulePick(valid);
      pickedBy = 'rule';
    }
    pickMs = Math.round(performance.now() - t1);
  }

  // a duet speaks as two characters: line A by the main one, line B by the partner
  const pair = duet ? result.duets[picked] : null;
  const segments = pair
    ? [{ character, text: pair.a }, { character: partner, text: pair.b }]
    : [{ character, text: valid[picked] }];
  const text = segments.map((s) => s.text).join(' ');
  session?.record(type, ctx.moment || describeMoment(ctx), text);
  return {
    text, segments, partner: pair ? partner : null, candidates: valid, picked, pickedBy, type, mode, character,
    promptMs, firstTokenMs, candMs, pickMs, llmMs: candMs + pickMs,
    words: text.split(/\s+/).length, maxWords: duet ? DUET_MAX_WORDS : MAX_WORDS,
  };
}
