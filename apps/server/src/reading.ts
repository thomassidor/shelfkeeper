// Which key reads the photos: the one in the environment, else the one an admin entered in
// Indstillinger (keys.json), else none, and every batch waits for a person. A key entered in the app
// is tried with a real question before it is kept, so a wrong one, or an account without credit, is
// known at once and not at the first photo.
import { Anthropic } from '@anthropic-ai/sdk';
import { createLlm, type Llm, type LlmError } from 'keeperkit/llm';
import { ApiFailure } from './errors.ts';
import type { KeyStore, Keys } from './keys.ts';

type Key = NonNullable<Keys['reading']>;
export type MakeLlm = (reading: { with: Key['with']; key?: string }, env: NodeJS.ProcessEnv) => Llm;

/**
 * Claude Code runs on its own login: CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) on a server,
 * or whoever is signed in to `claude` on a developer's machine. The image keeps its files in
 * /data/claude (CLAUDE_CONFIG_DIR), as the container can only write /data and /tmp. A key left out
 * comes from the environment.
 */
const makeLlm: MakeLlm = ({ with: readWith, key }, env) => {
  const model = env.SHELFKEEPER_MODEL || 'claude-sonnet-5-5';
  if (readWith === 'claude-code') {
    // the CLI takes its token from the environment it is started with, which is this one
    if (key) env.CLAUDE_CODE_OAUTH_TOKEN = key;
    return createLlm({ backend: 'claude-code', model, command: env.SHELFKEEPER_CLAUDE_COMMAND || 'claude', timeoutSeconds: 180, name: 'shelfkeeper' });
  }
  return createLlm({ backend: 'api', model, client: new Anthropic({ maxRetries: 3, ...(key ? { apiKey: key } : {}) }), maxTokens: 4000 });
};

/** What the environment says: SHELFKEEPER_READ_WITH, or whichever key is there. */
function fromEnv(env: NodeJS.ProcessEnv): Key['with'] | null {
  const chosen = env.SHELFKEEPER_READ_WITH?.trim();
  if (chosen === 'claude-code') return 'claude-code';
  if (env.ANTHROPIC_API_KEY) return 'api';
  return !chosen && env.CLAUDE_CODE_OAUTH_TOKEN ? 'claude-code' : null;
}

/** A token of `claude setup-token` or an API key, by how it starts; null when it is neither. */
function kindOf(key: string): Key['with'] | null {
  if (!/^sk-ant-\S{20,}$/.test(key)) return null;
  return key.startsWith('sk-ant-oat') ? 'claude-code' : 'api';
}

/** The model by the environment alone, as the evaluation script reads; null when it names no key. */
export function llmFromEnv(env: NodeJS.ProcessEnv = process.env): Llm | null {
  const given = fromEnv(env);
  return given && makeLlm({ with: given }, env);
}

export class Reading {
  /** What reads the photos now; null when nothing is set up. */
  llm: Llm | null = null;
  source: 'env' | 'app' | null = null;
  private readonly keys: KeyStore;
  private readonly env: NodeJS.ProcessEnv;
  private readonly make: MakeLlm;

  constructor(keys: KeyStore, env: NodeJS.ProcessEnv = process.env, make: MakeLlm = makeLlm) {
    this.keys = keys;
    this.env = env;
    this.make = make;
    const given = fromEnv(env);
    const kept = keys.get().reading;
    if (given) this.use('env', { with: given });
    else if (kept) this.use('app', kept);
  }

  private use(source: 'env' | 'app', reading: { with: Key['with']; key?: string }): void {
    this.llm = this.make(reading, this.env);
    this.source = source;
  }

  state(): { source: 'env' | 'app' | null; with: string | null } {
    return { source: this.source, with: this.llm?.backend ?? null };
  }

  private changeable(): void {
    if (this.source === 'env') throw new ApiFailure(409, 'from_env', 'Nøglen er sat på serveren og kan kun ændres dér');
  }

  /** Tries the key, and keeps and uses it if Claude answers. */
  async set(typed: string, log: (msg: string) => void = () => {}): Promise<void> {
    this.changeable();
    const key = typed.replace(/\s+/g, '');
    const kind = kindOf(key);
    if (!kind) throw new ApiFailure(400, 'bad_key', 'Det ligner ikke en nøgle: den begynder med sk-ant-. Kopiér hele nøglen.');
    const reading: Key = { with: kind, key };
    const tokenBefore = this.env.CLAUDE_CODE_OAUTH_TOKEN;
    try {
      const llm = this.make(reading, this.env);
      await llm.ask({ prompt: 'Answer with the word OK and nothing else.', signal: AbortSignal.timeout(60_000) });
      this.keys.set({ reading });
      this.llm = llm;
      this.source = 'app';
    } catch (e) {
      if (tokenBefore === undefined) delete this.env.CLAUDE_CODE_OAUTH_TOKEN;
      else this.env.CLAUDE_CODE_OAUTH_TOKEN = tokenBefore;
      const err = e as LlmError & { status?: number };
      log(`The photo reading key was not saved: ${String(err.message).replaceAll(key, '…').slice(0, 300)}`);
      throw new ApiFailure(400, 'key_failed', whyNot(err));
    }
  }

  /** Forgets the key entered in the app. */
  forget(): void {
    this.changeable();
    if (this.keys.get().reading?.with === 'claude-code') delete this.env.CLAUDE_CODE_OAUTH_TOKEN;
    this.keys.set({ reading: undefined });
    this.llm = null;
    this.source = null;
  }
}

function whyNot(e: { code?: string; status?: number; message?: string }): string {
  if (e.status === 402 || /credit balance|billing/i.test(e.message ?? '')) return 'Nøglen er rigtig, men kontoen har ingen kredit. Køb kredit på platform.claude.com, og prøv igen.';
  if (/usage limits/i.test(e.message ?? '')) return 'Nøglen er rigtig, men kontoens grænse for forbrug er nået.';
  if (e.code === 'not_signed_in') return 'Claude afviste nøglen. Kopiér hele nøglen igen, eller lav en ny.';
  if (e.code === 'not_installed') return 'Claude Code er ikke installeret på serveren. Brug en API-nøgle i stedet.';
  if (e.status === 404) return 'Nøglen har ikke adgang til den model, der læser billederne.';
  if (e.status === 429 || (e.status ?? 0) >= 500) return 'Claude har travlt lige nu. Prøv igen om lidt.';
  return 'Claude svarede ikke. Tjek, at serveren har internet, og prøv igen. Serverens log siger mere.';
}
