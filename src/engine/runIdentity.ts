// Run identity (D-017): the run key decides whether a run already exists; the run order
// decides which run is the latest for a page. Pure and deterministic.
// The key includes the suite sequence, so returning to an earlier suite (A → A+B → A) makes a
// new run instead of reusing one that was never the latest (H5). The epoch changes when the
// page's version history was rewritten (H8); it leads the order, so a new epoch always sorts
// above every earlier run, including orders stored before epochs existed (they start with a digit).

const NUMERIC_ID = /^\d+$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const MAX_INT32 = 2 ** 31 - 1;
const ORDER_WIDTH = 10;
const EPOCH_WIDTH = 6;
const MAX_EPOCH = 10 ** EPOCH_WIDTH - 1;
const SEMVER_PART_WIDTH = 5;
const MAX_SEMVER_PART = 10 ** SEMVER_PART_WIDTH - 1;

export interface RunKeyInput {
  readonly pageId: string;
  readonly epoch: number;
  readonly pageVersion: number;
  readonly suiteSeq: number;
  readonly suiteRevision: string;
  readonly evaluatorVersion: string;
}

export interface RunOrderInput {
  readonly epoch: number;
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

function assertEpoch(epoch: number): void {
  if (!Number.isInteger(epoch) || epoch < 0 || epoch > MAX_EPOCH) {
    throw new RangeError(`epoch must be an integer between 0 and ${String(MAX_EPOCH)}`);
  }
}

export function runKey(input: RunKeyInput): string {
  const { pageId, epoch, pageVersion, suiteSeq, suiteRevision, evaluatorVersion } = input;
  if (!NUMERIC_ID.test(pageId)) throw new RangeError('pageId must be numeric');
  assertEpoch(epoch);
  assertCount('pageVersion', pageVersion, 1);
  assertCount('suiteSeq', suiteSeq, 0);
  if (suiteRevision.length === 0 || suiteRevision.includes(':')) {
    throw new RangeError('suiteRevision must be non-empty and contain no colon');
  }
  semverParts(evaluatorVersion);
  return `${pageId}:e${String(epoch)}:${String(pageVersion)}:${String(suiteSeq)}:${suiteRevision}:${evaluatorVersion}`;
}

export function runOrder({ epoch, pageVersion, suiteSeq, evaluatorVersion }: RunOrderInput): string {
  assertEpoch(epoch);
  assertCount('pageVersion', pageVersion, 1);
  assertCount('suiteSeq', suiteSeq, 0);
  const semver = semverParts(evaluatorVersion)
    .map((part) => pad(part, SEMVER_PART_WIDTH))
    .join('.');
  return `e${pad(epoch, EPOCH_WIDTH)}:${pad(pageVersion, ORDER_WIDTH)}:${pad(suiteSeq, ORDER_WIDTH)}:${semver}`;
}
