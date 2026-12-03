// Builds the XG5 folder the app reads from Homebrew, plus the separate image pack.
//
//   node tools/make-xg5-package.mjs --out ../dist
//
// out/XG5/                games.json, features/config/notices/edits, catalog/part-N.json, catalog/version
// out/XG5-Catalog.zip     the XG5 folder, for Homebrew
// out/XG5-Images.zip      XG5/Images/{covers,heroes,logos}, copied from the repository's art folders
import {cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const value = name => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : null; };
const OUT = value('--out') || join(ROOT, '..', 'dist');

// The image pack is its own download, built from the repository's art folders first.
const imagesStage = join(OUT, 'XG5-images-only');
rmSync(join(OUT, 'XG5-images-only'), {recursive: true, force: true});
rmSync(join(OUT, 'XG5-Images.zip'), {force: true});
mkdirSync(join(imagesStage, 'XG5'), {recursive: true});
let images = false;
for (const folder of ['covers', 'heroes', 'logos']) {
  if (!existsSync(join(ROOT, folder))) continue;
  cpSync(join(ROOT, folder), join(imagesStage, 'XG5', 'Images', folder), {recursive: true});
  images = true;
}
if (images) {
  // JPEG/PNG art does not compress; storing it keeps the pack build quick.
  const zip = spawnSync('zip', ['-q', '-r', '-0', 'XG5-Images.zip', 'XG5'], {cwd: imagesStage, stdio: 'inherit'});
  if (zip.status !== 0) throw new Error('zip failed for the image pack');
  renameSync(join(imagesStage, 'XG5-Images.zip'), join(OUT, 'XG5-Images.zip'));
}
rmSync(imagesStage, {recursive: true, force: true});

const FOLDER = join(OUT, 'XG5');
rmSync(FOLDER, {recursive: true, force: true});
for (const name of ['games.json', 'features.json', 'config.json', 'notices.json', 'edits.json']) {
  if (!existsSync(join(ROOT, name))) continue;
  mkdirSync(FOLDER, {recursive: true});
  cpSync(join(ROOT, name), join(FOLDER, name));
}
mkdirSync(join(FOLDER, 'catalog'), {recursive: true});
let biggest = 0;
for (let number = 0; number < 4; number++) {
  const file = join(ROOT, 'data', 'catalog', `part-${number}.json`);
  if (!existsSync(file)) throw new Error(`missing ${file}; run node tools/build-catalog-parts.mjs first`);
  biggest = Math.max(biggest, statSync(file).size);
  cpSync(file, join(FOLDER, 'catalog', `part-${number}.json`));
}
const version = JSON.parse(readFileSync(join(ROOT, 'data', 'catalog-version.json'), 'utf8')).version;
writeFileSync(join(FOLDER, 'catalog', 'version'), version);
if (biggest > 4 * 1024 * 1024) throw new Error(`a catalogue part is ${(biggest / 2 ** 20).toFixed(1)} MiB; the console accepts 4 MiB`);

rmSync(join(OUT, 'XG5-Catalog.zip'), {force: true});
const zip = spawnSync('zip', ['-q', '-r', '-9', 'XG5-Catalog.zip', 'XG5'], {cwd: OUT, stdio: 'inherit'});
if (zip.status !== 0) throw new Error('zip failed for the catalogue folder');
console.log(`XG5 folder ${FOLDER} (version ${version}, largest part ${(biggest / 2 ** 20).toFixed(2)} MiB)`);
console.log(`packages in ${OUT}: XG5-Catalog.zip${images ? ', XG5-Images.zip' : ''}`);
