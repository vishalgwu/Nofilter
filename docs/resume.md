# RoastCast: résumé notes

Ready-to-use résumé lines and an interview story for this project. Every number here comes from the project's own measurements (the timing log, the test suite and the clip catalogue). Laugh scores are not claimed, because the friend tests have not been run yet.

**Live demo:** https://nofilter-5gsz.onrender.com/ · **Code:** https://github.com/vishalgwu/Nofilter

---

## One-line project summary

> **RoastCast**: a real-time AI comedian for gamers. It hears a moment through the microphone and, in about 1 second, performs a roast in character voices with sound effects and meme clips. Built with Node.js, WebSockets, Web Audio, Deepgram, OpenAI and ElevenLabs, and deployed live.

**Tech:** Node.js · WebSockets · Web Audio API (AudioWorklet) · Deepgram streaming speech-to-text · OpenAI gpt-4.1-mini · ElevenLabs text-to-speech · Render · Node test runner

---

## Résumé bullets

Each bullet follows the STAR shape in one line: what was done (action), how, and the measured result. Pick 3 to 5.

**RoastCast: Real-Time AI Comedy Engine** | Node.js, WebSockets, Web Audio, OpenAI, Deepgram, ElevenLabs | [Live demo](https://nofilter-5gsz.onrender.com/)

- 🎙️ **Built a real-time voice AI pipeline** (mic → streaming speech-to-text → LLM → streaming text-to-speech → Web Audio mixer) that delivers a spoken, in-character roast in a **1.17 s median**, with **100% of 36 measured roasts under the 3 s target**.
- ⚡ **Cut median latency by 27% (1.39 s → 1.02 s)** by replacing a second "judge" LLM call with single-call self-selection among three takes. Also benchmarked four other optimizations (streamed TTS, prompt caching, keep-alive agents, a smaller model) and **rejected each one with data** because it did not help.
- 🎭 **Designed a four-character voice cast with two-voice "duets"** and a layered audio mixer (reaction, interjection, roast, sting) scheduled on the Web Audio timeline, so the **first sound plays within milliseconds of the trigger**.
- 🔊 **Built a meme-clip engine** that catalogued **166 audio clips** (length, loudness, transcript, tags), **automatically excluded 23 unsafe clips**, and matches the 118 enabled clips to the moment, so clip roasts start in **about 0.1 s** at no API cost.
- 🐛 **Found and fixed silent audio and model bugs by measuring them**: a normalization step that cut 1.2 s effects to 0.8 s, a decoder error at a stitched-MP3 seam (a mid-stream ID3 tag), and duets that fell back **1 time in 7** (only 58% of the model's exchanges fit the word limit). **Fallbacks went to 0 of 12** after the fix.
- 🛡️ **Shipped a public, password-free demo that is safe to leave online**: daily and per-visitor spending budgets with refunds on failure, proxy-aware rate limits, a secure-by-default lock for public hosts, and path-traversal-tested file serving.
- ✅ **Wrote 149 automated tests that need no network**, including a scripted fake LLM for the roast writer, audio buffering, the moment detector, budgets and access rules. The server uses **just one runtime dependency** (`ws`).

### Short version (when space is tight)

- Built a real-time voice AI comedian (Node.js, WebSockets, Web Audio, OpenAI, Deepgram, ElevenLabs) that performs in-character roasts in a **1.17 s median, 100% under 3 s**. Deployed live with spending budgets and **149 offline tests**.
- **Cut latency by 27%** by replacing a second LLM judge call with self-selection, and **rejected four other optimizations with benchmarks**.

---

## STAR story (for interviews)

Use this for "Tell me about a project you're proud of", "a hard technical problem" or "a time you used data to make a decision". It takes about 2 minutes to tell.

### Situation

Streamers and gamers love live reactions, but an AI comedian is only funny if it is **fast**. A joke that arrives 5 seconds after you crash your car lands on a different moment. Chaining speech-to-text, an LLM and text-to-speech normally takes several seconds, and the output can be generic, repetitive or mean.

### Task

I set out to build **RoastCast**, an AI that listens while you play and roasts the moment **within 3 seconds** (aiming for about 1 second). It had to be in character voices, funny in a specific way rather than generic, never mean to the player, and safe to put online for anyone, including recruiters, without running up API bills.

### Action

- **Streamed every stage.** An AudioWorklet sends 16 kHz audio over a WebSocket to Deepgram. The TTS request starts the instant the roast text exists, and a Web Audio mixer schedules the reaction sound at time zero, so the user hears something immediately.
- **Measured before optimizing.** I logged the timing of every step and built a speed report (median and 90th percentile). The biggest win came from **removing** a call: the model writes three takes and picks its own best instead of a second judge call. That took the median from **1.39 s to 1.02 s**. I also tested streamed TTS, prompt caching, keep-alive connections and a smaller model, and **dropped all four** because the data showed no gain.
- **Enforced quality in code, not only in the prompt.** A humor guide and 30 examples steer the model. Filters then drop takes that are too long, copied, clichéd or out of character, but only while a better take remains, so there is always a roast.
- **Debugged by checking outputs, not assuming.** I found an audio-levelling step that was cutting effects short, an ID3 tag causing a decoder error at the seam of stitched duets, and a duet failure rate of 1 in 7. I traced the last one to the word limit, fixed all three and covered each with a test.
- **Made it safe to leave online.** I replaced the password with daily and per-visitor budgets that refund failed attempts, added proxy-aware rate limits, filtered unsafe meme clips, and made public deploys lock themselves unless explicitly opened.

### Result

- **1.17 s median** to the first word of a full AI roast, **0.84 s** in quick mode, **about 0.1 s** for meme clips. **100% of measured roasts finished under 3 s**.
- **27% faster** from one data-driven design change. Duet fallbacks went from **1 in 7 to 0 of 12**.
- **149 passing tests** with no network needed, and **1 runtime dependency**.
- **Live and public** at nofilter-5gsz.onrender.com, open to anyone, with its cost capped by design.

**What I learned:** in real-time AI, the fastest call is the one you remove. Measuring each step turned "it feels slow" into specific decisions, and several "obvious" optimizations turned out not to help at all.

---

## Likely interview follow-ups

| Question | Short answer |
| --- | --- |
| Why not a bigger or smaller model? | A smaller model was measured and was not meaningfully faster end to end. Network and TTS dominate, so quality won. A fine-tuned small model is the planned Stage 3, once laugh-scored data exists. |
| How do you know it's funny? | I don't claim that yet. A friend laugh-testing kit with a scoring report is built, but those sessions have not been run. The speed claims are measured. |
| How do you stop it being offensive? | The humor guide targets the play, never the person. The code filters drop takes that break the rules, and unsafe meme clips are disabled with their words never stored. |
| What would you do next? | Run the friend tests, use the laugh-scored roasts to fine-tune a smaller model (Stage 3), and compare it on laughs, speed and cost. |
