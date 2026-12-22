// Results as a file (D-041). The Custom UI frame allows downloads started by a user gesture
// (Forge sandbox "allow-downloads"), so the file is built in the browser from what the screen
// already shows and saved with a link click; nothing is sent anywhere.

/** One CSV cell. Text that a spreadsheet would run as a formula starts with a quote mark. */
export function csvCell(value: string | number | undefined): string {
  if (value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV with a header row, CRLF line ends and a byte order mark so spreadsheets read UTF-8. */
export function toCsv(
  header: readonly string[],
  rows: readonly (readonly (string | number | undefined)[])[],
): string {
  const lines = [header, ...rows].map((row) => row.map(csvCell).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** A file name with today's date, such as blackout-runbooks-2026-12-21.csv. */
export function fileName(base: string, now: Date = new Date()): string {
  return `${base}-${now.toISOString().slice(0, 10)}.csv`;
}

/** Saves text as a file. Call from a click handler: the frame allows downloads only on a gesture. */
export function download(name: string, text: string, type = 'text/csv;charset=utf-8'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}
