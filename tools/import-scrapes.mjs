// Rebuilds data/releases/*.json from the four site scrapes (Top2, P30Day, P30-Telegram, Downloadha).
// Run from the catalog folder:
//   node tools/import-scrapes.mjs --dry   # parse only, print counts and samples
//   node tools/import-scrapes.mjs         # write releases, add new games, update providers
// Roots can be overridden with TOP2_ROOT / P30DAY_ROOT / TELEGRAM_ROOT / DOWNLOADHA_ROOT.
import {existsSync, readFileSync, readdirSync, writeFileSync} from 'node:fs';

// Each source may span several folders: the first scrape plus any later targeted one. EXTRA_ROOTS
// is JSON, e.g. {"P30Day":["/abs/path/links"],"Top2":["/abs/path/links"]}.
const EXTRA_ROOTS = JSON.parse(process.env.EXTRA_ROOTS || '{}');
const ROOTS = {
  Top2: [process.env.TOP2_ROOT || '/home/ravix/Downloads/TSC/dl_data/top2/links', ...(EXTRA_ROOTS.Top2 || [])],
  P30Day: [process.env.P30DAY_ROOT || '/home/ravix/Downloads/n/dl_data/p30day/links', ...(EXTRA_ROOTS.P30Day || [])],
  'P30-Telegram': [process.env.TELEGRAM_ROOT || '/home/ravix/Downloads/TSC/dl_data/telegram/links',
    ...(EXTRA_ROOTS['P30-Telegram'] || [])],
  Downloadha: [process.env.DOWNLOADHA_ROOT || '/home/ravix/Downloads/n/dl_data/downloadha/links',
    ...(EXTRA_ROOTS.Downloadha || [])],
};
const PREFIX = {Top2: 'top2', P30Day: 'p30', 'P30-Telegram': 'tg', Downloadha: 'dlha'};
const DRY = process.argv.includes('--dry');

const ID_RE = /\b(?:PPSA|PPSX|CUSA|PCAS|UCES|ULES|BLES|BCUS)\d{5}\b/g;
const SITE = /(?:^|\.)(?:p30day\.ir|downloadha\.com|top2download\.biz|t\.me)$/i;
const NONFILE = /(?:payload|itemzflow|traffic|PSX-Helper|\/(?:Software|Apps?|Themes?)\/|\/download\/[^/]*$|\.(?:html?|jpe?g|png|gif|mp4|elf|index|txt)$)/i;
const ARCHIVE = /\.(?:rar|zip|7z|pkg|fpkg|ffpkg|ffpfs|ffpfsc|exfat|\d{3})(?:[?#]|$)/i;
const PERSIAN = /[۰-۹٠-٩]/g;
const digits = text => String(text).replace(PERSIAN, d => String('۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩'.indexOf(d) % 10));

const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
const basename = url => { try { return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) || ''); } catch { return ''; } };
const idOfPlatform = id => (/^PPS/.test(id) ? 'ps5' : 'ps4');

// One number out of the many formats a site prints: "50GB", "89,78 گیگابایت", "32.8GB".
function sizeGb(text) {
  // "حجم بعد از اکسترکت" is the unpacked size, not what the download needs.
  const clean = digits(String(text).replace(/حجم بعد از اکسترکت[^|]*/g, '')).replace(/[ ‎‏⁦-⁩]/g, '');
  const match = /حجم:([\d.,]+)(GB|گیگابایت|GiB)|([\d.,]+)(?:گیگابایت|GiB|\sGB\b)/i.exec(clean)
    || /([\d.,]+)(?:گیگابایت|GiB|\sGB\b)/i.exec(clean);
  const value = Number(String(match?.[1] ?? match?.[3] ?? match?.[4] ?? '').replace(',', '.'));
  return Number.isFinite(value) && value > 0 ? value : null;
}
const setBytesOf = gb => (gb ? Math.round(gb * 2 ** 30) : null);

