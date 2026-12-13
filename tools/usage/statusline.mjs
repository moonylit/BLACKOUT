// Claude Code status line: reads the session JSON on stdin and prints usage.
import { text } from 'node:stream/consumers';
import { formatStatusLine } from './lib.mjs';

try {
  console.log(formatStatusLine(JSON.parse(await text(process.stdin))));
} catch (error) {
  console.log(`usage unavailable: ${error.message}`);
}
