# Stage 2 speed table (sound layers on, voice cast on Auto)

Measured on 2026-11-23 from `data/timing-log.jsonl`, with sound layers on. All times count from the moment the roast is triggered. Median (p50) and 90th percentile (p90).

## At a glance

| Style | roasts | starts speaking, p50 | p90 | slowest | under 3 s | under 1.5 s |
| --- | --- | --- | --- | --- | --- | --- |
| Quick (one roast) | 12 | 841 ms | 985 ms | 1.00 s | 100% | 100% |
| Best of 3 (self-pick) | 12 | 1.17 s | 1.43 s | 1.59 s | 100% | 92% |
| Duet (two voices) | 12 | 1.50 s | 1.73 s | 1.74 s | 100% | 42% |

## Quick (one roast)  (12 roasts)

| Step | What it measures | p50 | p90 | n | Target |
| --- | --- | --- | --- | --- | --- |
| Reaction (fast lane) | trigger to the first layer being started (speaker latency not included) | 0 ms | 1 ms | 12 | under 100 ms |
| Build the prompt | server builds the prompt | 0 ms | 0 ms | 12 | under 50 ms |
| First LLM token | writer starts answering | 362 ms | 575 ms | 12 | 300-700 ms |
| Write | roast text is final (includes a failed duet attempt, if any) | 513 ms | 687 ms | 12 |  |
| Voice, first audio | server: voice request to first audio byte | 195 ms | 244 ms | 12 | 200-400 ms |
| Voice, in the browser | browser asks for audio until it plays | 264 ms | 326 ms | 12 | 50-400 ms |
| Roast starts speaking | trigger to the first word of the roast | 841 ms | 985 ms | 12 | about 1-2 s, ceiling 3 s |

Roast starts in under 3 s: 100% of roasts. Under 1.5 s: 100%.

## Best of 3 (self-pick)  (12 roasts)

| Step | What it measures | p50 | p90 | n | Target |
| --- | --- | --- | --- | --- | --- |
| Reaction (fast lane) | trigger to the first layer being started (speaker latency not included) | 0 ms | 0 ms | 12 | under 100 ms |
| Build the prompt | server builds the prompt | 0 ms | 0 ms | 12 | under 50 ms |
| First LLM token | writer starts answering | 468 ms | 716 ms | 12 | 300-700 ms |
| Write | roast text is final (includes a failed duet attempt, if any) | 893 ms | 1.18 s | 12 |  |
| Voice, first audio | server: voice request to first audio byte | 177 ms | 198 ms | 12 | 200-400 ms |
| Voice, in the browser | browser asks for audio until it plays | 245 ms | 269 ms | 12 | 50-400 ms |
| Roast starts speaking | trigger to the first word of the roast | 1.17 s | 1.43 s | 12 | about 1-2 s, ceiling 3 s |

Roast starts in under 3 s: 100% of roasts. Under 1.5 s: 92%.

## Duet (two voices)  (12 roasts)

| Step | What it measures | p50 | p90 | n | Target |
| --- | --- | --- | --- | --- | --- |
| Reaction (fast lane) | trigger to the first layer being started (speaker latency not included) | 0 ms | 1 ms | 12 | under 100 ms |
| Build the prompt | server builds the prompt | 0 ms | 0 ms | 12 | under 50 ms |
| First LLM token | writer starts answering | 375 ms | 510 ms | 12 | 300-700 ms |
| Write | roast text is final (includes a failed duet attempt, if any) | 1.23 s | 1.44 s | 12 |  |
| Voice, first audio | server: voice request to first audio byte | 187 ms | 225 ms | 12 | 200-400 ms |
| Voice, in the browser | browser asks for audio until it plays | 268 ms | 283 ms | 12 | 50-400 ms |
| Roast starts speaking | trigger to the first word of the roast | 1.50 s | 1.73 s | 12 | about 1-2 s, ceiling 3 s |

Roast starts in under 3 s: 100% of roasts. Under 1.5 s: 42%. Fell back to a single roast: 0 of 12.
