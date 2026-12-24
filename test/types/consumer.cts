import ratehdr = require('ratehdr');

const info = ratehdr.parse([['Retry-After', '1']]);
const ms: number | undefined = info.waitForRetry();
const g = ratehdr.withRetry(undefined, { onWait: (e) => console.log(e.retry, e.waitMs) });
void [ms, g];
