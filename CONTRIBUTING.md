# Contributing

Bug reports and PRs are welcome. Small focused PRs are easiest to review.

## Before you start

- For a new header scheme or a behavior change, open an issue first so we can agree on the shape.
- Issues labeled `good first issue` are small and have the relevant code and docs linked.
- Please link the API's official docs for any header you add or change. Blog posts and SDK source
  are fine as extra context, but the docs are what the parser follows.

## Running the checks

Node 18 is the oldest supported version. CI runs these on Node 18 to 24 and on Windows, plus a
Deno and Bun smoke test:

```sh
npm ci
npm run build
npm run typecheck
npm test
```

Add a test under `test/` for every header form you touch, using real header values from the docs
where you can. The package has no runtime dependencies; please keep it that way.

## Other ports

This is a port of the Go library [ratehdr](https://github.com/happyx94/ratehdr). A
[Swift](https://github.com/happyx94/ratehdr-swift) port exists too. Behavior changes usually land in
Go first and the matching Go commit is linked from the issue; its tests are a good template. You
don't need to port your change to the other repos. If it changes what gets parsed, say so in the PR
and I'll carry it over so all ports keep giving the same answers.

## Releases

Add a line for your change at the top of `CHANGELOG.md` under an `Unreleased` heading. Releases
are tagged from `main` and published to npm by CI.

## Security

Please report security problems privately, as described in [SECURITY.md](SECURITY.md).
