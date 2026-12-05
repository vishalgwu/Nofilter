# RoastCast build log

The day-by-day story of how RoastCast was built: what each day added, what was measured, and the bugs found along the way. The project overview is in the [README](../README.md).


**A live AI voice that makes people laugh while they play.**

RoastCast is a web app that listens to a player or streamer in real time and answers, within a few seconds, with a funny, well-timed roast spoken in a cast of different AI voices.

> **Status:** Stages 1 and 2 are built, measured and live at https://nofilter-5gsz.onrender.com/. The friend laugh tests, the side-by-side voice test and Stage 3 are still to do; see [Plan vs. what is built](#plan-vs-what-is-built). The sections from "What success looks like" down are the original plan, kept for reference, so their speed figures are planning targets.

## Run it locally (Stage 1, Days 1-2)

Requires Node.js 22.9 or newer.

1. Copy `.env.example` to `.env` and fill in `OPENAI_API_KEY`, `ELEVENLABS_API_KEY` and `DEEPGRAM_API_KEY`.
2. Install the one dependency (`ws`) and start the server:

   ```
   npm install
   npm start
   ```

3. Open http://localhost:3000.
   - **Type a moment** (or pick a chip), choose a roast level and press **Roast me**, or
   - press **Start listening**, allow the microphone, and just play. Use headphones so the roast does not hear itself.

Run the detector tests with `npm test`.

**Day 1:** typed moments, the roast writer (OpenAI, 15 words max), a streamed voice (ElevenLabs, with OpenAI TTS as fallback), the mic permission and level meter, and a per-roast speed log written to `data/timing-log.jsonl`.

**Day 2:** the live loop. Mic audio is captured in an AudioWorklet (16 kHz, 100 ms chunks), streamed over a WebSocket to the server, and relayed to Deepgram (`nova-3`) for live captions. A moment detector in the browser (`client/detector.js`) watches loudness and words and decides when to roast:

| Moment | Heard as | Cooldown |
| --- | --- | --- |
| Scream | about 300 ms of sustained loud audio | 10 s between roasts |
| Crash | a short, sharp, near-clipping spike that dies away | |
| Silence | 8 s of quiet | |
| Speech | a spoken line of 4+ words, once the player stops talking | |

The detector pauses while a roast is playing, so RoastCast never roasts its own voice. The last 30 seconds of speech go into the prompt as context.

**Day 3:** the humor. The roast writer is built from a written humor guide ([humor/guide.md](../humor/guide.md): voice, the six ingredients, the three levels, the hard rules) and 30 hand-written example roasts ([humor/moments.json](../humor/moments.json): 5 for each of crash, scream, silence, lucky win, rage quit and panic, each with its own joke shapes). Every moment is classified into one of those types (or "general"), so a crash and a long silence get different kinds of jokes. For each moment the model writes **three candidates in one call**, anything over 15 words (or lifted from the examples) is dropped, and a quick **pick step** chooses the funniest. The server remembers the session's earlier moments and roasts, so callbacks ("third time in the ocean") can happen. The page shows all three takes and which one won.

**Day 4:** speed. Every roast is timed step by step (`data/timing-log.jsonl`), and `npm run speed` turns the log into the speed table ([docs/speed-table.md](./speed-table.md)). What changed:

- **Fast lane.** The moment a roast is triggered, an instant reaction sound (gasp, oooh, laugh, crickets...) plays from memory while the roast is still being written. The ten sounds in `client/sounds/` are made by `scripts/make-sounds.mjs` with ElevenLabs sound effects.
- **Self-pick.** The writer now writes three takes *and* picks its own best in one call, instead of a second judge call. The judge version is still available as `?mode=best` for comparison. A **Quick** style (one roast) is available in the page.
- **Voice starts early.** The server starts the text-to-speech request as soon as the roast text exists, so it overlaps the trip to the browser, and replays are served from memory.
- **Warm start.** The server resolves the voice and opens connections on startup, and the page triggers the same on load.
- **Measured and rejected:** streaming text into ElevenLabs over a WebSocket (first audio was slower than plain HTTP), prompt caching (cached 90% of the prompt but changed latency by about 2%), a keep-alive HTTP agent (no measurable gain), and a different small model (no faster).

