import { describe, expect, test } from 'vitest';
import { csvCell, fileName, toCsv } from './exportFile';

describe('CSV export', () => {
  test('quotes cells with commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell(3)).toBe('3');
    expect(csvCell(undefined)).toBe('');
  });

  test('never lets a title run as a spreadsheet formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-rm')).toBe("'-rm");
    expect(csvCell('@sum')).toBe("'@sum");
  });

  test('writes a header, CRLF rows and a byte order mark', () => {
    expect(toCsv(['Runbook', 'Tests'], [['Payments', '2/3']])).toBe(
      '\uFEFFRunbook,Tests\r\nPayments,2/3\r\n',
    );
  });

  test('names the file with the date', () => {
    expect(fileName('blackout-runbooks', new Date('2026-12-21T10:00:00Z'))).toBe(
      'blackout-runbooks-2026-12-21.csv',
    );
  });
});
