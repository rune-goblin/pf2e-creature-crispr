import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';
import {
  parseAbilityDescription,
  parseAbilityDescriptionWithReport,
  renderAbilityDescription,
  renderAbilityDescriptionHtml
} from '@/creature-builder/logic/abilityScaling';

// Golden diff guarding abilityScaling refactors: parser and renderer output over the local PF2e
// bestiary, compared with a gitignored recording. Record only from a known-good tree
// (`npm run test:golden:record`). A plain `npx vitest run` runs the check whenever both the corpus
// and the recording exist, so a stale recording turns it red after an intentional change; without
// either it skips, so fresh clones and CI stay green. `npm run test:golden` fails on anything
// missing and on any corpus drift.

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CORPUS_ROOT = join(REPO, '_pf2e-source/packs');
const RECORDING = join(REPO, 'test/golden/ability-scaling.json');
const MODE = process.env.GOLDEN_MODE;
const LEVELS = [-1, 1, 10, 24];
const FORMAT_VERSION = 2;
const RECORD_HINT = 'Re-record from a known-good tree with `npm run test:golden:record`.';

interface CorpusAbility { description: string; source: string }
interface Field { label: string; value: string; base?: number }
/** A literal, the index of an earlier identical field (-1 for the description), or field `base` with
 * its placeholders filled. */
type Encoded = string | number | { base: number; fills: string[] };
interface Format { version: number; commit: string | null; logicDirty: boolean | null; fields: string[] }
interface Recording {
  format: Format;
  abilities: Record<string, { source: string; values: Encoded[] }>;
}

function isCorpusJson(rel: string): boolean {
  return rel.endsWith('.json') && !rel.split(/[\\/]/).includes('sf2e');
}

function readJson(rel: string): any {
  try { return JSON.parse(readFileSync(join(CORPUS_ROOT, rel), 'utf8')); } catch { return undefined; }
}

function documentItems(doc: any): any[] {
  if (doc?.type === 'npc' || doc?.type === 'character') return doc.items ?? [];
  return doc?.system?.description?.value ? [doc] : [];
}

function isAbility(item: any): boolean {
  return item.type === 'action' || (item.type === 'feat' && item.system?.category === 'creature');
}

function collectAbilities(): CorpusAbility[] {
  const firstSource = new Map<string, string>();
  const files = (readdirSync(CORPUS_ROOT, { recursive: true }) as string[]).filter(isCorpusJson).sort();
  for (const rel of files) {
    for (const it of documentItems(readJson(rel)).filter(isAbility)) {
      const desc: string | undefined = it.system?.description?.value;
      if (desc && !firstSource.has(desc)) firstSource.set(desc, `${rel} (${it.name})`);
    }
  }
  return [...firstSource].map(([description, source]) => ({ description, source }));
}

// Plain JSON.stringify drops undefined properties and writes NaN, ±Infinity and -0 as null or 0;
// these sentinels keep such changes visible. Key order stays as built: scalable values persist
// into flags and exported actor JSON, where it shows.
function strictJson(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v === undefined) return '\u0000undefined';
    if (Object.is(v, -0)) return '\u0000-0';
    if (typeof v === 'number' && !Number.isFinite(v)) return `\u0000${v}`;
    return v;
  });
}

function snapshot(description: string): Field[] {
  const fields: Field[] = [];
  for (const at of LEVELS) {
    const { template, scalableValues } = parseAbilityDescription(description, at);
    const report = parseAbilityDescriptionWithReport(description, at);
    const base = fields.length;
    fields.push(
      { label: `parseAbilityDescription @${at} template`, value: template },
      { label: `parseAbilityDescription @${at} scalableValues`, value: strictJson(scalableValues) },
      { label: `parseAbilityDescriptionWithReport @${at} template`, value: report.template },
      { label: `parseAbilityDescriptionWithReport @${at} scalableValues`, value: strictJson(report.scalableValues) },
      { label: `parseAbilityDescriptionWithReport @${at} inlines`, value: strictJson(report.inlines) }
    );
    for (const to of LEVELS) {
      fields.push(
        { label: `renderAbilityDescription (parsed @${at}) @${to}`, value: renderAbilityDescription(template, scalableValues, to), base },
        { label: `renderAbilityDescriptionHtml (parsed @${at}) @${to}`, value: renderAbilityDescriptionHtml(template, scalableValues, to), base }
      );
    }
  }
  return fields;
}

