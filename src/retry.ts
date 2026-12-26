import { parse, retryWait, type HeadersInput } from './parse.js';

/**
 * The parts of a fetch Response this package reads. Any fetch implementation's
 * response fits, so the published types do not depend on the DOM lib.
 */
export interface ResponseLike {
  readonly status: number;
  readonly headers: HeadersInput;
  readonly body?: { cancel(reason?: unknown): Promise<void> } | null;
}

/** Any function shaped like fetch. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyFetch = (input: any, init?: any) => Promise<ResponseLike>;

/**
 * The global fetch type when the environment has one (DOM lib, @types/node,
 * Deno, Bun), otherwise a structural stand-in.
 */
export type FetchLike = typeof globalThis extends { fetch: infer F } ? F : AnyFetch;

type ResponseOf<F> = F extends (...args: never[]) => Promise<infer R> ? R : ResponseLike;
type InputOf<F> = F extends (input: infer I, ...rest: never[]) => unknown ? I : unknown;

/** Passed to RetryOptions.onWait before each wait. */
export interface WaitEvent<R = ResponseOf<FetchLike>, I = InputOf<FetchLike>> {
  /** The input the caller passed to fetch. */
  input: I;
  /**
   * The response being retried. Its body is unread here and is cancelled
   * once onWait returns, so start any read synchronously.
   */
  response: R;
  /** Retry number, starting at 1. */
  retry: number;
  /** How long it will wait, in milliseconds. */
  waitMs: number;
}

export interface RetryOptions<R = ResponseOf<FetchLike>, I = InputOf<FetchLike>> {
  /** Retries after the first attempt. Default 2; 0 disables retries. */
  maxRetries?: number;
  /**
   * Longest single wait in milliseconds. If the server asks for longer, the
   * response is returned to the caller instead. Default 60000. Values above
   * 2^31-1 (about 24.8 days, the setTimeout limit) are capped there.
   */
  maxWaitMs?: number;
  /** Decides whether a response should be retried. Default: status 429 or 503. */
  retryOn?: (response: R) => boolean;
  /** Called before each wait. */
  onWait?: (event: WaitEvent<R, I>) => void;
}

export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_MAX_WAIT_MS = 60_000;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 30_000;
// setTimeout fires at once for delays above 2^31-1 ms.
const MAX_TIMER_MS = 2 ** 31 - 1;

const defaultRetryOn = (r: ResponseLike) => r.status === 429 || r.status === 503;

/**
 * Wraps fetch so that responses with status 429 or 503 are retried after the
 * wait the headers ask for (see RateLimitInfo.waitForRetry). When the headers
 * give no wait, or say zero, it backs off exponentially with jitter.
 *
 * Requests whose body can be sent again are retried, POST included: no body, a
 * string, Blob, ArrayBuffer, typed array, FormData or URLSearchParams body, or
 * a Request object (it is cloned before each attempt). A ReadableStream body
 * is sent once. Aborting the request's signal also cancels a pending wait.
 * Network errors are thrown as is.
 *
 * Without a fetch argument it calls globalThis.fetch at request time.
 */
export function withRetry(fetchFn?: undefined, options?: RetryOptions): FetchLike;
/** Wraps the given fetch function. See the first overload. */
export function withRetry<F extends AnyFetch>(fetchFn: F, options?: RetryOptions<ResponseOf<F>, InputOf<F>>): F;
/** Wraps the given fetch function, or globalThis.fetch when it is undefined. */
export function withRetry<F extends AnyFetch>(
  fetchFn: F | undefined,
  options?: RetryOptions<ResponseOf<F>, InputOf<F>>,
): F | FetchLike;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function withRetry(fetchFn?: AnyFetch, options: RetryOptions<any, any> = {}): AnyFetch {
  const mr = options.maxRetries;
  const maxRetries = mr === undefined || Number.isNaN(mr) ? DEFAULT_MAX_RETRIES : Math.max(0, Math.floor(mr));
  const mw = options.maxWaitMs;
  const maxWait = Math.min(mw !== undefined && mw > 0 ? mw : DEFAULT_MAX_WAIT_MS, MAX_TIMER_MS);
  const retryOn = options.retryOn ?? defaultRetryOn;
  const onWait = options.onWait;
  const doFetch: AnyFetch = fetchFn ?? ((input, init) => globalThis.fetch(input, init) as Promise<ResponseLike>);

  return async function fetchWithRetry(input: RequestInfo | URL, init?: RequestInit): Promise<ResponseLike> {
    const request = isRequest(input) ? input : undefined;
    const signal = init?.signal ?? request?.signal ?? undefined;
    const retries = replayable(init) ? maxRetries : 0;
    const cloneEach = retries > 0 && request !== undefined && request.body !== null;

    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(cloneEach ? request!.clone() : input, init);
      if (attempt >= retries || !retryOn(res)) return res;

      const w = retryWait(parse(res.headers, Date.now()));
      let wait: number;
      if (w && w.stated && w.ms > maxWait) {
        // The server asked for longer than we are willing to wait.
        return res;
      } else if (w && w.ms > 0) {
        wait = w.ms + smallJitter(w.ms);
      } else {
        // No usable header, or a wait of zero. Back off anyway so retries do
        // not fire back to back.
        wait = backoff(attempt);
      }
      wait = Math.min(wait, maxWait);

      try {
        onWait?.({ input, response: res, retry: attempt + 1, waitMs: wait });
      } finally {
        discard(res);
      }
      await sleep(wait, signal);
    }
  };
}

// Duck-typed so a Request from another realm or from the undici package
// still gets cloned.
function isRequest(v: unknown): v is Request {
  if (typeof Request !== 'undefined' && v instanceof Request) return true;
  if (typeof v !== 'object' || v === null || v instanceof URL) return false;
  const r = v as { clone?: unknown; url?: unknown; method?: unknown };
  return typeof r.clone === 'function' && typeof r.url === 'string' && typeof r.method === 'string' && 'body' in v;
}

function replayable(init: RequestInit | undefined): boolean {
  const body = init?.body as unknown;
  if (body === undefined || body === null) return true;
  if (typeof body !== 'object') return true;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return false;
  // Node's fetch also takes async iterables, which can only be read once.
  return !(Symbol.asyncIterator in body) && typeof (body as { getReader?: unknown }).getReader !== 'function';
}

// Delay before retry n+1 when the server gave none: base*2^n capped at
// MAX_DELAY_MS, with the upper half jittered.
function backoff(n: number): number {
  const d = Math.min(BASE_DELAY_MS * 2 ** Math.min(n, 16), MAX_DELAY_MS);
  return d / 2 + Math.random() * (d / 2);
}

// Spreads out clients told to wait the same amount: up to 10% of d, at most 1s.
function smallJitter(d: number): number {
  return Math.random() * Math.min(d / 10, 1000);
}

// Frees the connection. Not awaited: cancelling one branch of a cloned
// (teed) body only settles once the other branch is cancelled too.
function discard(res: ResponseLike): void {
  try {
    res.body?.cancel().catch(() => {});
  } catch {
    // locked; nothing to free
  }
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
