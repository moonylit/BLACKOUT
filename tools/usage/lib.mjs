// Pure parsing and formatting for Claude Code usage data.
// Missing metrics stay null and are shown as "unavailable"; nothing is estimated.

export const LIMITS = { contextWarn: 70, contextCompact: 85, usageWarn: 80, exhausted: 100 };

const UNAVAILABLE = 'unavailable';
const SCALE = { k: 1_000, m: 1_000_000 };

const limitFrom = (text, label) => {
  const match = text.match(new RegExp(`^\\s*${label}[^:\\n]*:\\s*(\\d+(?:\\.\\d+)?)% used(.*)$`, 'mi'));
  if (!match) return null;
  const resets = match[2].match(/resets\s+(.+?)\s*$/);
  return { used: Number(match[1]), resets: resets ? resets[1] : null };
};

/** Parses the text printed by `claude -p "/usage"`. */
export const parseUsage = (text) => ({
  fiveHour: limitFrom(text, 'Current session'),
  weekly: limitFrom(text, 'Current week \\(all models\\)'),
  extra: text.match(/^\s*(?:extra|additional) usage.*$/im)?.[0].trim() ?? null,
});

const toNumber = (value, unit) => Math.round(Number(value) * (SCALE[unit?.toLowerCase()] ?? 1));

/** Parses the header of `claude -p "/context"`. */
export const parseContext = (text) => {
  const tokens = text.match(
    /\*\*Tokens:\*\*\s*([\d.]+)([km])?\s*\/\s*([\d.]+)([km])?\s*\((\d+(?:\.\d+)?)%\)/i,
  );
  if (!tokens) return null;
  return {
    model: text.match(/\*\*Model:\*\*\s*(\S+)/)?.[1] ?? null,
    used: toNumber(tokens[1], tokens[2]),
    size: toNumber(tokens[3], tokens[4]),
    percent: Number(tokens[5]),
  };
};

const parseLine = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    // A partially written last line is normal while a session is running.
    return null;
  }
};

/** Totals token usage in a session transcript (JSONL), counting each message once. */
export const sumTranscript = (jsonl) => {
  const byMessage = new Map(
    jsonl
      .split('\n')
      .map(parseLine)
      .filter((entry) => entry?.type === 'assistant' && entry.message?.usage)
      .map((entry) => [entry.message.id, entry.message.usage]),
  );
  return [...byMessage.values()].reduce(
    (total, usage) => ({
      input: total.input + (usage.input_tokens ?? 0),
      cacheWrite: total.cacheWrite + (usage.cache_creation_input_tokens ?? 0),
      cacheRead: total.cacheRead + (usage.cache_read_input_tokens ?? 0),
      output: total.output + (usage.output_tokens ?? 0),
      requests: total.requests + 1,
    }),
    { input: 0, cacheWrite: 0, cacheRead: 0, output: 0, requests: 0 },
  );
};

export const formatIST = (epochSeconds) => {
  if (!Number.isFinite(epochSeconds)) return UNAVAILABLE;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(new Date(epochSeconds * 1000));
  const part = (type) => parts.find((p) => p.type === type)?.value;
  return `${part('day')} ${part('month')}, ${part('hour')}:${part('minute')} ${part('dayPeriod').toLowerCase()} IST`;
};

/** Takes percentages used; absent values raise no warning. */
export const warnings = ({ context, fiveHour, weekly }) => {
  const contextWarning =
    context >= LIMITS.contextCompact
      ? [`context at ${context}%: consider compaction`]
      : context >= LIMITS.contextWarn
        ? [`context at ${context}% (70% threshold)`]
        : [];
  const limitWarnings = [
    ['5-hour', fiveHour],
    ['weekly', weekly],
  ].flatMap(([name, used]) => {
    if (!(used >= LIMITS.usageWarn)) return [];
    const high = `${name} usage at ${used}%`;
    return used >= LIMITS.exhausted ? [high, `${name} limit reached: paid usage may be required`] : [high];
  });
  return [...contextWarning, ...limitWarnings];
};

/** Context figures from the status line JSON, or null before the first response. */
export const contextFromStatus = (data) => {
  const window = data?.context_window;
  const current = window?.current_usage;
  if (!current || !window.context_window_size) return null;
  return {
    used:
      (current.input_tokens ?? 0) +
      (current.cache_creation_input_tokens ?? 0) +
      (current.cache_read_input_tokens ?? 0),
    size: window.context_window_size,
    percent: Math.round(window.used_percentage ?? 0),
  };
};

const thousands = (tokens) => `${Math.round(tokens / 1000)}k`;

const limitText = (label, limit) => {
  if (!Number.isFinite(limit?.used_percentage)) return `${label} ${UNAVAILABLE}`;
  const used = Math.round(limit.used_percentage);
  return `${label} ${used}% used, ${100 - used}% left, resets ${formatIST(limit.resets_at)}`;
};

export const formatStatusLine = (data) => {
  const context = contextFromStatus(data);
  const { five_hour: fiveHour, seven_day: weekly, spend_limit: spend } = data?.rate_limits ?? {};
  const contextText = context
    ? `ctx ${thousands(context.used)}/${thousands(context.size)} ${context.percent}% (${thousands(context.size - context.used)} left)`
    : `ctx ${UNAVAILABLE}`;
  const summary = [
    data?.model?.display_name ?? `model ${UNAVAILABLE}`,
    contextText,
    limitText('5h', fiveHour),
    limitText('7d', weekly),
    ...(spend ? [limitText('paid', spend)] : []),
  ].join(' | ');
  const alerts = warnings({
    context: context?.percent,
    fiveHour: fiveHour && Math.round(fiveHour.used_percentage),
    weekly: weekly && Math.round(weekly.used_percentage),
  });
  return alerts.length ? `${summary}\nWARNING: ${alerts.join('; ')}` : summary;
};
