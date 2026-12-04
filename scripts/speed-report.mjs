// Turns data/timing-log.jsonl into a speed table (median and 90th percentile for every step).
//   node scripts/speed-report.mjs                          print the table
//   node scripts/speed-report.mjs --write                  also save it to docs/speed-table.md
//   node scripts/speed-report.mjs --since 2026-11-23T05:50:00Z   ignore older rows
//   node scripts/speed-report.mjs --layered on|off         only roasts with the sound layers on (or off)
//   node scripts/speed-report.mjs --write --out speed-table-stage2.md --title "Stage 2 speed table"
// Only rows logged since Day 4 (they carry a "mode") are used. A duet that fell back to a single roast is counted
// as a duet, because that is what the person asked for and waited for (and its failed attempt is in the time).

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize } from '../server/stats.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(ROOT, 'data', 'timing-log.jsonl');
const args = process.argv.slice(2);
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : null);
const since = value('--since') ? Date.parse(value('--since')) : 0;
const layered = value('--layered'); // 'on' | 'off' | null
const title = value('--title') || 'RoastCast speed table';
const outName = value('--out') || 'speed-table.md';

// [column, label, what it is, target]
const STEPS = [
  ['reactionMs', 'Reaction (fast lane)', 'trigger to the first layer being started (speaker latency not included)', 'under 100 ms'],
  ['detectMs', 'Detect (speech only)', 'last sound to the decision to roast', '100-400 ms'],
  ['promptMs', 'Build the prompt', 'server builds the prompt', 'under 50 ms'],
  ['firstTokenMs', 'First LLM token', 'writer starts answering', '300-700 ms'],
  ['candMs', 'Write', 'roast text is final (includes a failed duet attempt, if any)', ''],
  ['pickMs', 'Judge', 'separate judge call ("best" mode only)', ''],
  ['llmMs', 'Write + judge', 'roast text is final (with the judge)', ''],
  ['ttsFirstByteMs', 'Voice, first audio', 'server: voice request to first audio byte', '200-400 ms'],
  ['voiceMs', 'Voice, in the browser', 'browser asks for audio until it plays', '50-400 ms'],
  ['roastStartMs', 'Roast starts speaking', 'trigger to the first word of the roast', 'about 1-2 s, ceiling 3 s'],
];
const MODE_NAME = {
  quick: 'Quick (one roast)', self: 'Best of 3 (self-pick)', duet: 'Duet (two voices)', best: 'Best of 3 + judge (Day 3)',
};
const ORDER = ['quick', 'self', 'duet', 'best'];

const raw = await readFile(LOG, 'utf8').catch(() => '');
const rows = raw.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((r) => r && r.type === 'roast' && r.mode && Date.parse(r.ts) >= since)
  .filter((r) => layered == null || (layered === 'on') === (r.layered === true))
  .map((r) => ({ ...r, style: r.fellBackFrom || r.mode })); // a duet that fell back still counts as a duet
if (!rows.length) { console.log('No matching roasts in the log yet. Run some roasts first.'); process.exit(0); }

const fmt = (v) => (v == null ? '-' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v} ms`);
const pctUnder = (xs, ms) => (xs.length ? Math.round((xs.filter((s) => s < ms).length / xs.length) * 100) : 0);
const styles = ORDER.filter((s) => rows.some((r) => r.style === s));

let md = `# ${title}\n\nMeasured on ${new Date().toISOString().slice(0, 10)} from \`data/timing-log.jsonl\`` +
  `${layered ? `, with sound layers ${layered}` : ''}. All times count from the moment the roast is triggered. ` +
  'Median (p50) and 90th percentile (p90).\n';
const out = [];

// ---- the comparison at a glance ----
md += '\n## At a glance\n\n| Style | roasts | starts speaking, p50 | p90 | slowest | under 3 s | under 1.5 s |\n| --- | --- | --- | --- | --- | --- | --- |\n';
out.push('style                 n   p50       p90       slowest   <3s   <1.5s');
for (const s of styles) {
  const g = rows.filter((r) => r.style === s);
  const st = g.map((r) => r.roastStartMs).filter(Number.isFinite);
  const sm = summarize(st);
  const worst = Math.max(...st);
  md += `| ${MODE_NAME[s]} | ${g.length} | ${fmt(sm.p50)} | ${fmt(sm.p90)} | ${fmt(worst)} | ${pctUnder(st, 3000)}% | ${pctUnder(st, 1500)}% |\n`;
  out.push(`${MODE_NAME[s].padEnd(22)}${String(g.length).padStart(2)}  ${fmt(sm.p50).padStart(8)}  ${fmt(sm.p90).padStart(8)}  ${fmt(worst).padStart(8)}  ${String(pctUnder(st, 3000)).padStart(3)}%  ${String(pctUnder(st, 1500)).padStart(4)}%`);
}

// ---- every step, per style ----
for (const style of styles) {
  const m = rows.filter((r) => r.style === style);
  const starts = m.map((r) => r.roastStartMs).filter(Number.isFinite);
  md += `\n## ${MODE_NAME[style]}  (${m.length} roasts)\n\n| Step | What it measures | p50 | p90 | n | Target |\n| --- | --- | --- | --- | --- | --- |\n`;
  out.push(`\n== ${MODE_NAME[style]} (${m.length} roasts) ==`);
  for (const [key, label, what, target] of STEPS) {
    // detect delay only means something for spoken moments (for silence it is just the 8 s wait)
    const rowsForStep = key === 'detectMs' ? m.filter((r) => r.momentType === 'speech') : m;
    const s = summarize(rowsForStep.map((r) => r[key]));
    if (!s.n) continue;
    if (style !== 'best' && (key === 'pickMs' || key === 'llmMs')) continue; // no judge step in this style
    md += `| ${label} | ${what} | ${fmt(s.p50)} | ${fmt(s.p90)} | ${s.n} | ${target} |\n`;
    out.push(`${label.padEnd(24)} p50 ${fmt(s.p50).padStart(8)}   p90 ${fmt(s.p90).padStart(8)}   n=${s.n}`);
  }
  let line = `Roast starts in under 3 s: ${pctUnder(starts, 3000)}% of roasts. Under 1.5 s: ${pctUnder(starts, 1500)}%.`;
  if (style === 'duet') {
    const fell = m.filter((r) => r.fellBackFrom).length;
    line += ` Fell back to a single roast: ${fell} of ${m.length}.`;
  }
  md += `\n${line}\n`;
  out.push(line);
}

console.log(out.join('\n'));
if (args.includes('--write')) {
  const file = path.join(ROOT, 'docs', outName);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, md);
  console.log(`\nSaved ${path.relative(ROOT, file)}`);
}
