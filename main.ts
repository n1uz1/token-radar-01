// Token Radar — entrypoint (Node 22, standard library only, no install step).
//
// Reads the sealed DefiLlama snapshot, ranks the pre-token protocols by the
// model's implied value, and writes everything the dashboard and the judge
// need into the output directory:
//
//   board.json    the ranked board (200 rows) and the live-token list
//   data.js       the same board as window.RADAR, read by dashboard/app.js
//   dashboard/    a copy of the static page (index.html, app.css, app.js)
//   screenshots/  a copy of the three dashboard screenshots
//   dossier.json  the make.fun dossier built from dashboard/ + screenshots/
//
// Run it from the repository root:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
//
// --input is optional: with no --input the program looks for snapshot.json
// in $MAKEFUN_INPUT_DIR first, then /input, then ./input, in that order.
// The grader runs it with no arguments at all, only the two env vars set,
// so it must never fail just because --input was left out.
//
// No network is used anywhere: the sealed snapshot is the only data source,
// and the dashboard it writes renders with no network either.

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, MODEL, MODEL_VERSION, type SnapshotProtocol } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The sealed snapshot as the kit ships it. */
interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/**
 * The flags this program takes, with the output directory from the env.
 *
 * --input is optional. When it is absent, the snapshot is looked for in
 * this order, and the first file that actually exists wins:
 *   1. $MAKEFUN_INPUT_DIR/snapshot.json
 *   2. /input/snapshot.json
 *   3. ./input/snapshot.json (relative to the working directory)
 * Only when none of those exists does the program exit 1, and the error
 * names every path it tried, so the failure is diagnosable.
 */
function parseArgs(argv: string[]): { input: string; output: string } {
  let input = '';
  let output = process.env.MAKEFUN_OUTPUT_DIR || 'out';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && i + 1 < argv.length) input = argv[++i];
    else if (argv[i] === '--output' && i + 1 < argv.length) output = argv[++i];
    else if (argv[i] === '--help' || argv[i] === '-h') {
      console.log('usage: node main.ts [--input <snapshot.json>] [--output <dir>]');
      console.log('  --input is optional; without it, snapshot.json is looked for in');
      console.log('  $MAKEFUN_INPUT_DIR, then /input, then ./input, in that order.');
      console.log('  MAKEFUN_OUTPUT_DIR sets the output directory when --output is absent.');
      process.exit(0);
    }
  }
  if (!input) {
    const tried: string[] = [];
    const inputDir = process.env.MAKEFUN_INPUT_DIR;
    if (inputDir) tried.push(join(inputDir, 'snapshot.json'));
    tried.push('/input/snapshot.json');
    tried.push(join(process.cwd(), 'input', 'snapshot.json'));
    for (const candidate of tried) {
      if (existsSync(candidate)) {
        input = candidate;
        break;
      }
    }
    if (!input) {
      console.error(
        'error: no snapshot found and no --input given; tried: ' + tried.join(', '),
      );
      process.exit(1);
    }
  }
  return { input, output };
}

/** Read and lightly validate the snapshot before the model ever sees it. */
function readSnapshot(path: string): Snapshot {
  const raw = readFileSync(path, 'utf8');
  const snap = JSON.parse(raw) as Snapshot;
  if (!snap || typeof snap !== 'object') throw new Error(`snapshot ${path} is not a JSON object`);
  if (!Array.isArray(snap.protocols) || snap.protocols.length === 0) {
    throw new Error(`snapshot ${path} carries no protocols`);
  }
  if (!Array.isArray(snap.watchlist) || snap.watchlist.length === 0) {
    throw new Error(`snapshot ${path} carries no watchlist`);
  }
  if (typeof snap.floor_usd !== 'number' || snap.floor_usd <= 0) {
    throw new Error(`snapshot ${path} carries no usable floor_usd`);
  }
  return snap;
}

