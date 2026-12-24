# tracova-js

Errors, session replay, performance, metrics, logs and release health for JavaScript applications, sent to Tracova.

| Package | For |
|---|---|
| [`@tracova/react`](packages/react) | React in the browser |
| [`@tracova/react-native`](packages/react-native) | React Native and Expo |
| [`@tracova/core`](packages/core) | What both share; install one of the others instead |

## Development

```bash
pnpm install
pnpm typecheck && pnpm test && pnpm build
```

Try it against a running Tracova, with a project's DSN and the [`tracova` CLI](https://github.com/tracova/tracova-cli):

```bash
export VITE_TRACOVA_DSN='http://<key>@localhost:8000/<project_id>' VITE_RELEASE=example@1.0.0
pnpm build && pnpm --filter example-react build
tracova sourcemaps upload examples/react/dist --release example@1.0.0   # needs TRACOVA_TOKEN and TRACOVA_DSN
pnpm --filter example-react preview
```

With the example server of [`tracova-go`](https://github.com/tracova/tracova-go) running, "Call the API" gives a trace across both.

The three packages share one version. To release: set it in each `package.json` and in `packages/core/src/client.ts`, then `pnpm -r --filter './packages/*' publish`.
