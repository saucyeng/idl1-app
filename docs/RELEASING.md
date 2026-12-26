# Releasing

## A tagged release

The version is `version` in `app/src-tauri/tauri.conf.json`. Bump it, rename `Unreleased` in `CHANGELOG.md` to
`## [x.y.z]`, commit, then:

```
git tag v0.1.0-beta.4
git push origin v0.1.0-beta.4
```

`release.yml` fails if the tag is not `v` plus that version. It builds every platform in parallel and publishes one
GitHub Release, at once and not as a draft. A tag containing `-` is a prerelease. The release page is a download table
and the version's changelog section (`.github/scripts/extract-changelog.sh`; `Unreleased` when the version has none).

Running the workflow by hand is a dry run: it builds everything and publishes nothing.

## Nightly

Every push to `main` that changes more than docs builds the same files and, once CI passes for that commit, publishes
them on one moving prerelease, tag `nightly`. The names never change:

- page: `https://github.com/saucyeng/idl1-app/releases/tag/nightly`
- APK: `https://github.com/saucyeng/idl1-app/releases/download/nightly/idl1-app-nightly-arm64.apk`

The APK appears first and the desktop files follow. The release title carries the build number and commit. A newer push
cancels the build still running.

## Files

- **Android:** `idl1-app-v<version>-arm64.apk`, signed.
- **Windows:** `…-windows-x64-setup.exe` (NSIS). There is no MSI, which only takes numeric versions. It is not
  code-signed: "More info", then "Run anyway".
- **Linux:** `…-x86_64.AppImage` (`chmod +x` and run) and `…-amd64.deb` (needs `libwebkit2gtk-4.1-0`).

Each has a `.sha256` beside it.

## Channels

| Channel | Built from | Its newest is |
|---|---|---|
| stable | a `vX.Y.Z` tag | the newest `vX.Y.Z` release |
| beta | a `vX.Y.Z-<pre>` tag | the newest version tag, prerelease or not |
| nightly | every push to `main` | the moving release |

A build checks its own channel 5 s after launch; a local build has no channel and never checks. Settings ▸ About can
pick another channel, which always offers that channel's latest, older or not. An older version may fail to open data a
newer one wrote.

**Desktop nightly and stable builds update themselves:** they read their channel's `latest.json` at launch and every
4 h, download in the background and offer a restart. On Windows the installer runs; on Ubuntu the system asks for a
password; an AppImage is replaced in place. Beta builds, Android and channel switches get a download link instead.

So that a nightly counts as newer, the workflow gives it a rising version: `0.1.0-beta.3` becomes
`0.1.0-beta.3.nightly.<run>`, and `0.2.0` becomes `0.2.0-nightly.<run>`. For about ten minutes after a push the nightly
release has no desktop files; a check then fails quietly and the next one works.

## Android signing

Every APK has the **same** `versionCode`, `ANDROID_VERSION_CODE` in `release.yml` (100000), so any build installs over
any other. **Never lower it,** or every installed copy refuses the next build.

The key is on the lead's machine at `~/.android/idl1-release.jks`, its alias and password in
`~/.android/idl1-release.txt`. `release.yml` reads four repository secrets: `ANDROID_KEYSTORE_B64`
(`base64 -w0 idl1-release.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD` (the same password) and
`ANDROID_KEY_ALIAS` (`idl1`). A local build without them is unsigned.

**Back the key up.** Without it no release can update an installed copy: every user would have to uninstall first.

## Updater signing

- **Private key:** `~/.tauri/idl1-updater.key` on the lead's machine, with no password. **Back it up:** if it is lost,
  every installed copy refuses updates and has to be reinstalled by hand once.
- **Public key:** `plugins.updater.pubkey` in `app/src-tauri/tauri.conf.json`.
- **Secret:** `gh secret set TAURI_SIGNING_PRIVATE_KEY -R saucyeng/idl1-app < ~/.tauri/idl1-updater.key`

With the secret set, each installer gets a `.sig` and `.github/scripts/updater-manifest.sh` writes `latest.json`.
Without it the build passes with a warning and nothing updates in place. A development build never uses the updater.
