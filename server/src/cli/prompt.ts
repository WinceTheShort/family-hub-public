import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/** The prompt was closed with Ctrl+C or Ctrl+D. */
export class PromptCancelled extends Error {}

/** Asks for a line of input in a terminal without showing what is typed. */
export function askHidden(question: string): Promise<string> {
  process.stdout.write(question);

  // readline echoes typed characters to its output, so give it one that drops
  // everything. In terminal mode it also turns off the terminal's own echo.
  const nowhere = new Writable({
    write: (_chunk, _encoding, done) => done(),
  });
  const readline = createInterface({
    input: process.stdin,
    output: nowhere,
    terminal: true,
    historySize: 0,
  });

  return new Promise((resolve, reject) => {
    let answered = false;
    // Closing restores the terminal. Ctrl+C and Ctrl+D close it too.
    readline.on('close', () => {
      process.stdout.write('\n');
      if (!answered) reject(new PromptCancelled());
    });
    readline.question('', (answer) => {
      answered = true;
      readline.close();
      resolve(answer);
    });
  });
}
