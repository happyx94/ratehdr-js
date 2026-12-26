import { parse, withRetry, type Limit, type RateLimitInfo } from 'ratehdr';

const info: RateLimitInfo = parse(new Headers({ 'retry-after': '3' }));
const wait: number | undefined = info.waitFor();
const tok: Limit | undefined = info.find('tokens');
const custom: Limit | undefined = info.find('content_bytes');
const f: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = withRetry(fetch, { maxRetries: 3 });
parse({ 'x-ratelimit-remaining': ['1'], 'x-ratelimit-limit': 5 }, new Date());
void [wait, tok, custom, f];

import { RateLimitInfo as Info } from 'ratehdr';
// @ts-expect-error only parse() builds a RateLimitInfo
new Info();
const g2 = withRetry(undefined, { retryOn: (r) => r.status === 500, onWait: (e) => void e.response.headers.get('retry-after') });
const r2: Promise<Response> = g2('https://example.test/');
void r2;

declare const maybe: typeof fetch | undefined;
const g3 = withRetry(maybe, { retryOn: (r) => r.status === 500 });
void g3;
