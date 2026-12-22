// Production dependency audit for CI: fails on any high or critical advisory, except the ones
// listed below. Each exception names one advisory, says why it cannot be fixed here and when to
// remove it; every other advisory, including new ones in the same packages, still fails the build.
import { execFileSync } from 'node:child_process';

const EXCEPTIONS = new Map([
  [
    // parse5 < 8.1.1 (denial of service through incorrect low-surrogate pairing). It reaches the
    // app only through @forge/bridge -> @forge/manifest -> cheerio, which pins parse5 ^7, so no
    // version within the allowed ranges fixes it. Remove this entry once a Forge release ships
    // a fixed parse5; `npm audit` then shows the advisory as fixable.
    'GHSA-wp8c-jm64-5g84',
    'parse5 via @forge/bridge, no fixed version within Forge ranges (22 Dec 2026)',
  ],
]);

const BLOCKING = new Set(['high', 'critical']);

let raw;
try {
  raw = execFileSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8' });
} catch (error) {
  // npm audit exits non-zero when it finds advisories; its JSON report is still on stdout.
  raw = error.stdout;
  if (!raw) throw error;
}

const report = JSON.parse(raw);
const advisories = new Map();
for (const vulnerability of Object.values(report.vulnerabilities ?? {})) {
  for (const via of vulnerability.via) {
    if (typeof via !== 'object' || !BLOCKING.has(via.severity)) continue;
    const id = String(via.url ?? via.source)
      .split('/')
      .pop();
    advisories.set(id, `${via.name}: ${via.title} (${via.severity}) ${via.url ?? ''}`);
  }
}

const blocking = [...advisories].filter(([id]) => !EXCEPTIONS.has(id));
for (const [id, text] of advisories) {
  if (EXCEPTIONS.has(id)) console.log(`Allowed by exception ${id}: ${text}`);
}
for (const id of EXCEPTIONS.keys()) {
  if (!advisories.has(id)) console.log(`Exception ${id} no longer matches any advisory: remove it.`);
}
if (blocking.length > 0) {
  for (const [id, text] of blocking) console.error(`Blocking advisory ${id}: ${text}`);
  process.exit(1);
}
console.log('No blocking production advisories.');