function versionOf(text) {
  const match = /\bv(\d+(?:\.\d+){1,3})\b/i.exec(text);
  return match ? match[1] : null;
}
function firmwareOf(text) {
  const match = /\b(?:FW|firmware)[^\d]{0,20}([\d]+)\.[xX]{2}/i.exec(text);
  return match ? `${match[1]}.xx` : null;
}

function groupOf(text) {
  // "… PS5- Pippo": the release group sits in the upload's own title, never in a file name.
  const match = /(?:PS4|PS5)\s*[-–]\s*([A-Za-z][\w ]{1,18})/i.exec(text);
  const name = match?.[1]?.trim().replace(/\s.*$/, '');
  return name && !/^(?:با|لینک|www|com|net|ir|hacked|psn|base|update|dlc|backport|pkg|exfat|dump|repack|download|part\d*)$/i.test(name) ? name : null;
}

// Telegram posts link whole folders, not files: name the folder instead of stacking its kinds.
function folderName(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean)
      .map(part => { try { return decodeURIComponent(part); } catch { return part; } });
    let name = parts.at(-1) || '';
    if (/^v?\d+(?:\.\d+)+$/i.test(name)) name = parts.at(-2) || name;
    return name.replace(/[-_]+/g, ' ').trim();
  } catch { return ''; }
}

function kindsOf(text) {
  const kinds = [];
  if (/back\s?port|بک\s?پورت/i.test(text)) kinds.push('Backport');
  if (/unlocker/i.test(text)) kinds.push('Unlocker');
  if (/\bDLC\b|\bDlC\b/i.test(text)) kinds.push('DLC');
  if (/\bupdate\b|آپدیت/i.test(text)) kinds.push('Update');
  if (/\bPSN\b|اورجینال/i.test(text)) kinds.push('PSN');
  return [...new Set(kinds)];
}

