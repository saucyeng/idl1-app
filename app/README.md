# The app

Tauri v2 and React. The interface talks only to `idl1-bridge` commands, through one typed function each in `src/ipc`.

```
npm install
npm run tauri dev     # the app
npx vitest run        # tests
npm run lint          # layer rules
```

`npm run tauri dev` goes through `scripts/tauri.mjs`, which adds `src-tauri/tauri.dev.conf.json`: a different app
identifier, so a development build can't open or delete from your real library.

Where things live: [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md). Rules and generated files:
[../CONTRIBUTING.md](../CONTRIBUTING.md).
