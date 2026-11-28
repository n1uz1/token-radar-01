import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard } from './lib/launchValueModel.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const project = fileURLToPath(new URL('.', import.meta.url));
function locateSnapshot(args: string[]) {
  if (args.length) {
    if (args.length !== 2 || args[0] !== '--input') throw Error('Usage: node main.ts [--input snapshot.json]');
    const path = resolve(args[1]);
    return statSync(path).isDirectory() ? join(path, 'snapshot.json') : path;
  }
  for (const dir of [process.env.MAKEFUN_INPUT_DIR, '/input', './input']) {
    if (dir && existsSync(join(dir, 'snapshot.json'))) return join(dir, 'snapshot.json');
  }
  throw Error('Cannot locate snapshot.json. Set MAKEFUN_INPUT_DIR or pass --input.');
}

const snapshot = JSON.parse(readFileSync(locateSnapshot(process.argv.slice(2)), 'utf8'));
const board = buildBoard(snapshot);
const output = resolve(process.env.MAKEFUN_OUTPUT_DIR || '/output');
mkdirSync(output, { recursive: true });
cpSync(join(project, 'dashboard'), join(output, 'dashboard'), { recursive: true });
writeFileSync(join(output, 'board.json'), JSON.stringify(board) + '\n');
writeFileSync(join(output, 'data.js'), 'window.RADAR = ' + JSON.stringify(board) + ';\n');
cpSync(join(project, 'screenshots'), join(output, 'screenshots'), { recursive: true });
writeFileSync(join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65536 }));
