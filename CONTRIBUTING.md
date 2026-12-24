# Contributing

Bug reports and pull requests are welcome. For a larger change, open an issue first, so that we agree on the shape before you write it.

Needs Node 20.19 or newer and [pnpm](https://pnpm.io) 12.

```bash
git clone https://github.com/tracova/tracova-js && cd tracova-js
pnpm install
pnpm typecheck && pnpm test && pnpm build
```

- **`packages/core`** holds what the platforms share, `react` and `react-native` only what differs.
- **Never break the application.** Wrong options are printed, not thrown.
- **Small.** A dependency needs a good reason; a large one is loaded only when used, like the replay recorder.
- **Nothing private by default.** What a new feature sends must be described in the README's privacy notes.
- Add a test, and a line to `CHANGELOG.md`.

## Try it against a running Tracova

With a project's DSN and the [`tracova` CLI](https://github.com/tracova/tracova-cli):

```bash
export VITE_TRACOVA_DSN='http://<key>@localhost:8000/<project_id>' VITE_RELEASE=example@1.0.0
pnpm build && pnpm --filter example-react build
tracova sourcemaps upload examples/react/dist --release example@1.0.0   # needs TRACOVA_TOKEN and TRACOVA_DSN
pnpm --filter example-react preview
```

With the example server of [`tracova-go`](https://github.com/tracova/tracova-go) running, "Call the API" gives a trace across both.

## Releasing

1. Set the version in the three `packages/*/package.json` and in `packages/core/src/client.ts`; date it in `CHANGELOG.md`. Merge to `main`.
2. `git tag v0.2.0 && git push origin v0.2.0`

The `release` workflow checks that they agree, tests, publishes the three packages to npm with [provenance](https://docs.npmjs.com/generating-provenance-statements), and creates the GitHub release. It needs the repository secret `NPM_TOKEN`: a granular token that may publish to the `@tracova` scope.
