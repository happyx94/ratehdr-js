// Compiled with lib ES2022 only (no DOM, no @types/node), to check the
// published types do not need either.
import { parse, withRetry, type ResponseLike } from 'ratehdr';

interface MyResponse extends ResponseLike {
  readonly status: number;
  readonly headers: Record<string, string>;
  text(): Promise<string>;
}
declare function myFetch(url: string, init?: { method?: string }): Promise<MyResponse>;

const f = withRetry(myFetch, {
  maxRetries: 1,
  retryOn: (r) => r.status === 429,
  onWait: (e) => {
    const url: string = e.input;
    const s: number = e.response.status;
    void [url, s];
  },
});
const res: Promise<MyResponse> = f('https://example.test/', { method: 'GET' });
const info = parse({ 'retry-after': '1' });
const ms: number | undefined = info.waitFor();
void [res, ms];
