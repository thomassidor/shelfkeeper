// Something the person who runs the server has to fix before it can start. main.ts and the scripts
// print the message alone, without a stack trace.

export class SetupProblem extends Error {
  constructor(problems: string | string[]) {
    super([problems].flat().join('\n'));
    this.name = 'SetupProblem';
  }
}

/** Runs `f`; a SetupProblem is printed as something to read and act on, and ends the program. */
export async function orExplain<T>(what: string, f: () => T | Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (!(e instanceof SetupProblem)) throw e;
    console.error(`\n${what}\n\n${e.message.split('\n').map((l) => `  - ${l}`).join('\n')}\n`);
    process.exit(1);
  }
}