const PLACEHOLDER = /\{\d+\}/;

function fillPlaceholders(template: string, fills: string[]): string {
  return template.split(PLACEHOLDER).reduce((out, segment, i) => out + fills[i - 1] + segment);
}

// Storing a render as its placeholder fills keeps the recording tens of MB instead of hundreds.
function extractFills(template: string, text: string): string[] | null {
  const segments = template.split(PLACEHOLDER);
  if (segments.length === 1 || !text.startsWith(segments[0])) return null;
  const fills: string[] = [];
  let pos = segments[0].length;
  for (let i = 1; i < segments.length; i++) {
    const at = i === segments.length - 1 ? text.length - segments[i].length : text.indexOf(segments[i], pos);
    if (at < pos) return null;
    fills.push(text.slice(pos, at));
    pos = at + segments[i].length;
  }
  return fillPlaceholders(template, fills) === text ? fills : null;
}

function encode(fields: Field[], description: string): Encoded[] {
  const firstIndex = new Map<string, number>([[description, -1]]);
  return fields.map(({ value, base }, i) => {
    const prior = firstIndex.get(value);
    if (prior !== undefined) return prior;
    firstIndex.set(value, i);
    const fills = base === undefined ? null : extractFills(fields[base].value, value);
    return fills ? { base: base!, fills } : value;
  });
}

function decode(values: Encoded[], description: string): string[] {
  const out: string[] = [];
  for (const v of values) {
    if (typeof v === 'string') out.push(v);
    else if (typeof v === 'number') out.push(v < 0 ? description : out[v]);
    else out.push(fillPlaceholders(out[v.base], v.fills));
  }
  return out;
}

const descriptionKey = (description: string): string => createHash('sha1').update(description).digest('hex');
const fieldLabels = (): string[] => snapshot('').map((f) => f.label);

