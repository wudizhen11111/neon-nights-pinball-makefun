// Neon Nights pinball: copy the game and its screenshots into the output
// directory and write the dossier the judge reads.
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
//
// The program runs on Node 22 with the standard library only. It takes no
// network, no clock and no input but the repository, so two runs write
// identical bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
/** A game file the grader reads: letters, digits and . _ -, 1 to 128 characters. */
const GAME_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function fail(message: string): never {
  process.stderr.write(`neon nights: ${message}\n`);
  process.exit(1);
}

const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}
const outDir = arg('output', out);

// The game must play offline: no file it ships may fetch anything.
const EXTERNAL = /(?:src|href)\s*=\s*["']https?:|url\(\s*["']?https?:|from\s+["']https?:|import\(\s*["']https?:/i;
function checkOffline(dir: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (!statSync(path).isFile()) continue;
    if (!/\.(?:html|css|js)$/.test(name)) continue;
    if (EXTERNAL.test(readFileSync(path, 'utf8'))) {
      fail(`game/${name} fetches a network address: the game must play offline`);
    }
  }
}

if (!existsSync(join(here, 'game', 'index.html'))) fail('game/index.html is missing: the game does not open');
checkOffline(join(here, 'game'));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    if (!GAME_NAME.test(name)) fail(`${from}/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
    // Write a fresh file (never a copy of a read-only one) so the grader can read it.
    writeFileSync(join(to, name), readFileSync(path));
    chmodSync(join(to, name), 0o644);
    copied.push(name);
  }
  return copied;
}

mkdirSync(outDir, { recursive: true });
const gameFiles = copyFiles(join(here, 'game'), join(outDir, 'game'));
if (gameFiles.length === 0) fail('game/ holds no files');
const shots = copyFiles(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3 or 4, real renders of the game`);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  }
  const bytes = readFileSync(join(outDir, 'screenshots', name));
  const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!isPng && !isJpeg) fail(`screenshots/${name} is neither a PNG nor a JPEG`);
  if (bytes.length > SCREENSHOT_CAPS.max_bytes) {
    fail(`screenshots/${name} is ${bytes.length} bytes, over the ${SCREENSHOT_CAPS.max_bytes} a screenshot may be`);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, game: { max_files: 400, max_bytes: 4_194_304 } }));
chmodSync(join(outDir, 'dossier.json'), 0o644);

process.stdout.write(
  `neon nights: wrote ${join(outDir, 'game')} (${gameFiles.length} files), ${join(outDir, 'screenshots')} (${shots.length} images) and ${join(outDir, 'dossier.json')}\n`,
);
