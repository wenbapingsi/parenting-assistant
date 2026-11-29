import { ProviderOperationError } from './provider-errors.js';

function invalid(): never {
  throw new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    'Invalid structured provider stream',
    true,
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// These are the only token types in read_only_generation_output v1.
type Token = '{' | '}' | '[' | ']' | ':' | ',' | null | { text: string };
type Frame = {
  scope: 'root' | 'answer' | 'items';
  state: 'first' | 'key' | 'colon' | 'value' | 'separator';
  seen: Set<string>;
  key: string;
  items: number;
};
const fields = {
  root: ['schemaVersion', 'intent', 'riskLevel', 'answer'],
  answer: ['conclusion', 'explanation', 'actions', 'observe', 'escalation'],
} as const;

/** Single pass over the inner JSON. Only complete, correctly scoped string tokens become candidates. */
class ReadOnlyConclusion {
  #stack: Frame[] = [];
  #quoted = '';
  #escaped = false;
  #literal = '';
  #conclusion: string | undefined;
  #headers = new Set<string>();
  #emitted = false;
  complete = false;

  push(content: string): string | undefined {
    for (const char of content) {
      if (this.#quoted) {
        this.#quoted += char;
        if (this.#escaped) this.#escaped = false;
        else if (char === '\\') this.#escaped = true;
        else if (char === '"') {
          const text: unknown = parseJson(this.#quoted);
          if (typeof text !== 'string' || /[\uD800-\uDFFF]/u.test(text)) invalid();
          this.#token({ text });
          this.#quoted = '';
        }
      } else if (this.#literal || char === 'n') {
        this.#literal += char;
        if (!'null'.startsWith(this.#literal)) invalid();
        if (this.#literal === 'null') {
          this.#token(null);
          this.#literal = '';
        }
      } else if (char === '"') this.#quoted = '"';
      else if (
        char === '{' ||
        char === '}' ||
        char === '[' ||
        char === ']' ||
        char === ':' ||
        char === ','
      ) {
        this.#token(char);
      } else if (!/^[\t\r\n ]$/u.test(char)) invalid();
    }
    if (!this.#emitted && !this.complete && this.#headers.size === 3 && this.#conclusion) {
      this.#emitted = true;
      return this.#conclusion;
    }
    return undefined;
  }

  #open(scope: Frame['scope']) {
    this.#stack.push({ scope, state: 'first', seen: new Set(), key: '', items: 0 });
  }

  #token(token: Token) {
    const frame = this.#stack.at(-1);
    if (!frame) {
      if (this.complete || token !== '{') invalid();
      this.#open('root');
      return;
    }
    const list = frame.scope === 'items';
    if ((frame.state === 'first' || frame.state === 'separator') && token === (list ? ']' : '}')) {
      if (frame.scope !== 'items' && frame.seen.size !== fields[frame.scope].length) invalid();
      this.#stack.pop();
      this.complete = this.#stack.length === 0;
      return;
    }
    if (frame.state === 'separator') {
      if (token !== ',') invalid();
      frame.state = list ? 'value' : 'key';
    } else if ((frame.state === 'first' || frame.state === 'key') && frame.scope !== 'items') {
      const allowed: readonly string[] = fields[frame.scope];
      if (
        !token ||
        typeof token !== 'object' ||
        !allowed.includes(token.text) ||
        frame.seen.has(token.text)
      )
        invalid();
      frame.seen.add(token.text);
      frame.key = token.text;
      frame.state = 'colon';
    } else if (frame.state === 'colon') {
      if (token !== ':') invalid();
      frame.state = 'value';
    } else {
      frame.state = 'separator';
      this.#value(frame, token);
    }
  }

  #value(frame: Frame, token: Token) {
    if (frame.scope === 'root' && frame.key === 'answer') {
      if (token !== '{') invalid();
      this.#open('answer');
      return;
    }
    if (frame.scope === 'answer' && (frame.key === 'actions' || frame.key === 'observe')) {
      if (token !== '[') invalid();
      this.#open('items');
      return;
    }
    if (frame.scope === 'answer' && token === null && frame.key !== 'conclusion') return;
    if (!token || typeof token !== 'object') invalid();
    const value = token.text.trim();
    if (frame.scope === 'items') {
      if (++frame.items > 10 || !value || value.length > 1000) invalid();
    } else if (frame.scope === 'root') {
      if (
        (frame.key === 'schemaVersion' && token.text === '1') ||
        (frame.key === 'intent' && token.text === 'consultation') ||
        (frame.key === 'riskLevel' && token.text === 'non_health')
      )
        this.#headers.add(frame.key);
    } else {
      if (!value || value.length > (frame.key === 'explanation' ? 8000 : 2000)) invalid();
      if (frame.key === 'conclusion') this.#conclusion = value;
    }
  }
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return invalid();
  }
}

// JSON.parse would silently retain the last duplicate in a transport frame (e.g. two model fields).
function envelope(raw: string) {
  const data = parseJson(raw);
  if (!record(data)) invalid();
  const objects: Set<string>[] = [];
  for (const [token] of raw.matchAll(/"(?:\\[\s\S]|[^"\\])*"[\t\r\n ]*:?|[{}]/gu)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = parseJson(token.slice(0, -1));
      const keys = objects.at(-1);
      if (typeof key !== 'string' || !keys || keys.has(key)) invalid();
      keys.add(key);
    }
  }
  return data;
}

