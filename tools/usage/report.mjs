// Prints the end-of-task usage report from official Claude Code commands
// and the current session transcript. Run inside a Claude Code session.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseContext, parseUsage, sumTranscript, warnings } from './lib.mjs';

const TIMEOUT_MS = 120_000;
const UNAVAILABLE = 'unavailable';
const sessionId = process.env.CLAUDE_CODE_SESSION_ID;

const runClaude = (args) => {
  try {
    return execFileSync(process.env.CLAUDE_CODE_EXECPATH ?? 'claude', args, {
      encoding: 'utf8',
      timeout: TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    console.error(`claude ${args[1]} failed: ${error.message.split('\n')[0]}`);
    return '';
  }
};

const readJsonl = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

const readSession = () => {
  const root = join(homedir(), '.claude', 'projects');
  const project =
    sessionId && existsSync(root)
      ? readdirSync(root).find((dir) => existsSync(join(root, dir, `${sessionId}.jsonl`)))
      : undefined;
  if (!project) return null;
  const subagents = join(root, project, sessionId, 'subagents');
  const files = [
    join(root, project, `${sessionId}.jsonl`),
    ...(existsSync(subagents)
      ? readdirSync(subagents)
          .filter((f) => f.endsWith('.jsonl'))
          .map((f) => join(subagents, f))
      : []),
  ];
  return sumTranscript(files.map(readJsonl).join('\n'));
};

const context = sessionId
  ? parseContext(
      runClaude(['-p', '/context', '--resume', sessionId, '--fork-session', '--no-session-persistence']),
    )
  : null;
const usage = parseUsage(runClaude(['-p', '/usage', '--no-session-persistence']));
const totals = readSession();

const number = (value) => value.toLocaleString('en-US');
const limit = (value) =>
  value
    ? `${value.used}% used, ${100 - value.used}% left, resets ${value.resets ?? UNAVAILABLE}`
    : UNAVAILABLE;
const alerts = warnings({
  context: context?.percent,
  fiveHour: usage.fiveHour?.used,
  weekly: usage.weekly?.used,
});

console.log(
  [
    `Model:          ${context?.model ?? UNAVAILABLE}`,
    `Context:        ${context ? `${number(context.used)} of ${number(context.size)} (${context.percent}%), ${number(context.size - context.used)} left` : UNAVAILABLE}`,
    `Session tokens: ${totals ? `input ${number(totals.input)}, cache write ${number(totals.cacheWrite)}, cache read ${number(totals.cacheRead)}, output ${number(totals.output)} (${totals.requests} requests)` : UNAVAILABLE}`,
    `5-hour limit:   ${limit(usage.fiveHour)}`,
    `Weekly limit:   ${limit(usage.weekly)}`,
    `Paid usage:     ${usage.extra ?? 'not reported by /usage'}`,
    `Warnings:       ${alerts.length ? alerts.join('; ') : 'none'}`,
  ].join('\n'),
);
