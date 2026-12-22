// What the log says until the installation has an owner: plain lines, not JSON, so they can be read
// with `docker compose logs shelfkeeper`.

const LINE = '─'.repeat(64);

export function welcome(o: { url: string; port: number; setupCode: string; expiresAt: string }): string {
  return [
    LINE,
    'Shelfkeeper is running and waits for its owner.',
    '',
    `  Open:        ${o.url || `the app's https address (on this machine: http://localhost:${o.port})`}`,
    `  Setup code:  ${o.setupCode}`,
    '',
    'Enter the code on the first page ("Engangskode") and choose a password.',
    `It works until ${o.expiresAt.slice(0, 16).replace('T', ' ')} UTC. Every restart makes a new one, and only the newest works.`,
    LINE,
  ].join('\n');
}