/** Turn the single Qwen SSE response into the ordinary completion envelope for final schema validation. */
export async function readQwenConclusionStream(
  response: Response,
  model: string,
  signal: AbortSignal,
  candidate: (text: string, signal: AbortSignal) => Promise<void>,
  maxBytes: number,
): Promise<unknown> {
  if (
    !response.body ||
    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !==
      'text/event-stream' ||
    Number(response.headers.get('content-length')) > maxBytes
  ) {
    void response.body?.cancel().catch(() => undefined);
    invalid();
  }
  const reader = response.body.getReader();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const syntax = new ReadOnlyConclusion();
  const parts: string[] = [];
  let bytes = 0;
  let stopped = false;
  let done = false;
  let id: string | undefined;
  let usage: unknown;
  let lines: string[] = [];
  let partial = '';
  let skipLF = false;

  async function dispatch(data: string) {
    if (data === '[DONE]') {
      if (!stopped) invalid();
      done = true;
      return;
    }
    const frame = envelope(data);
    if (frame['model'] !== model || !Array.isArray(frame['choices']) || frame['error'] != null)
      invalid();
    if (typeof frame['id'] !== 'string' || (id !== undefined && id !== frame['id'])) invalid();
    id = frame['id'];
    const choices: unknown[] = frame['choices'];
    if (choices.length === 0) {
      if (!stopped || usage !== undefined || !record(frame['usage'])) invalid();
      usage = frame['usage'];
      return;
    }
    const choice = choices[0];
    if (
      stopped ||
      choices.length !== 1 ||
      !record(choice) ||
      choice['index'] !== 0 ||
      !record(choice['delta'])
    )
      invalid();
    const delta = choice['delta'];
    if (
      (delta['role'] != null && delta['role'] !== 'assistant') ||
      delta['tool_calls'] != null ||
      delta['function_call'] != null ||
      delta['refusal'] ||
      delta['reasoning_content'] ||
      delta['reasoning']
    )
      invalid();
    const content = delta['content'] ?? '';
    if (typeof content !== 'string') invalid();
    parts.push(content);
    const text = syntax.push(content);
    if (choice['finish_reason'] != null) {
      if (choice['finish_reason'] !== 'stop' || !syntax.complete) invalid();
      stopped = true;
    } else if (text !== undefined) {
      signal.throwIfAborted();
      await candidate(text, signal);
      signal.throwIfAborted();
    }
  }

  async function line(value: string) {
    if (value === '') {
      if (lines.length) await dispatch(lines.join('\n'));
      lines = [];
    } else if (value.startsWith('data:')) {
      lines.push(value.slice(5).replace(/^ /u, ''));
    } else if (!value.startsWith(':')) invalid();
  }

  try {
    while (!done) {
      signal.throwIfAborted();
      const piece = await reader.read();
      signal.throwIfAborted();
      if (piece.done) invalid(); // Successful completion requires both finish_reason=stop and [DONE].
      const chunk: unknown = piece.value;
      if (!(chunk instanceof Uint8Array)) invalid();
      bytes += chunk.byteLength;
      if (bytes > maxBytes) invalid();
      let decoded: string;
      try {
        decoded = decoder.decode(chunk, { stream: true });
      } catch {
        return invalid();
      }
      for (const char of decoded) {
        if (skipLF && char === '\n') {
          skipLF = false;
          continue;
        }
        skipLF = char === '\r';
        if (char === '\n' || char === '\r') {
          await line(partial);
          partial = '';
          if (done) break;
        } else partial += char;
      }
    }
    return {
      id,
      model,
      usage,
      choices: [{ message: { role: 'assistant', content: parts.join('') }, finish_reason: 'stop' }],
    };
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