/** Every row must be a real ranking: a positive value and a usable plan. */
function checkBoard(rows: ReturnType<typeof buildBoard>['rows']): void {
  for (const row of rows) {
    if (!Number.isInteger(row.implied_value_usd) || row.implied_value_usd < 1) {
      throw new Error(`row ${row.slug} has no positive implied value`);
    }
    if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3) {
      throw new Error(`row ${row.slug} has no farm plan`);
    }
    for (const step of row.farm_steps) {
      const trimmed = step.trim();
      if (trimmed.length < 20 || trimmed.length > 600) {
        throw new Error(`row ${row.slug} has a farm step outside 20-600 characters`);
      }
    }
  }
  const values = new Set(rows.map((r) => r.implied_value_usd));
  if (values.size < 2) throw new Error('the board ranks nothing: every implied value is the same');
}

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  // The repository root is the directory this file lives in, so the program
  // works from any working directory, not only the repository root.
  const root = dirname(fileURLToPath(import.meta.url));
  const outDir = resolve(output);
  const snap = readSnapshot(resolve(input));
  console.log(
    `Token Radar: snapshot ${snap.as_of}, ${snap.protocols.length} protocols, ` +
      `watchlist ${snap.watchlist.length}, floor $${snap.floor_usd.toLocaleString('en-US')}`,
  );

  const board = buildBoard(snap.protocols, snap.watchlist, snap.as_of, snap.floor_usd);
  checkBoard(board.rows);
  if (board.watchlist_covered !== snap.watchlist.length) {
    throw new Error(
      `watchlist not covered: ${board.watchlist_covered} of ${snap.watchlist.length}`,
    );
  }
  console.log(
    `Board: ${board.rows.length} pre-token rows ` +
      `(${board.watchlist_covered} watchlist + ${board.early_size} early), ` +
      `${board.live.length} live-token protocols set aside`,
  );
  for (const row of board.rows.slice(0, 5)) {
    console.log(
      `  #${row.rank} ${row.name}: implied $${row.implied_value_usd.toLocaleString('en-US')} ` +
        `(TVL $${row.tvl_usd.toLocaleString('en-US')}, 7d ${row.change_7d ?? 'n/a'}%)`,
    );
  }

  // The board file: the rows, the live list, and everything the page needs
  // to print the model's own constants beside them.
  const payload = {
    as_of: snap.as_of,
    source: snap.source,
    floor_usd: snap.floor_usd,
    model: MODEL,
    model_version: MODEL_VERSION,
    board_size: board.rows.length,
    watchlist_size: snap.watchlist.length,
    watchlist_covered: board.watchlist_covered,
    early_size: board.early_size,
    live_size: board.live.length,
    watchlist: snap.watchlist,
    rows: board.rows,
    live: board.live,
  };
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  // The dashboard reads window.RADAR from data.js beside its own page.
  writeFileSync(
    join(outDir, 'data.js'),
    `window.RADAR = ${JSON.stringify(payload)};\n`,
    'utf8',
  );
  console.log(`Wrote ${join(outDir, 'board.json')} and ${join(outDir, 'data.js')}`);

  // The dashboard and its screenshots go into the output unchanged, so the
  // page the judge opens is the page this repository ships.
  const dashSrc = join(root, 'dashboard');
  const shotsSrc = join(root, 'screenshots');
  if (!existsSync(dashSrc)) throw new Error('dashboard/ is missing from the repository');
  if (!existsSync(shotsSrc)) throw new Error('screenshots/ is missing from the repository');
  cpSync(dashSrc, join(outDir, 'dashboard'), { recursive: true });
  cpSync(shotsSrc, join(outDir, 'screenshots'), { recursive: true });
  // data.js stays at the output root: the page loads it as ../data.js.
  console.log(`Copied dashboard/ and screenshots/ into ${outDir}`);

  // The dossier is built from the output directory itself, so it always
  // describes exactly the dashboard and screenshots that were just written.
  const dossier = buildDossier(outDir, { text_max_bytes: 65_536 });
  writeFileSync(join(outDir, 'dossier.json'), Buffer.from(dossier));
  console.log(
    `Wrote ${join(outDir, 'dossier.json')} (${dossier.length} bytes) — done. ` +
      `Serve ${outDir} and open dashboard/index.html to view the board.`,
  );
}

main();
