// Ghost Token Radar — pricing launches that haven't happened.
// Entry program (Node 22, standard library only).
//
// Reads the sealed snapshot, ranks every eligible pre-token protocol with the
// model in lib/model.ts, and writes the gate's four outputs:
//   /output/board.json     the ranked board (rank, implied value, farm steps)
//   /output/data.js        the same radar as window.RADAR for the dashboard
//   /output/dashboard/     the static page (copied from this repo)
//   /output/screenshots/   board, detail and filtered views (copied)
//   /output/dossier.json   buildDossier from vendor/makefun-board.ts, last,
//                          because the scorer rebuilds and byte-compares it
//
// In the grader the snapshot is /input/snapshot.json and the output is
// /output. Locally:  MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot>
// (--input also accepts a directory, MAKEFUN_INPUT_DIR a directory, and
// --output a directory.) Both runs of the program write identical bytes:
// the model reads no clock and breaks every tie by slug.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

function arg(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? null : withEquals.slice(name.length + 3);
}

const inputArg = arg('input') ?? process.env.MAKEFUN_INPUT_DIR ?? '/input';
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token-radar: no snapshot at ${inputFile} (pass --input <file|dir>)\n`);
  process.exit(2);
}
const out = arg('output') ?? process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snapshot);
const issue = boardIssue(radar.rows, snapshot);
if (issue !== null) {
  process.stderr.write(`token-radar: refusing to write a board the gate would refuse: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({
  as_of: radar.as_of,
  model: 'TVL x category peer mcap/TVL multiple (log-shrunk) x saturation x 7d growth x maturity x chain breadth',
  rows: radar.rows,
})}\n`);
// data.js lives beside dashboard/, never inside it: the dossier prints the
// dashboard's source, and the data would crowd the page's own code out of it.
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const page = copyDir(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyDir(join(here, 'screenshots'), join(out, 'screenshots'));
if (!page.includes('index.html')) {
  process.stderr.write('token-radar: dashboard/index.html is missing\n');
  process.exit(1);
}
if (shots.length < 3) {
  process.stderr.write(`token-radar: screenshots/ holds ${shots.length} images, want 3 (board, detail, filtered)\n`);
  process.exit(1);
}

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const watchOnBoard = radar.rows.filter((r) => r.watchlist).length;
process.stdout.write(
  `token-radar: ${radar.universe.protocols} protocols, ${radar.universe.tokenized} record a token (peers only), ` +
  `${radar.rows.length} pre-token rows ranked, watchlist covered ${watchOnBoard}/${radar.universe.watchlist}\n` +
  `token-radar: wrote board.json, data.js, dashboard/ (${page.length} files), screenshots/ (${shots.length} images), dossier.json to ${out}\n`,
);
