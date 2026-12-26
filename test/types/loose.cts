// Non-strict project: the undefined overload must still infer Response.
import ratehdr = require('ratehdr');
const g = ratehdr.withRetry(undefined, { retryOn: (r) => r.status === 1 });
const p: Promise<Response> = g('https://example.test/');
void p;