function formatOf(text, links) {
  if (/fpkg/i.test(text)) return 'fpkg';
  if (/exfat/i.test(text)) return 'exfat';
  if (/\bpfs\b/i.test(text)) return 'pfs';
  if (/\bAPR\b/.test(text)) return 'apr';
  if (/\bdump\b/i.test(text)) return 'dump';
  if (/\bpkg\b/i.test(text) || links.some(link => /\.pkg(?:[?#]|$)/i.test(link.filename || link.url))) return 'pkg';
  return 'binary';
}

function titleFrom(heading, slug) {
  let text = String(heading).replace(/[‎‏]/g, '').replace(/^#+\s*/, '').trim();
  text = text.replace(/^Variant\s*\d+\s*:\s*/i, '');
  const after = /بازی\s+(.+)$/.exec(text);
  if (after) text = after[1];
  // The sites lead with their own wording ("دانلود نسخه هک شده exFAT …"); none of it is the game's name.
  text = text.replace(/^(?:(?:دانلود|نسخه|هک[\s‌]*شده|هک|شده|بازی|exFAT|FPKG|PKG|DUMP|Backport|آپدیت|Update|DLC|PSN|Unlocker|اورجینال|ورژن)\s*[:–-]?\s*)+/i, '');
  text = text.split(/\s+(?:for\s+)?(?:PS4|PS5)\b|[|+]|برای\s+(?:PS4|PS5)|(?:PS4|PS5)\s*-/i)[0];
  text = text.replace(/\s*[–-]\s*(?:PPSA|PPSX|CUSA|PCAS|UCES|ULES|BLES|BCUS)\d{5}.*$/i, '');
  text = text.replace(/\s+(?:v\d+(?:\.\d+)*\s+)?(?:PPSA|PPSX|CUSA|PCAS|UCES|ULES|BLES|BCUS)\d{5}\s*$/i, '');
  text = text.replace(/\s+[vV]?\d+\.\d[\d.]*\s*$/g, '').replace(/[-–:]\s*$/, '').trim();
  // Persian-localised posts mix a Persian phrase into the name ("فیفا EA Sports FC 24"); keep the Latin.
  if (/[؀-ۿ]/.test(text)) {
    const latin = (text.match(/[A-Za-z0-9][A-Za-z0-9 .:'’\-&,!?+]*/g) ?? [])
      .map(part => part.trim()).filter(part => part.length > 1 && !/^v?\d+(?:\.\d+)+$/.test(part));
    const joined = latin.join(' ').replace(/\s+/g, ' ').trim();
    if (joined.length >= 3) text = joined;
  }
  text = text.replace(/\s*\(v\d+(?:\.\d+)+\)/gi, '')
    .replace(/\s+v\d+(?:\.\d+)+\b/gi, '').replace(/\s+FW\d+\.\w{2}\b/gi, '')
    .replace(/\s+(?:PPSA|PPSX|CUSA|PCAS|UCES|ULES|BLES|BCUS)\d{5}\b/gi, '')
    .replace(/\s{2,}/g, ' ').replace(/[-–:]\s*$/, '').trim();
  if (text.length >= 2) return text;
  const words = String(slug || '')
    .replace(/^(?:game|dl|post)[-_]/i, '')
    .replace(/[-_]ps[45](?:[-_].*)?$/i, '')
    .replace(/[-_]\d+$/,'').replace(/\.html?$/i, '')
    .replace(/[-_]+/g, ' ').trim();
  return words.replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

// Every "## heading" section with its links: one upload per section on these sites.
function sectionsOf(text) {
  const chunks = text.split(/\n(?=## )/).slice(1);
  return chunks.filter(chunk => !/لینک‌?های دیگر/i.test(chunk.split('\n')[0])).map(chunk => {
    const newline = chunk.indexOf('\n');
    const heading = chunk.slice(3, newline < 0 ? undefined : newline).trim();
    const body = newline < 0 ? '' : chunk.slice(newline + 1);
    return {heading, body, text: `${heading}\n${body}`};
  });
}

function linksOf(body) {
  const links = [];
  // A Telegram post repeats its link under "Links"; one URL is one file.
  const seen = new Set();
  for (const line of body.split('\n')) {
    const match = /\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/.exec(line);
    if (!match) continue;
    const url = match[2].replace(/&amp;/g, '&');
    if (seen.has(url) || SITE.test(hostOf(url)) || NONFILE.test(url)) continue;
    seen.add(url);
    const filename = /`([^`]+)`/.exec(line)?.[1]?.trim() || basename(url) || url;
    const labelNumber = /^\s*(\d+)\b/.exec(match[1].replace(/[‎‏]/g, ''))?.[1];
    const parsed = /\.part[\s._-]?0*(\d+)\.(?:rar|zip|7z)/i.exec(filename)?.[1]
      ?? /\.part[\s._-]?0*(\d+)\.(?:rar|zip|7z)/i.exec(url)?.[1]
      ?? /_(\d+)\.pkg(?:[?#]|$)/i.exec(filename)?.[1]
      ?? labelNumber ?? null;
    // A folder link (Telegram's) is one page, never a volume: its "1", "2" are the post's bullets.
    let path = '';
    try { path = new URL(url).pathname; } catch { /* keep '' */ }
    const folder = path.endsWith('/');
    const archived = !folder && (ARCHIVE.test(url) || /\.\d{3}(?:[?#]|$)/.test(basename(url)));
    links.push({url, filename, archived, part: archived && parsed != null ? Number(parsed) : null});
  }
  return links;
}

// A run of numbered parts: a restart at or below the previous number is another archive, and an
// unnumbered file after a run is a different upload the section lists (an update, a helper tool).
function runsOf(links) {
  const runs = [];
  let run = [];
  let last = null;
  for (const link of links) {
    // Split before an unnumbered file, or before a numbered one when the run is a lone file or the
    // numbering restarts: two archives in one section, not one set with a stray part.
    if (run.length && (link.part == null || last == null || link.part <= last)) { runs.push(run); run = []; last = null; }
    run.push(link);
    if (link.part != null) last = link.part;
  }
  if (run.length) runs.push(run);
  return runs;
}

function idOfSection(section, fileIds) {
  const ids = [...new Set(digits(section.text).match(ID_RE) ?? [])];
  if (ids.length === 1) return ids[0];
  if (ids.length > 1) {
    const firstLink = linksOf(section.body)[0];
    const fromLink = firstLink && [...new Set(`${firstLink.filename} ${firstLink.url}`.match(ID_RE) ?? [])];
    if (fromLink?.length === 1) return fromLink[0];
    return ids[0];
  }
  return fileIds.size === 1 ? [...fileIds][0] : null;
}

function releaseRecordsFor(section, fileIds, provider, counter) {
  const id = idOfSection(section, fileIds);
  if (!id) return {id: null, records: []};
  const links = linksOf(section.body);
  if (!links.length) return {id, records: []};
  const text = section.text;
  // Format words live in the heading, the details line or the Top2 table. A Telegram post states its
  // own facts ("FPKG (ZIP): 217GB", "BASE FW (FPKG): +4.xx"), so its text is the source there.
  const hint = section.body.split('\n').filter(line => /جزئیات|details\s*:|file_type/i.test(line)).join(' ');
  const format = formatOf(provider === 'P30-Telegram' ? section.text : `${section.heading} ${hint}`, links);
  // The kind comes from the section's own title. "BP"/"Backport" inside the details or a file name
  // means the game ships backport-ready, not that the entry is a backport release.
  const kinds = kindsOf(section.heading);
  const names = links.map(link => `${link.filename} ${link.url}`).join(' ');
  if (/\bDLC\b/i.test(names) && !kinds.some(kind => /dlc/i.test(kind))) kinds.push('DLC');
  if (/\bupdate\b/i.test(names) && !kinds.some(kind => /update/i.test(kind))) kinds.push('Update');
  const group = groupOf(section.heading);
  const version = versionOf(text) || versionOf(links.map(link => link.filename).join(' '));
  const firmware = firmwareOf(text) || firmwareOf(links.map(link => link.filename).join(' '));
  const gb = sizeGb(section.heading) ?? sizeGb(text);
  const setBytes = setBytesOf(gb);
  const platform = idOfPlatform(id);
  const records = [];
  const runs = runsOf(links);
  runs.forEach((run, runIndex) => {
    // A Telegram run of folder links is one host page, not Base/Update/Backport at once.
    const folders = provider === 'P30-Telegram' && run.every(link => !link.archived);
    const bits = [format === 'binary' ? null : format,
      ...(folders ? ['Hacked'] : kinds),
      folders ? folderName(run[0].url) : group,
      folders ? null : firmware && `FW ${firmware}`,
      version && `v${version}`].filter(Boolean);
    const label = bits.join(' · ');
    const record = `${PREFIX[provider]}${counter}-${runIndex}`;
    run.forEach((link, index) => {
      const numbered = run.length > 1;
      const volume = numbered ? `part ${index + 1}` : null;
      // Old catalogs spell it "… part 1"; release-sets strips that tail and the label must stay clean.
      // Only what the app reads and cannot default: the shards must stay under the console's 4 MiB cap.
      // A set part's name comes from its URL at download time, so only a lone file carries one.
      const entry = {
        id: `${record}_${index + 1}`.toLowerCase(), format, url: link.url,
        provider, label: volume ? `${label} ${volume}` : label, record,
      };
      if (!numbered) entry.filename = link.filename;
      if (setBytes != null) entry.setBytes = setBytes;
      if (version) entry.version = version;
      if (!ARCHIVE.test(link.url) && !/\d{3}(?:[?#]|$)/.test(basename(link.url))) entry.requiresBrowser = true;
      records.push(entry);
    });
  });
  return {id, records};
}

function parseFolder(provider) {
  const roots = ROOTS[provider];
  for (const root of roots) if (!existsSync(root)) throw new Error(`missing scrape folder: ${root}`);
  const byGame = new Map();
  const titles = new Map();
  const skipped = [];
  // One counter for the whole source: two pages of the same game must never share a record id.
  let counter = 0;
  for (const root of roots) for (const name of readdirSync(root).filter(file => file.endsWith('.md'))) {
    const text = readFileSync(`${root}/${name}`, 'utf8');
    // The sites also list tools and console apps; one of those pages mentions a game's ID and would
    // otherwise land as that game's release (Media Player, Netflix, themes).
    if (/نرم\s*افزار|اپلیکیشن|برنامه\s*های|\bsoftware\b/i.test(text.split('\n')[0])) { skipped.push(`${name}: software page`); continue; }
    const fileIds = new Set(digits(text).match(ID_RE) ?? []);
    const sections = provider === 'P30-Telegram'
      ? [{heading: text.split('\n')[0], body: text, text}]
      : sectionsOf(text);
    const fileTitle = titleFrom(text.split('\n')[0], name);
    for (const section of sections) {
      const {id: key, records} = releaseRecordsFor(section, fileIds, provider, counter);
      if (!records.length) { skipped.push(`${name}: no title id`); continue; }
      counter += 1;
      // Top2 headings are all "لینک های دانلود"; the game's name is the file's own title line. A
      // section that names no game ("… پارت های 2گیگابایتی", "… BACKPORT v1.01") takes the file's.
      let title = /^[\s‎‏]*لینک/i.test(section.heading) ? fileTitle : titleFrom(section.heading, name);
      if (!/[A-Za-z]{3}/.test(title) || /^(?:backport|update|dlc|psn|base|unlocker|hacked)\b/i.test(title)) title = fileTitle;
      if (!titles.has(key) || title.length > titles.get(key).length) titles.set(key, title);
      if (!byGame.has(key)) byGame.set(key, []);
      byGame.get(key).push(...records);
    }
  }
  return {byGame, titles, skipped};
}

const providerData = {};
for (const provider of Object.keys(ROOTS)) {
  providerData[provider] = parseFolder(provider);
  const {byGame, skipped} = providerData[provider];
  const releases = [...byGame.values()].reduce((sum, list) => sum + list.length, 0);
  console.log(`${provider}: ${byGame.size} games, ${releases} releases, ${skipped.length} sections skipped`);
}

// Merge providers per game, dropping a repeated link (the same file listed by two sections).
const merged = new Map();
for (const provider of Object.keys(ROOTS)) {
  for (const [id, records] of providerData[provider].byGame) {
    if (!merged.has(id)) merged.set(id, []);
    const seen = new Set(merged.get(id).map(record => record.url));
    for (const record of records) if (!seen.has(record.url)) { seen.add(record.url); merged.get(id).push(record); }
  }
}

// Links a scrape no longer lists but the catalogue must keep (data/legacy/releases.json, id → records).
// They come first, so their labels and the app's preferred pick survive a re-import.
try {
  const legacy = JSON.parse(readFileSync('data/legacy/releases.json', 'utf8'));
  for (const [id, records] of Object.entries(legacy)) {
    if (!Array.isArray(records) || !records.length) continue;
    const current = merged.get(id) ?? [];
    const inherited = new Set(records.map(record => record.url));
    merged.set(id, [...records, ...current.filter(record => !inherited.has(record.url))]);
  }
} catch { /* no legacy overlay */ }

// The download box names the release kind only: Base/Hacked read as Game, firmware and format
// words leave the label (the row states PKG/exFAT, parts and size itself).
const ALLOWED_KIND = /^(game|backport|dlc|update)$/i;
const KIND_ALIAS = {base: 'Game', hacked: 'Game', psn: 'Game', unlocker: 'DLC'};
function polishLabel(label) {
  // "Label - exFat (FW 3.xx)" and "pkg · Base · FW 4.xx" both become plain words.
  const source = String(label || '')
    .replace(/one\s+pkg\s+file/gi, ' ')
    .replace(/\(?\s*fw\s*[\d.xX+–-]+\s*\)?/gi, ' ')
    .replace(/\b(?:exfat|fpkg|pkg|pfs|apr|dump|binary|archive|file)\b/gi, ' ')
    .replace(/\s+[-–]\s+/g, ' · ');
  const kept = [];
  let partSuffix = '';
  for (const raw of source.split(/\s*·\s*/)) {
    let token = raw.replace(/\s{2,}/g, ' ').trim();
    if (!token) continue;
    const part = /\bpart\s*(\d+)\s*$/i.exec(token);
    if (part) { partSuffix = `part ${part[1]}`; token = token.slice(0, part.index).trim(); }
    token = token.replace(/^v\d+(?:\.\d+)*\b\s*/i, '').trim();
    if (!token) continue;
    kept.push(KIND_ALIAS[token.toLowerCase()] ?? token);
  }
  const unique = [];
  for (const token of kept) if (!unique.some(value => value.toLowerCase() === token.toLowerCase())) unique.push(token);
  const hasKind = unique.some(token => ALLOWED_KIND.test(token));
  const words = hasKind ? unique : ['Game', ...unique];
  const joined = words.join(' · ') || 'Game';
  // The app strips "part N" from the label when it groups a set; a space keeps its tail clean.
  return partSuffix ? `${joined} ${partSuffix}` : joined;
}
// Release groups ("Pippo", "DUPLEX", "DLHA"…) named by the file or its path join the label.
const RELEASERS = {pippo: 'Pippo', dlha: 'DLHA', duplex: 'DUPLEX', trifecta: 'TRIFECTA', cyb1k: 'CyB1K',
  opoisso893: 'OPOISSO893', fugazi: 'Fugazi', tsuramatsu: 'Tsuramatsu', tkj13: 'TKJ13',
  amiibohound: 'Amiibohound', playable: 'Playable', s703t: 's703t', highspeed33: 'Highspeed33', p2p: 'P2P'};
const RELEASER_RE = new RegExp(`(?:^|[^a-z0-9])(${Object.keys(RELEASERS).join('|')})(?=[^a-z0-9]|$)`, 'i');
const GENERIC_GROUP = /^(?:hacked|psn|base|update|dlc|backport|exfat|pkg|fpkg|dump|repack|download|www|com|net|ir)$/i;
function releaserOf(record) {
  const hay = `${record.url || ''} ${record.filename || ''}`;
  const known = RELEASER_RE.exec(hay);
  if (known) return RELEASERS[known[1].toLowerCase()] || known[1];
  const tagged = /(?:PS4|PS5)[-_]([A-Za-z][A-Za-z0-9]{2,24})(?=[_.\-/]|$)/.exec(hay);
  if (tagged && !GENERIC_GROUP.test(tagged[1])) return tagged[1];
  return null;
}
// A feed that did not name the format still names it in the file: "_exFAT_", "-FPKG", "/DUMP/".
function inferFormat(record) {
  const current = String(record.format || '').toLowerCase();
  if (current && current !== 'binary') return current;
  const hay = `${record.filename || ''} ${record.url || ''}`;
  if (/exfat/i.test(hay)) return 'exfat';
  if (/fpkg/i.test(hay)) return 'fpkg';
  if (/\bpfs\b/i.test(hay)) return 'pfs';
  if (/\bAPR\b/.test(hay)) return 'apr';
  if (/\bpkg\b/i.test(hay)) return 'pkg';
  if (/dump/i.test(hay)) return 'dump';
  // Nothing in the file says it: scene PKG groups are packages, everything else is a folder dump.
  const group = releaserOf(record);
  if (group && /^(duplex|trifecta)$/i.test(group)) return 'pkg';
  return 'dump';
}
function polishRecord(record, ps5) {
  record.format = inferFormat(record);
  let label = polishLabel(record.label);
  const releaser = releaserOf(record);
  const named = releaser && label.split(/\s*·\s*/)
    .some(token => new RegExp(`(?:^|[^a-z0-9])${releaser}(?:[^a-z0-9]|$)`, 'i').test(token));
  if (releaser && !named) label = `${label} · ${releaser}`;
  record.label = label;
  if (ps5 && record.format === 'fpkg') record.format = 'pkg';
  return record;
}
for (const [id, records] of merged) {
  const ps5 = idOfPlatform(id) === 'ps5';
  for (const record of records) polishRecord(record, ps5);
}

const games = JSON.parse(readFileSync('games.json', 'utf8'));
const existing = new Map(games.map(game => [game.id, game]));
const normalize = title => String(title).toLowerCase().replace(/[™®©]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

let writeCount = 0, gameCount = 0;
const newGames = [];
const untouched = [];
const maxWork = Math.max(...games.map(game => game.work ?? 0));
let nextWork = maxWork + 1;

for (const [id, records] of merged) {
  if (!records.length) continue;
  const providers = [...new Set(records.map(record => record.provider))];
  const game = existing.get(id);
  if (!game) {
    // Scrape titles are often more complete than the slug: keep the longest seen for one id.
    const titles = Object.keys(ROOTS).map(name => providerData[name].titles.get(id)).filter(Boolean);
    const title = titles.sort((a, b) => b.length - a.length)[0] || id;
    const gb = Math.max(...records.map(record => record.setBytes ?? 0)) / 2 ** 30;
    newGames.push({id, title, platform: idOfPlatform(id), work: null, providers, direct: true,
      genres: [], releaseDate: '', recommendations: 0, metacritic: null,
      sizeGb: gb > 0 ? Math.round(gb * 10) / 10 : null, art: {}, warning: null});
  } else {
    game.providers = providers;
    gameCount += 1;
  }
  writeCount += 1;
}

// An id the scrapes no longer list keeps its catalogued links; report it so the owner can check.
for (const game of games) if (!merged.has(game.id)) untouched.push(game);

// Pair a new PS4 entry with the same game's PS5 entry, and link it to the catalogued card of the same name.
const byTitle = new Map();
for (const game of [...newGames, ...games.filter(game => game.work != null)]) {
  const key = normalize(game.title);
  if (!key) continue;
  byTitle.set(key, [...(byTitle.get(key) ?? []), game]);
}
for (const group of byTitle.values()) {
  const existingWork = group.find(game => !newGames.includes(game) && game.work != null)?.work;
  if (existingWork != null) { for (const game of newGames.filter(item => group.includes(item))) game.work = existingWork; }
  else if (group.filter(game => newGames.includes(game)).length > 1) {
    const work = nextWork++;
    for (const game of group.filter(item => newGames.includes(item))) game.work = work;
  }
}

if (DRY) {
  console.log(`\nwould write ${writeCount} release files (${gameCount} existing games, ${newGames.length} new games)`);
  console.log(`untouched (no scrape): ${untouched.length}`);
  console.log(`total releases: ${[...merged.values()].reduce((sum, list) => sum + list.length, 0)}`);
  const all = [...merged.entries()].flatMap(([id, list]) => list.map(record => ({game: id, ...record})));
  const count = values => [...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map())]
    .sort((a, b) => b[1] - a[1]);
  console.log('formats:', JSON.stringify(count(all.map(record => record.format))));
  console.log('providers:', JSON.stringify(count(all.map(record => record.provider))));
  console.log('empty labels:', all.filter(record => !record.label).length);
  console.log('odd labels:', JSON.stringify(count(all.filter(record => /part/i.test(record.label.replace(/\s*part \d+$/i, ''))).map(record => record.label))).slice(0, 400));
  console.log('max releases for one game:', JSON.stringify(count([...merged.entries()].map(([id, list]) => `${id}:${list.length}`)).slice(0, 6)));
  console.log('records without set size:', all.filter(record => !record.setBytes).length);
  console.log('browser-only records:', all.filter(record => record.requiresBrowser).length);
  console.log('duplicate record ids:', all.length - new Set(all.map(record => record.record)).size);
  const wanted = process.env.SAMPLE_ID;
  if (wanted) {
    const list = merged.get(wanted) ?? [];
    const sets = new Map();
    for (const record of list) sets.set(record.record, [...(sets.get(record.record) ?? []), record]);
    for (const [record, parts] of sets) console.log(`${record} — ${parts.length} part(s): ${parts[0].label.replace(/ · part \d+$/, '')} | ${parts[0].version ?? ''} | ${parts[0].setBytes ?? '?'}`);
  }
  const sample = ['PPSA38500', 'PPSA23012', 'PPSA11386', 'CUSA00031', 'CUSA13903'];
  for (const id of sample) {
    const list = merged.get(id);
    console.log(`\n--- ${id} ${existing.get(id)?.title ?? '(new)'} — ${list?.length ?? 0} releases`);
    for (const record of (list ?? []).slice(0, 6)) console.log(` ${record.provider} | ${record.format} | ${record.label} | ${record.version ?? ''} | ${record.url.slice(0, 100)}`);
  }
  console.log('\nnew game samples:');
  for (const game of newGames.slice(0, 15)) console.log(` ${game.id} | ${game.platform} | ${game.title} | ${game.sizeGb ?? '?'} GB | ${game.providers.join(',')}`);
} else {
  for (const [id, records] of merged) {
    if (!records.length) continue;
    writeFileSync(`data/releases/${encodeURIComponent(id)}.json`, JSON.stringify(records));
  }
  for (const game of newGames) {
    writeFileSync(`data/pages/${encodeURIComponent(game.id)}.json`, JSON.stringify({about: [], shots: [], summary: ''}));
  }
  const renamed = new Map([['TOP2D', 'Top2'], ['Pippo', 'Top2']]);
  for (const game of games) {
    if (merged.has(game.id)) continue;
    // A game the scrape dropped keeps its links, under the same source names the rest now use.
    const path = `data/releases/${encodeURIComponent(game.id)}.json`;
    const old = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify(old.map(record => polishRecord({
      ...record,
      provider: renamed.get(record.provider) ?? record.provider,
      ...(record.source && {source: renamed.get(record.source) ?? record.source}),
    }, game.platform === 'ps5'))));
    game.providers = [...new Set((game.providers ?? []).map(name => renamed.get(name) ?? name))];
  }
  writeFileSync('games.json', `${JSON.stringify([...games, ...newGames], null, 2)}\n`);
  console.log(`wrote ${writeCount} release files; ${newGames.length} games added; ${untouched.length} untouched`);
}

// The owner checks these by hand: the scrape no longer lists them, so their old links stay.
const siblingsBy = new Map();
for (const game of [...games, ...newGames]) {
  const key = normalize(game.title);
  if (key) siblingsBy.set(key, [...(siblingsBy.get(key) ?? []), game.id]);
}
writeFileSync('../catalog-untouched.md', [
  `# Catalogue games absent from the four new scrapes (${untouched.length})`,
  '',
  'These keep their previously catalogued links. `same game` lists other title IDs of the same name',
  '(the version sheet groups them when they share a work).',
  '',
  '| id | title | platform | providers | links | same game |',
  '|---|---|---|---|---|---|',
  ...untouched.map(game => {
    const releases = JSON.parse(readFileSync(`data/releases/${encodeURIComponent(game.id)}.json`, 'utf8'));
    const same = (siblingsBy.get(normalize(game.title)) ?? []).filter(id => id !== game.id);
    return `| ${game.id} | ${String(game.title).replace(/\|/g, '/')} | ${game.platform} | ${(game.providers ?? []).join(', ')} | ${releases.length} | ${same.join(', ') || '—'} |`;
  }),
].join('\n'));
console.log(`untouched list: ../catalog-untouched.md (${untouched.length})`);
