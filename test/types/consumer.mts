import { parse, withRetry, type Limit, type RateLimitInfo } from 'ratehdr';

const info: RateLimitInfo = parse(new Headers({ 'retry-after': '3' }));
const wait: number | undefined = info.waitFor();
const tok: Limit | undefined = info.find('tokens');
const custom: Limit | undefined = info.find('content_bytes');
const f: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> = withRetry(fetch, { maxRetries: 3 });
parse({ 'x-ratelimit-remaining': ['1'], 'x-ratelimit-limit': 5 }, new Date());
void [wait, tok, custom, f];