Measured with 37 roasts through the real page (median, from the trigger to the first word of the roast):

| Style | Roast starts speaking (p50) | p90 |
| --- | --- | --- |
| Quick (one roast) | 0.76 s | 1.00 s |
| Best of 3, self-pick (default) | 1.02 s | 1.26 s |
| Best of 3 + separate judge (Day 3) | 1.39 s | 1.57 s |

The biggest remaining delay is not the roast: when you talk, it takes about 0.7 s (median, only 4 samples) after your last word before RoastCast decides you have finished.

**Day 5:** testing with friends. The full plan is in [docs/day5-test-guide.md](./day5-test-guide.md): 10 friends, 3 sessions each, every roast scored 0 to 3. What was added to make that work:

- **Tester mode.** Open the page with `?test=1`: a Tester box and a session counter appear, and every roast and score is logged under that name and session. Every roast in the session list has its own 0-3 buttons.
- **`npm run laughs`.** Turns the log into the laugh report: the Stage 1 check (average 2.0 or more, 90% of roasts under 3 s), scores by moment type, level, style and tester, and the weakest type with its best and worst roasts. `--winners` saves every score-3 roast for Stage 3 training, `--write` saves `docs/laugh-report.md`.
- **Sharing safely.** With `ACCESS_CODE` set in `.env`, the API and the microphone only work for people who opened the link ending in `?code=...`. Roasts are capped at 20 a minute and open microphones at 5 (`MAX_ROASTS_PER_MIN`, `MAX_MICS`).
- **Cliche filter.** Roasts that use the stock phrases the humor guide bans ("official ceremony", "filed a complaint", "masterclass", ...) are dropped in code when a fresher take is available.

**Day 6 (Stage 2 begins): the voice cast.** Instead of one voice there are now four characters plus the original, all defined in [humor/cast.json](../humor/cast.json):

| Character | Voice (ElevenLabs) | How it talks | Speaks for (in Auto) |
| --- | --- | --- | --- |
| The Announcer | Daniel | breathless play-by-play ("folks", "And he's...") | crash, panic |
| Tired Friend | Roger, slowed and flattened | flat, ten words at most, opens with "Great." / "Cool." | silence |
| Hyper Kid | Jessica, sped up | "whoa", "no way", exclamation marks | scream, lucky win |
| Grandma | Lily, slowed and steadied | "oh dear", "sweetheart", "bless your heart" | rage quit |
| Classic | Adam | the original single voice (for side-by-side tests) | only when picked |

What each character has: a voice chosen from your account by name (falling back to matching labels, so a different account still works), its own voice tuning (speed and expressiveness), its own **writing style** so the words match the voice, a "signature" of words it must use (checked in code, so a roast that is not in voice loses to one that is), and an OpenAI fallback voice with acting direction if ElevenLabs fails. In **Auto**, the moment decides who speaks, and free text rotates through the cast without repeating. The page has a voice picker (clicking a character plays a sample of its voice), a "speaking as" tag, and a ring that takes on the character's colour. The laugh report now has a **By voice** table, which is how Stage 2 gets judged against Classic.

Honest limits: your ElevenLabs account has no child or elderly voices, so the Kid and Grandma are existing voices tuned to fit. Real custom voices would come from ElevenLabs Voice Design (it adds voices to your account, so it is not done automatically). To hear every character write the same moment, run `npm run eval -- --cast`; to re-record the picker samples after changing a voice, run `node --env-file=.env scripts/make-cast-samples.mjs --force`.

**Day 7 (Stage 2): the sound bank and the layered mixer.** A roast is now a small score instead of one sound:

| When | Layer | Example |
| --- | --- | --- |
| 0 ms (the instant it is triggered) | an opening sound | tire screech, gasp, drum roll, record scratch |
| about 300 ms | a one-word interjection from **another** character than the one speaking the roast | the Kid's "Whoa!" before the Announcer's punchline |
| with the roast | an optional quiet bed (a silence gets tumbleweed) | tumbleweed under the Tired Friend |
| just after the last word | a sting, for about 7 roasts in 10 | rimshot, sad trombone, air horn, crowd laugh |

- **The sound bank** ([client/soundbank.js](../client/soundbank.js)): 24 effects and 14 interjections, each tagged by moment type, level (gentle sounds soft, savage sounds big) and role (open, sting, bed). The picker never repeats the same sound twice in a row. Effects are made with `node --env-file=.env scripts/make-sounds.mjs`, interjections (recorded in each character's own voice) with `scripts/make-voice-lines.mjs`; the mp3 files in `client/sounds/` and `client/voices/` are committed.
- **The mixer** ([client/mixer.js](../client/mixer.js)): schedules layers on the Web Audio timeline. The first layer always starts at time zero, so layering cannot delay the first sound, and the opening layers fade out the moment the roast voice arrives rather than talking over it. Listening resumes only after the sting has finished, so the microphone never hears our own effects.
- **The page** shows exactly what layered into each roast (for example `Drum roll > Grandma: "Bless." > Roast: Hyper Kid > Record scratch`), and has a **Sound layers** switch. With it off you get just the single Day 4 reaction, which is how layered and plain roasts get compared. The laugh report has a **By sound** table for that comparison.
- **Speed:** layering costs nothing measurable. In warm runs the browser's voice time was the same with and without layers (246 vs 250 ms), and every roast started in under 3 s.
- **A bug found and fixed:** the leveling step used on the Day 4 reaction sounds (`ffmpeg loudnorm`) silently cut 1.2 s clips down to 0.8 s and left no fade-out. `scripts/audio-polish.mjs` now levels with a plain gain, limits peaks, fades the end, and refuses to keep any file that comes out shorter. The old reactions were re-leveled with it (`make-sounds.mjs --repolish`, free).

**Day 8 (Stage 2): duets, and the Stage 2 speed check.** A new **Duet** style turns a roast into a two-voice exchange: the main character delivers the roast and a partner character tops it ("And he's in the ocean again, folks!" / "He's a fish now!").

- **Partners:** each character plays off one other (Announcer with Kid, Tired Friend with Grandma; `partner` in [humor/cast.json](../humor/cast.json)), with four hand-written example duets. The writer produces three exchanges and picks its own best, in one call. Each line must be in its own character's voice, and the same safety filters apply (no copies of the examples, no stock phrases).
- **Two voices, one stream:** both lines are sent to the voice service at the same moment, so line B is already downloading while line A plays, and the audio is stitched in order. The first word arrives as fast as for any other style. Replays still come from memory.
- **If a duet cannot be written**, it falls back to a single roast instead of failing, and the log records that (`fellBackFrom`). The time spent on the failed attempt is included in the numbers.
- **The page** labels each line with its speaker in their colour, shows both characters in the speaker tag, and the mix line reads `Roast: Announcer + Hyper Kid`. The sound bank's interjection avoids both duet voices, so a third voice can join.
- **The word cap for duets is 18 in total** (a single roast stays at 15). Measured on the real model, asking for 10 + 6 words gave a median of 15 and a 90th percentile of 18, so a 15-word cap rejected 42% of exchanges and about 1 in 7 duets fell back, which was slow. Two voices need a little more room, and the extra words only lengthen the audio, never the time to the first word.

Measured with 36 roasts through the real page (sound layers on, the cast on Auto, the three styles interleaved so any drift in the model's speed hit them equally). Full table in [docs/speed-table-stage2.md](./speed-table-stage2.md), regenerated with `npm run speed -- --since <time> --layered on --write --out speed-table-stage2.md`:

| Style | Roast starts speaking (median) | 90th percentile | Slowest | Under 3 s |
| --- | --- | --- | --- | --- |
| Quick | 0.84 s | 0.99 s | 1.00 s | 100% |
| Best of 3 | 1.17 s | 1.43 s | 1.59 s | 100% |
| Duet | 1.50 s | 1.73 s | 1.74 s | 100% |

A duet costs about 0.3 s more than Best of 3, entirely in the writing step (it writes more text); the voice time is the same for all three. Stage 2's speed test, "layered roasts still start in under 3 seconds", is met with room to spare.

**Your own sound clips as roasts.** Drop meme sounds, movie lines and effects into `sounds/` at the project root and RoastCast uses them as roasts: most of the time the roast simply *is* the clip that fits the moment, with no AI voice.

- **Cataloguing:** `node --env-file=.env scripts/scan-memes.mjs` measures every clip (length, loudness, silence at the start), transcribes it (Deepgram, or OpenAI as a fallback), and tags it with the model: a description, its vibe, the moments it fits (crash, scream, silence, lucky win, rage quit, panic, general), the roast levels, and whether it is safe for a stream. Duplicates are merged. The result is [humor/memes.json](../humor/memes.json), which you can edit by hand (`"enabled": false` retires a clip). Your audio files are never changed: each clip plays at its measured loudness, skips its leading silence, and is cut with a fade after 8 seconds. Run the script again after adding clips; only new ones are processed.
- **Picking:** a scream, crash or silence gets a fitting clip by its tags, instantly. A moment with words (something typed or said) gets the clip the model judges the best answer to those words, and if the model is unavailable it falls back to the tags. Recent clips are not repeated.
- **Mixing with AI roasts:** "Meme sounds" in the page sets how often a roast is a clip: *Mostly* (about 3 in 4, the default), *Sometimes* (about 1 in 3) or *Off*. When an AI roast does run, a fitting clip is chosen *first* and the writer is told about it, so the roast sets the clip up and matches its vibe; the clip then plays as the punchline instead of a sound effect. If the AI writer fails, a clip answers the moment instead of an error.
- **Speed:** a clip roast starts in a median of 92 ms in the browser (90th percentile 0.25 s, 10 logged clip roasts), against about 1.1 s for an AI roast.
- **Safety:** clips with slurs, attacks on a person, sexual content, self-harm or strong swearing are disabled, with the reason recorded, and the catalogue never stores their words. The laugh report ranks your clips by laughs so the duds can be retired.
- **The first catalogue (166 unique clips from 174 files)** was tagged by a review of every clip's name and transcript (the OpenAI key was being rejected, so the model could not tag them): 118 enabled, 23 disabled as unsafe, 25 disabled because they could not be identified without listening or are not a reaction (long songs, numbered files). Only the enabled clips' audio is committed (118 files); the disabled ones stay on your computer.

To tune the humor, edit the guide or the examples and run `npm run eval`, which prints every candidate and the pick for a spread of moments. Real quality is measured with friends' laugh scores (Day 5), which the page logs to `data/timing-log.jsonl` with the candidates.

## Put it online (Render)

RoastCast runs as one normal Node server (it needs WebSockets for the live microphone), so it is deployed on [Render](https://render.com), which runs it straight from GitHub. The settings live in [render.yaml](../render.yaml).

1. Sign in to Render with GitHub, choose **New > Blueprint**, and pick this repository.
2. Render asks for three keys. Paste them there, never into the repository: `OPENAI_API_KEY`, `ELEVENLABS_API_KEY`, `DEEPGRAM_API_KEY`.
3. Deploy, then open `https://<your-service>.onrender.com`. Anyone can use that link: no code, no sign-up.

**It is a public demo, protected by budgets instead of a password.** With your real keys behind a public link, every AI roast anyone makes is paid by you, so the server limits spending per day:

| Budget (per day, resets at midnight UTC) | Default | When it runs out |
| --- | --- | --- |
| AI roasts, all visitors together | 150 | roasts switch to the free sound clips |
| AI roasts per visitor | 20 | that visitor gets sound clips |
| Live listening, all visitors together | 60 minutes | "Start listening" pauses until tomorrow |
| One listening session | 3 minutes | it stops; press Start listening again |

Sound-clip roasts cost nothing, and with "Meme sounds: Mostly" about 3 in 4 roasts are clips, so the budgets go a long way. Change any of them in Render under **Environment** (`MAX_AI_ROASTS_PER_DAY`, `MAX_AI_ROASTS_PER_VISITOR`, `MAX_MIC_MINUTES_PER_DAY`, `MAX_MIC_SECONDS`). As a second fence, set a monthly spending limit in your OpenAI and ElevenLabs accounts.

- **The safe default stays:** on a public host with neither `PUBLIC_DEMO=true` nor an `ACCESS_CODE`, the server keeps everything that costs money locked, so going public is always a deliberate choice. To make it private instead, delete `PUBLIC_DEMO` and set `ACCESS_CODE` in Render; then only people with `/?code=<your code>` can use it.
- **Every push to `main` redeploys.**
- **The free plan sleeps** after about 15 minutes without visitors; the first visit after that takes 30 to 60 seconds to wake it.
- **The laugh log is temporary online:** Render's disk is wiped on every deploy, so run tester sessions locally if you want to keep the scores.
- **Sound clips:** only the enabled clips in `sounds/` are in the repository (see `sounds/.gitignore`, which `scripts/scan-memes.mjs` rewrites); disabled ones stay on your computer.

## Plan vs. what is built

Checked item by item against [RoastCast_Project_Plan.pdf](../RoastCast_Project_Plan.pdf). ✅ done, 🟡 partly done or done differently, ⬜ not started.

**Stage 1: funny roasts, fast**

| Plan item | Status |
| --- | --- |
| Listening page, mic capture in ~100 ms chunks, streaming speech-to-text | ✅ Day 2 |
| Moment detector: scream, crash, silence, speech | ✅ Day 2. Laughter is not detected separately. |
| Roast levels Gentle, Spicy, Savage | ✅ |
| Humor guide, 30 example roasts, joke shapes per moment type | ✅ Day 3 |
| Three candidates and a pick step; 15-word cap | ✅ Day 3, made faster with self-pick on Day 4 |
| Running jokes (session memory, callbacks) | ✅ Day 3 |
| Fast lane reaction sound | ✅ Day 4, starts within milliseconds |
| Warm connections, timing log, speed table | ✅ Day 4 |
| Chunker (send the first phrase to the voice early) | 🟡 Replaced: roasts are 15 words at most, so the voice starts the moment the line exists. Streaming text into the voice was measured and was slower. |
| Pre-written roasts during quiet moments | ⬜ Not needed so far: roasts already start in about 1 s, and meme clips in about 0.1 s. |
| Friend tests (10 friends, 3 sessions), laugh scores | 🟡 The kit is built (tester mode, `npm run laughs`, [test guide](./day5-test-guide.md)); the sessions have not been run. |
| **Done when:** laugh score ≥ 2/3 and 90% under 3 s | 🟡 Speed met (100% under 3 s). The laugh score is not measured yet. |

**Stage 2: voice cast and sound mixing**

| Plan item | Status |
| --- | --- |
| Four or five tuned character voices | ✅ Day 6: four characters plus Classic |
| Voice per moment, character switch, voice picker | ✅ Day 6 |
| Layered audio and mixer | ✅ Day 7, plus two-voice duets on Day 8 |
| Sound bank tagged by mood | ✅ Day 7: 24 effects, 14 interjections, plus 118 meme clips |
| Stream overlay link (OBS browser source) | ⬜ No overlay view yet, and the page has not been tried inside OBS. |
| Side-by-side voice test with people | ⬜ The laugh report's *By voice* and *By sound* tables are ready for it. |
| **Done when:** testers prefer the cast, and layered roasts start in under 3 s | 🟡 Speed met (100% under 3 s). The preference test is not run. |

**Stage 3: fine-tune and re-check speed**

| Plan item | Status |
| --- | --- |
| Training set from laugh-scored roasts, fine-tuned small model, comparison | ⬜ Waits for the friend tests (`npm run laughs -- --winners` collects the score-3 roasts). |
| Cost per hour of use | ⬜ Not tracked. Per-roast cost is estimated in [render.yaml](../render.yaml). |

**Product and launch**

| Plan item | Status |
| --- | --- |
| A live link anyone can open | ✅ https://nofilter-5gsz.onrender.com/, protected by daily budgets |
| Share: save the last 30 seconds as a clip with captions | ⬜ |
| 30–60 second demo video | ⬜ |
| Write-up with the speed table | ✅ [README](../README.md), the speed tables and this log. Laugh scores and the Stage 3 comparison will follow. |
| Chrome extension | ⬜ Planned for after Stage 3 |

**What is left, in order:** run the friend tests → the side-by-side voice test → record the demo video → Stage 3 (fine-tune and compare) → clip sharing.

---

*The rest of this file is the original plan, kept for reference.*

## What success looks like

- A stranger opens the link, plays for two minutes, and laughs out loud at least once.
- The first spoken reaction arrives in under 3 seconds, and in under 1.5 seconds where possible.
- A short clip of the roast is funny enough that people post it themselves.
- The project shows real-time voice engineering: speed numbers, a humor quality score, and a clear build story.

## The experience

1. **Open the page.** Press one button to start listening, and pick a roast level: Gentle, Spicy or Savage.
2. **Play.** The page hears the player and the game through the microphone or the stream audio.
3. **Something happens.** A scream, a crash, a long silence, a panic, a lucky escape, a rage quit.
4. **A reaction lands.** A quick sound within a second (a gasp, a laugh), then the roast itself in a character voice.
5. **Running jokes build.** The roaster remembers what happened five minutes ago and brings it back later.
6. **Share.** One tap saves the last 30 seconds as a short clip with the roast audio and captions.

### Where it runs

| Surface | Role | When |
| --- | --- | --- |
| Web page | The core product. Works on any phone or laptop. | Stage 1 |
| Stream overlay (OBS browser source) | Same page, shown on stream so viewers hear the roast. | Stage 1 to 2 |
| Chrome extension | Adds the roaster to any stream a viewer is watching. | After Stage 3 |

## Humor design

The gap between what happened and what the roaster says is the whole project, so the humor gets its own design.

**Six ingredients of a good roast**

| Ingredient | Meaning | Example |
| --- | --- | --- |
| Specific | Mentions the exact thing that just happened | "You braked for a pigeon and hit a bus." |
| Short | Under 15 words | "Parking like a raccoon with a license." |
| Exaggerated | Takes the real moment one step too far | "That escape plan had the energy of a toddler hiding behind a curtain." |
| Callback | Brings back an earlier moment from the session | "Third time in the ocean. Is the car a boat now?" |
| Rule of three | Two normal beats and a surprise | "Fast, loud, and completely lost." |
| Warm underneath | Teases the play, never the person | "Brave. Wrong, but brave." |

**Roast levels:** *Gentle* (friendly teasing), *Spicy* (sharper, more exaggeration, still playful), *Savage* (big, theatrical, aimed at gameplay only).

**How humor is built and tested**

- **Humor guide:** one page holding the voice, the six ingredients, and 30 hand-written example roasts.
- **Moment types:** each detected moment (crash, scream, silence, lucky win, rage quit, panic) gets its own joke shapes.
- **Generate several, pick one:** the model writes three candidates fast; a pick step chooses the funniest and shortest.
- **Laugh score:** test sessions end with a friend rating (0 to 3), logged next to each roast. This is the main quality metric.
- **Keep the winners:** roasts that score 3 feed the example set and later become training data.

## Live pipeline

Eight steps run as one continuous stream, so no step waits for the previous one to finish:

1. **Audio in** – capture mic and game audio in ~100 ms chunks.
2. **Listen** – detect speech, screams, laughter, loud bangs and silence; decide if a moment is worth a roast.
3. **Transcribe** – streaming speech-to-text with partial words.
4. **Context** – last 30 seconds, persona, roast level and running jokes combined into one short prompt.
5. **Roast writer** – a fast LLM streams a roast of at most 15 words, shaped by moment type.
6. **Chunker** – the first complete phrase goes to voice immediately.
7. **Voice cast** – text-to-speech in the chosen voice, mixed with laughs, screams and effects.
8. **Output** – plays in the browser or stream overlay and records the clip for sharing.

A **fast lane** plays an instant pre-made reaction (gasp, "ooooh", laugh) within about half a second while the roast is still being written.

### Speed budget (planning targets)

| Step | Target |
| --- | --- |
| Audio chunk and moment detect | 100–200 ms |
| Speech to text | 200–400 ms |
| Build the prompt | < 50 ms |
| Roast, first phrase | 300–700 ms |
| Voice, first audio | 200–400 ms |
| Play back | 50–100 ms |
| **Total to first sound** | **~1–2 s (hard ceiling: 3 s)** |

Speed tricks: stream everything, start early on detected moments, fast lane reactions, short roasts, warm connections opened at session start, pre-written roasts during quiet moments, and a timestamp logged at every step.

## Roadmap

### Stage 1: Funny roasts, fast
Listening page, moment detector, roast writer, one default voice, humor guide, speed log and fast lane.
**Done when:** average laugh score ≥ 2/3 and 90% of roasts start speaking in under 3 seconds (tested with 10 friends, 3 sessions each).

### Stage 2: Voice cast and sound mixing
Four or five tuned character voices (e.g. dramatic announcer, tired sarcastic friend, over-excited kid, calm grandma), voice-per-moment selection, layered multi-voice audio with a simple mixer, a tagged sound bank, and user character switching.
**Done when:** testers prefer the cast over the single voice and layered roasts still start in under 3 seconds.

### Stage 3: Fine-tune and re-check speed
Curate high-scoring roasts from Stages 1–2, add strong-model-generated roasts that pass the laugh test, fine-tune a small model, and compare prompted vs. fine-tuned on laugh score, time to first sound, and cost per hour.
**Done when:** the fine-tuned model matches the laugh score and cuts latency or cost enough to show in the results table.

## Execution plan (14 working days)

| When | Task | Output |
| --- | --- | --- |
| Day 1 | Project setup, browser audio capture, default voice, roast from a typed moment | Page that speaks a roast on a button press |
| Day 2 | Streaming STT, moment detector, end-to-end wiring | Live loop: speak, hear a roast |
| Day 3 | Humor guide, 30 examples, moment types, three candidates and pick step | First funny version |
| Day 4 | Streaming everywhere, fast lane, warm connections, timing log | Speed table with real numbers |
| Day 5 | Friend testing, laugh scores, fix weakest moment types | Stage 1 complete, demo clip v1 |
| Days 6–8 | Voice cast, sound bank, layered mixer | Multi-voice roasts |
| Days 9–10 | Voice picker, character switch, side-by-side test, stream overlay link | Stage 2 complete, demo clip v2 |
| Days 11–13 | Training set, fine-tune small model, comparison | Results table: laugh, speed, cost |
| Day 14 | Final speed run, clean up, build story, publish | Launch |

### Metrics tracked from day one

| Metric | Target |
| --- | --- |
| Time to first sound (median) | < 1.5 s |
| Time to first sound (p90) | < 3 s |
| Laugh score (0–3) | ≥ 2 on average |
| Roast length | ≤ 15 words |
| Cost per hour of use | Tracked in Stage 1, improved in Stage 3 |

### Planned deliverables

- A live link anyone can open and try.
- A 30–60 second video of the best roasts with voices and layered sounds.
- A write-up with the speed table, laugh scores and Stage 3 comparison, plus the code repository and humor guide.

## Guiding principle

People laugh. Every decision is judged by one question: *did that make the roast funnier or faster?* If a change does neither, it waits.

## License

Licensed under the [Apache License 2.0](../LICENSE).
