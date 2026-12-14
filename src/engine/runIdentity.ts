// Run identity (D-017): the run key decides whether a run already exists; the run order
// decides which run is the latest for a page. Pure and deterministic.

const NUMERIC_ID = /^\d+$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const MAX_INT32 = 2 ** 31 - 1;
const ORDER_WIDTH = 10;
const SEMVER_PART_WIDTH = 5;
const MAX_SEMVER_PART = 10 ** SEMVER_PART_WIDTH - 1;

export interface RunKeyInput {
  readonly pageId: string;
  readonly pageVersion: number;
  readonly suiteRevision: string;
  readonly evaluatorVersion: string;
}

export interface RunOrderInput {
  readonly pageVersion: number;
  readonly suiteSeq: number;
  readonly evaluatorVersion: string;
}

function assertCount(name: string, value: number, min: number): void {
  if (!Number.isInteger(value) || value < min || value > MAX_INT32) {
    throw new RangeError(`${name} must be an integer between ${String(min)} and ${String(MAX_INT32)}`);
  }
}

function semverParts(version: string): readonly [number, number, number] {
  const match = SEMVER.exec(version);
  if (!match) throw new RangeError('evaluatorVersion must be MAJOR.MINOR.PATCH');
  const parts = [Number(match[1]), Number(match[2]), Number(match[3])] as const;
  if (parts.some((part) => part > MAX_SEMVER_PART)) {
    throw new RangeError(`evaluatorVersion parts must not exceed ${String(MAX_SEMVER_PART)}`);
  }
  return parts;
}

const pad = (value: number, width: number): string => String(value).padStart(width, '0');

export function runKey({ pageId, pageVersion, suiteRevision, evaluatorVersion }: RunKeyInput): string {
  if (!NUMERIC_ID.test(pageId)) throw new RangeError('pageId must be numeric');
  assertCount('pageVersion', pageVersion, 1);
  if (suiteRevision.length === 0 || suiteRevision.includes(':')) {
    throw new RangeError('suiteRevision must be non-empty and contain no colon');
  }
  semverParts(evaluatorVersion);
  return `${pageId}:${String(pageVersion)}:${suiteRevision}:${evaluatorVersion}`;
}

export function runOrder({ pageVersion, suiteSeq, evaluatorVersion }: RunOrderInput): string {
  assertCount('pageVersion', pageVersion, 1);
  assertCount('suiteSeq', suiteSeq, 0);
  const semver = semverParts(evaluatorVersion)
    .map((part) => pad(part, SEMVER_PART_WIDTH))
    .join('.');
  return `${pad(pageVersion, ORDER_WIDTH)}:${pad(suiteSeq, ORDER_WIDTH)}:${semver}`;
}
