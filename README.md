# RoastCast

**A live AI comedian for gamers.** It listens while you play and, within about a second, roasts what just happened in a cast of character voices, with sound effects and meme clips timed like a live show.

[![Live demo](https://img.shields.io/badge/live%20demo-nofilter--5gsz.onrender.com-ff8a1f)](https://nofilter-5gsz.onrender.com/)
![Tests](https://img.shields.io/badge/tests-149%20passing-3ddc97)
![Node](https://img.shields.io/badge/node-%E2%89%A522.9-5b8cff)
![Dependencies](https://img.shields.io/badge/runtime%20dependencies-1%20(ws)-9a9aa6)
[![License](https://img.shields.io/badge/license-Apache%202.0-9a9aa6)](LICENSE)

**[Try it live](https://nofilter-5gsz.onrender.com/)**: no sign-up. Pick a moment and press *Roast me*, or press *Start listening*, put on headphones and just play. (The free server sleeps when idle, so the first visit can take up to a minute.)

![RoastCast: an AI duet roast on stage, with the voice cast and sound layers](docs/screenshot.jpg)

> **Hiring manager or recruiter?** The 60-second version, with résumé bullets and a STAR write-up, is in [docs/resume.md](docs/resume.md).

---

## What it does

You crash your car into the ocean for the third time. Before the moment has passed you hear a crowd go *"oooh"*, Grandma mutters *"Oh my."*, and then:

> **The Announcer:** Third ocean dive, folks! Is the car auditioning for Splash Zone?
> **Hyper Kid:** No way, it's a submarine now!

That is a real roast from the live demo. RoastCast:

- **Hears the moment.** The microphone audio is streamed to live speech-to-text while a detector in the browser watches loudness and words. It reacts to screams, crashes (sharp bangs), long silences, and what you say.
- **Writes a joke that fits.** A written humor guide, 30 hand-written examples and per-moment joke shapes steer the model. It writes three takes and keeps its funniest, at most 15 words, specific to what happened, teasing the play and never the person. It remembers the session, so running jokes come back ("third time in the ocean").
- **Performs it in character.** Four characters, each with its own voice, tuning and writing style: a breathless **Announcer**, a deadpan **Tired Friend**, an over-excited **Hyper Kid**, and a sweetly disappointed **Grandma**. In *Duet* style, one roasts and another tops it.
- **Mixes it like a show.** An instant reaction sound plays the moment a roast is triggered, a second character interjects, the roast lands, and a sting (rimshot, sad trombone, air horn) or a meme clip closes it.
- **Uses your meme sounds.** Drop clips into `sounds/` and most roasts become the clip that best answers the moment, starting in about 0.1 s.

## Measured speed

Time from the moment being triggered to the first word of the roast, measured through the real page (36 roasts, the three styles interleaved, sound layers on). Full tables: [Stage 1](docs/speed-table.md), [Stage 2](docs/speed-table-stage2.md).

| Style | Median | 90th percentile | Under 3 s |
| --- | --- | --- | --- |
| Sound clip (your meme sounds) | about 0.1 s | 0.25 s | 100% |
| Quick (one AI roast) | 0.84 s | 0.99 s | 100% |
| Best of 3 (default) | 1.17 s | 1.43 s | 100% |
| Duet (two voices) | 1.50 s | 1.73 s | 100% |

The instant reaction sound starts within a few milliseconds of the trigger in every style, so a roast never starts in silence. Measured locally; the free hosting tier adds about a second.

## How it works

```mermaid
flowchart LR
  mic["Microphone"] -->|"AudioWorklet: 16 kHz PCM, 100 ms chunks"| ws["WebSocket"]
  ws --> srv["Node server"]
  srv -->|"audio stream"| dg["Deepgram nova-3"]
  dg -->|"live words"| det["Moment detector (browser)"]
  det -->|"scream, crash, silence, speech"| api["Roast API"]
  api --> clip["Your sound clips: picked by tags or by the model"]
  api --> llm["OpenAI gpt-4.1-mini: 3 takes, self-pick"]
  llm --> tts["ElevenLabs: a voice per character, streamed"]
  clip --> mix["Web Audio mixer"]
  tts --> mix
  mix --> out["Speakers or stream"]
```

- **Everything streams, and nothing waits that does not have to.** The voice request starts the moment the roast text exists, in parallel with the response travelling to the browser, and the audio is buffered so a replay costs nothing. A duet sends both lines to the voice service at once and stitches the audio in order.
- **The first layer always starts at time zero.** The mixer schedules every sound on the Web Audio timeline, so the reaction, the interjection, the roast and the sting overlap without ever delaying the first sound.
- **Quality is enforced in code, not only in the prompt.** Takes over the word limit, copies of the hand-written examples, stock phrases ("official ceremony", "filed a complaint") and lines that are not in the character's voice are dropped, but only while a better take is left, so there is always a roast.
- **It never roasts itself.** Detection pauses while anything plays and resumes only after the last sound has finished.

## Engineering highlights

- **Decisions made from measurements.** Every speed change was measured first: having the writer pick its own best take instead of a second judge call cut the median from 1.39 s to 1.02 s. Streaming text into the voice service, prompt caching, a keep-alive HTTP agent and a smaller model were measured too, and rejected because they did not help.
- **Bugs found by checking, not by luck.** An audio-levelling step was silently cutting 1.2 s sound effects to 0.8 s; a stitched duet had a decoder error exactly at the seam (a metadata tag in mid-stream); duets failed 1 time in 7 because only 58% of the model's exchanges fit the word limit. Each was traced, fixed and covered by a test.
- **Safe to leave online.** The public demo needs no password; daily budgets protect the API credit instead (AI roasts per day and per visitor, live-listening minutes, a per-session cap), a failed attempt is refunded, and when a budget runs out roasts switch to the free sound clips. Rate limits use the visitor's real address behind the proxy. Without an explicit choice, a public deploy locks itself.
- **Content safety.** Meme clips with slurs, attacks on a person, sexual or self-harm content or strong swearing are disabled, their words are never stored, and only enabled clips can be served (path traversal is tested).
- **Tested without the network.** 149 tests, including the roaster driven by a scripted fake model, the audio pipeline's buffering, the detector, the budgets and the access rules.

## Tech stack

| Area | Used |
| --- | --- |
| Server | Node.js (plain `http`, one dependency: `ws`) |
| Browser | Vanilla JavaScript, Web Audio API (AudioWorklet, mixer), WebSockets |
| Speech-to-text | Deepgram nova-3, streaming |
| Writing | OpenAI gpt-4.1-mini, JSON mode, streamed |
| Voices and effects | ElevenLabs Flash v2.5 (streaming text-to-speech) and sound generation |
| Hosting | Render (blueprint in [render.yaml](render.yaml)) |
| Tests | Node's built-in test runner |

## Run it locally

Requires Node.js 22.9 or newer.

```bash
git clone https://github.com/vishalgwu/Nofilter.git
cd Nofilter
npm install
cp .env.example .env    # then add your OpenAI, ElevenLabs and Deepgram keys
npm start               # http://localhost:3000
npm test                # 149 tests
```

Open http://localhost:3000, pick a moment and press **Roast me**, or press **Start listening** (use headphones so it does not hear itself). Without keys the page still loads; the status pill says which key is missing.

## Deploy

The repository deploys to [Render](https://render.com) as a public demo protected by daily budgets. In Render: **New > Blueprint**, pick this repository, and paste the three keys when asked (never into the repository). Budgets, and how to make the site private with an access code instead, are explained in [render.yaml](render.yaml) and the [build log](docs/build-log.md#put-it-online-render).

## Project structure

```
client/          the page: app.js (flow), detector.js (moments), worklet.js (mic capture),
                 mixer.js + soundbank.js (sound layers), fastlane.js, styles.css
server/          index.js (routes, WebSocket relay, budgets), roaster.js (writing modes),
                 humor.js (prompts, filters, session memory), cast.js (characters),
                 speech.js (voices, audio buffering), memes.js (your clips), guard.js, laugh.js
humor/           guide.md (the humor guide), moments.json (30 examples), cast.json (characters),
                 memes.json (the reviewed clip catalogue)
scripts/         speed and laugh reports, humor eval, sound and voice generators, clip scanner
test/            149 tests
docs/            build log, speed tables, friend-testing guide, resume notes
sounds/          your meme clips (only the enabled ones are committed)
```

## Useful scripts

| Command | What it does |
| --- | --- |
| `npm run eval -- --cast --duet` | Prints every candidate roast for a spread of moments, per character, as duets |
| `npm run speed` | Speed table (median and 90th percentile for every step) from the timing log |
| `npm run laughs` | Laugh-score report from friend tests, with the Stage 1 check and the weakest moment type |
| `node --env-file=.env scripts/scan-memes.mjs` | Catalogues new clips in `sounds/`: length, loudness, transcript, tags |

## Status

Stages 1 and 2 are built, measured and live. What is still open is testing with real people, which the next stage depends on.

| Stage | Plan | Status |
| --- | --- | --- |
| 1. Funny roasts, fast | Live loop, humor guide, speed work, friend testing | ✅ Built and measured (100% of roasts under 3 s). 🟡 The friend laugh-testing kit is ready, but the 10-friend sessions have not been run. |
| 2. Voice cast and sound mixing | Characters, voice per moment, layered audio, sound bank | ✅ Built and measured, plus duets and meme clips. 🟡 The side-by-side preference test with people is still to do. |
| 3. Fine-tune and re-check speed | A smaller fine-tuned model compared on laughs, speed and cost | ⬜ Not started: it needs the laugh-scored roasts from friend testing as training data. |

**Still to do, in order**

1. Run the friend laugh tests (10 friends, 3 sessions each) with the [test guide](docs/day5-test-guide.md), and check the Stage 1 target of an average laugh score of 2 out of 3.
2. Run the side-by-side test of the voice cast against the single voice.
3. Record a 30 to 60 second demo video.
4. Stage 3: fine-tune a small model on the best-scored roasts, and compare it on laughs, speed and cost per hour.
5. Later ideas from the plan: save the last 30 seconds as a shareable clip, a stream overlay view for OBS, and a Chrome extension.

Every item in the [project plan](RoastCast_Project_Plan.pdf) is checked off in [Plan vs. what is built](docs/build-log.md#plan-vs-what-is-built). How each piece was built, day by day, is in the [build log](docs/build-log.md).

## License

[Apache 2.0](LICENSE). The sound clips in `sounds/` are third-party meme audio included for this non-commercial demo; they are not covered by this license.