function git(...args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function provenance(format: Pick<Format, 'commit' | 'logicDirty'>): string {
  const commit = format.commit ? `commit ${format.commit.slice(0, 12)}` : 'an unknown commit';
  return `Recorded from ${commit}${format.logicDirty ? ' with uncommitted logic/ changes' : ''}.`;
}

function serialize(abilities: CorpusAbility[]): string {
  const logicStatus = git('status', '--porcelain', '--', 'src/creature-builder/logic');
  const format: Format = {
    version: FORMAT_VERSION,
    commit: git('rev-parse', 'HEAD'),
    logicDirty: logicStatus === null ? null : logicStatus.length > 0,
    fields: fieldLabels()
  };
  const lines = abilities.map(({ description, source }) =>
    `${JSON.stringify(descriptionKey(description))}:${JSON.stringify({ source, values: encode(snapshot(description), description) })}`
  );
  // One ability per line keeps two recordings line-diffable.
  return `{"format":${JSON.stringify(format)},"abilities":{\n${lines.join(',\n')}\n}}\n`;
}

const oneLine = (s: string): string => s.replace(/\n/g, '\\n');

function truncate(s: string, max: number): string {
  return s.length > max ? `${oneLine(s.slice(0, max))}… (${s.length} chars)` : oneLine(s);
}

function excerptsAtFirstDifference(expected: string, actual: string): [string, string] {
  let at = 0;
  while (at < expected.length && expected[at] === actual[at]) at++;
  const start = Math.max(0, at - 120);
  const cut = (s: string): string =>
    `${start > 0 ? '…' : ''}${oneLine(s.slice(start, at + 200))}${at + 200 < s.length ? '…' : ''}` +
    ` [first difference at char ${at} of ${s.length}]`;
  return [cut(expected), cut(actual)];
}

interface Difference { source: string; description: string; label: string; expected: string; actual: string }

function describeDifferences(differences: Difference[], differingFields: number, compared: number, format: Format): string {
  const [first, ...rest] = differences;
  const [expected, actual] = excerptsAtFirstDifference(first.expected, first.actual);
  return [
    `${differences.length} of ${compared} recorded abilities differ (${differingFields} fields in all). ${provenance(format)}`,
    `First: ${first.source}`,
    `  field:       ${first.label}`,
    `  description: ${truncate(first.description, 300)}`,
    `  expected:    ${expected}`,
    `  actual:      ${actual}`,
    ...rest.slice(0, 5).map((d) => `Also: ${d.source}: ${d.label}`),
    ...(rest.length > 5 ? [`…and ${rest.length - 5} more abilities.`] : []),
    `An intentional change needs a new baseline. ${RECORD_HINT}`
  ].join('\n');
}

const RECORDING_MODE = MODE === 'record';
const STRICT_CHECK = MODE === 'check';
const READY = existsSync(CORPUS_ROOT) && (RECORDING_MODE || existsSync(RECORDING));
// Plain runs tolerate small corpus drift; below this share of recorded abilities the diff guards too little.
const MIN_COMPARED_SHARE = 0.99;

describe.skipIf(!READY && !RECORDING_MODE && !STRICT_CHECK)('golden ability scaling output over the PF2e bestiary corpus', () => {
  it.runIf(RECORDING_MODE)('records parser and renderer output', () => {
    expect(existsSync(CORPUS_ROOT), `no corpus at ${CORPUS_ROOT}`).toBe(true);
    const abilities = collectAbilities();
    expect(abilities.length).toBeGreaterThan(3000);
    mkdirSync(dirname(RECORDING), { recursive: true });
    writeFileSync(RECORDING, serialize(abilities));
  }, 120000);

  it.skipIf(RECORDING_MODE)('matches the recorded output', () => {
    expect(existsSync(CORPUS_ROOT), `no corpus at ${CORPUS_ROOT}`).toBe(true);
    expect(existsSync(RECORDING), `no recording at ${RECORDING}. ${RECORD_HINT}`).toBe(true);
    const recording = JSON.parse(readFileSync(RECORDING, 'utf8')) as Recording;
    const { format } = recording;
    expect({ version: format.version, fields: format.fields }, `the recording's layout predates this test. ${RECORD_HINT}`)
      .toEqual({ version: FORMAT_VERSION, fields: fieldLabels() });

    const differences: Difference[] = [];
    let compared = 0;
    let unrecorded = 0;
    let differingFields = 0;
    for (const { description, source } of collectAbilities()) {
      const entry = recording.abilities[descriptionKey(description)];
      if (!entry) { unrecorded++; continue; }
      compared++;
      const expected = decode(entry.values, description);
      const actual = snapshot(description);
      const mismatched = actual.flatMap((f, i) => (f.value === expected[i] ? [] : [i]));
      if (!mismatched.length) continue;
      differingFields += mismatched.length;
      const [i] = mismatched;
      differences.push({ source, description, label: actual[i].label, expected: expected[i], actual: actual[i].value });
    }

    expect(differences.length, differences.length ? describeDifferences(differences, differingFields, compared, format) : '').toBe(0);

    const recorded = Object.keys(recording.abilities).length;
    const stale = recorded - compared;
    const drift = `The corpus drifted since recording: ${unrecorded} abilities unrecorded, ${stale} of ${recorded} ` +
      `recorded abilities gone. ${provenance(format)} ${RECORD_HINT}`;
    if (STRICT_CHECK) expect(unrecorded + stale, drift).toBe(0);
    else if (unrecorded || stale) console.warn(drift);
    expect(compared / (recorded + unrecorded), drift).toBeGreaterThanOrEqual(MIN_COMPARED_SHARE);
  }, 120000);
});
