# Contributing to Artery

Artery is a native download manager written in [Blood](https://github.com/anomalyco/blood) `v0.0.23`.
Contributions from humans and coding agents are equally welcome — the repository ships with an
[`AGENTS.md`](AGENTS.md) contract and a PR autopilot that reviews, labels and (optionally) fixes PRs.

## Quick start

```powershell
# 1. Blood v0.0.23 toolchain (release zip) + LLVM clang (BLOOD_CC)
$env:PATH = "<blood>\bin;<llvm>\bin;$env:PATH"
$env:BLOOD_CC = "<llvm>\bin\clang.exe"

# 2. Verify everything before you touch code
blood pkg lock
blood check artery/main.blood
blood test artery/engine_tests.blood
blood test artery/ui_tests.blood
blood build artery.main -o artery.exe
.\artery.exe --headless-render ci-shot.png --frames 12
```

If you are an AI agent, read [`AGENTS.md`](AGENTS.md) first: it contains the architecture map, the
Blood v0.0.23 language gotchas we hit, and the definition of done.

## Build, test and run

### Entry points

| Entry | Purpose |
| --- | --- |
| `artery.main` | The app (engine + desktop UI) |
| `artery.bench.main` | Engine CLI: `bench.exe <url> [conns] [dir] [plain\|pause\|restart] [pause_ms] [speed_kbps]` |
| `artery.smoke.main` | Headless end-to-end: UI state machine → `Command.Add` → engine → completed row + toast |
| `artery.ui_preview.main` (+ `.empty`, `.dialog`, `.dialog_empty`, `.settings`, `.light`, `.detail`, `.toast`) | UI previews with rich demo data (headless PNG renders) |

Headless render of any UI entry:

```powershell
blood build artery.ui_preview.main -o preview.exe
.\preview.exe --headless-render preview.png --frames 8
```

### Building on Linux

The `linux` job in `.github/workflows/ci.yml` runs exactly this on `ubuntu-latest`. Blood 0.0.23's
clang invocation passes `-fno-gnu-inline-asm`, but `pkg/ui`'s Linux host uses `__asm__` for its
`.deplibs` section, so wrap clang in `BLOOD_CC` to strip that flag. Blood's Linux tarball extracts
`blood`/`blood-dev` at the archive root (no `bin/` directory). The Vulkan renderer needs
`wgpu-native` v29 headers and `libwgpu_native.so` in `/usr/local` (the `linux` CI job installs the
`wgpu-linux-x86_64-release.zip` release asset there); without them the build still compiles and
passes headless tests, but `--headless-render` and windows cannot render.

```sh
sudo apt-get install -y clang unzip patchelf libwayland-dev libxkbcommon-dev libx11-dev libxcb1-dev \
  libxcb-randr0-dev libharfbuzz-dev libfreetype-dev libfontconfig1-dev libdbus-1-dev libvulkan-dev
curl -sSL -o /tmp/wgpu-native.zip https://github.com/gfx-rs/wgpu-native/releases/download/v29.0.1.1/wgpu-linux-x86_64-release.zip
sudo unzip -q -o /tmp/wgpu-native.zip -d /usr/local && sudo ldconfig
curl -sSL https://github.com/anomalyco/blood/releases/download/v0.0.23/blood-0.0.23-linux-x86_64.tar.gz \
  | tar -xz -C /tmp/blood && export PATH="/tmp/blood:$PATH"
cat > /tmp/blood-cc <<'SH'
#!/bin/sh
i=1; n=$#
while [ $i -le $n ]; do a=$1; shift; [ "$a" != "-fno-gnu-inline-asm" ] && set -- "$@" "$a"; i=$((i+1)); done
exec clang "$@"
SH
chmod +x /tmp/blood-cc && export BLOOD_CC=/tmp/blood-cc
blood pkg lock && blood test artery/engine_tests.blood && blood build artery.main -o artery-linux
xvfb-run -a ./artery-linux --headless-render ci-shot-linux.png --frames 8
```

The release tarball rewrites the binary's rpath to `$ORIGIN:/usr/local/lib` with `patchelf` and
bundles `libwgpu_native.so` next to `artery`.

### Building on macOS

The `macos` job in `.github/workflows/ci.yml` runs on `macos-latest` (Apple Silicon): installs
`blood-0.0.23-macos-arm64.tar.gz`, sets `BLOOD_CC` to `xcrun --find clang`, then runs `pkg lock`,
the tests, `check`, `blood build artery.main -o artery-macos` and a Metal headless render. No extra
native dependencies are needed.

### Live checks (need internet; not part of CI)

```powershell
blood build artery.bench.main -o bench.exe
.\bench.exe https://mirrors.edge.kernel.org/pub/linux/kernel/v6.x/linux-6.11.tar.xz 16
.\bench.exe <url> 8 .bench-out pause 2500     # pause/resume; prints BLAKE3
.\bench.exe <url> 8 .bench-out restart 2500   # pause -> engine restart -> resume
.\bench.exe <url> 8 .bench-out plain 1500 2000  # global speed limit: 2000 KB/s
blood build artery.smoke.main -o smoke.exe
.\smoke.exe https://proof.ovh.net/files/10Mb.dat 4
```

Results of the last full run are in [`docs/BENCHMARKS.md`](docs/BENCHMARKS.md).

## Native integration

`artery/sys.blood` wraps the native desktop-integration FFI declared in `package.blood`
(`blood_artery_*`, implemented in `native/sys_win.c`, `native/sys_mac.m` and `native/sys_linux.c`):

| Symbol | Purpose |
| --- | --- |
| `blood_artery_open_file` | Open a file with the OS default application |
| `blood_artery_reveal_file` | Reveal a file in Explorer / Finder / xdg-open |
| `blood_artery_open_url` | Open a URL in the default browser |
| `blood_artery_clipboard_text` | Read the clipboard into a caller buffer (UTF-8 byte length) |
| `blood_artery_shutdown_pc` | Power off (Windows enables `SE_SHUTDOWN_NAME` first) |
| `blood_artery_register_protocol` | Register the `artery://` protocol handler |
| `blood_artery_hash_file` | Stream a file through SHA-256/SHA-512/SHA-1/MD5 in 64 KiB chunks (`native/hash.c`) |
| `blood_artery_free_space` | Free bytes available on the volume containing a path (`u64`, 0 on error) |
| `blood_artery_set_registry_string` | Set a `REG_SZ` under `HKCU` (Windows; native-messaging host registration) |
| `blood_artery_delete_registry_key` | Delete a key under `HKCU` (Windows; native-host uninstall) |
| `blood_artery_spawn_detached` | Launch the Artery executable detached from the caller (`CreateProcessW` / `fork`+`execv`) |

The browser native-messaging host (`artery/native_host.blood`) builds on these: `--install-native-host`
writes the `com.artery.host` manifests (`allowed_origins` pinned to the extension's fixed ID
derived from `manifest.json`'s `key`) and registers them (registry on Windows, `NativeMessagingHosts`
folders on Linux/macOS); `--native-host` speaks Chrome's 4-byte little-endian length + JSON stdio
framing and launches Artery on `{"type":"launch"}`. The pure helpers (`encode_native_message`,
`decode_native_message`, manifest builders, path/registry-key lists, `extension_id_from_hex`) are
covered by `artery/engine_tests.blood`. To regenerate the extension key pair: `openssl genrsa 2048`,
`openssl rsa -pubout -outform DER | base64 -w0` → `manifest.json` `key`; the extension ID is the
first 32 hex chars of SHA-256 of that DER, mapped `0-9a-f` → `a-p`.

ABI conventions: strings are passed as UTF-8 `(const uint8_t* ptr, size_t len)` (Blood coerces
`str` to `[u8]` for the extern service); booleans return `i32` (`0`/`1`); `clipboard_text` writes
UTF-8 into the caller's buffer and returns the byte length (`0` empty, `<0` error). The Blood wrapper
copies that buffer into an owned `str`, so no native pointer is returned or freed across the ABI.
`hash_file(algo: i32, path, out, out_cap) -> i32` uses the same buffer pattern: algo `0..3` =
SHA-256/SHA-512/SHA-1/MD5, `out_cap >= 129`, lowercase hex + NUL, returns hex length or `< 0`.
`free_space(path) -> u64` returns free bytes (0 when no ancestor resolves).

Behaviour is best effort: Linux shells out to `xdg-open`, `xclip`/`xsel`/`wl-paste`, `systemctl
poweroff`/`shutdown`, and `xdg-mime`; macOS uses `NSWorkspace`/`NSPasteboard` and `osascript`, and
`register_protocol` returns `false` there because it needs an app bundle. To add a platform stub,
implement the same symbols in a new `native/sys_<platform>.c` (C only, no C++), add it to the
matching `Link` `c_sources` (and any system `libs`/`frameworks`) in `package.blood`, and have the
function return `0`/`-1` (failure) safely. Verify with `blood test artery/sys_tests.blood`,
`blood build artery.sys_smoke.main -o sys_smoke.exe` and `.\sys_smoke.exe`.

## Where to help

| Area | Files | Ideas |
| --- | --- | --- |
| Engine | `artery/engine.blood` | `If-Range` / ETag validation on resume, per-job speed history, configurable retry policy, HTTP/1.1 keep-alive reuse across segments, proxy support, checksum verification (BLAKE3) after completion |
| Queue & throughput | `artery/engine.blood`, `artery/cli.blood`, `artery/model.blood` | queue priorities and reordering, per-job speed limits, CLI pause/resume/status commands, wiring `clipboard_watch` and `shutdown_when_done` into the UI |
| Engine tests | `artery/engine_tests.blood` | pure tests for retry classification, range parsing edge cases (`Content-Range: bytes */N`, `416`), state migration |
| Browser integration | `artery/api.blood`, `artery/pairing.blood`, `browser-extension/`, `tools/` | site-specific helpers on the loopback API, clipboard URL watching, native-messaging fallback, more transfer-site helpers like `tools/rakuten-drive.mjs` and the Blood Browser resolver `tools/blood-resolve.mjs` |
| Diagnostics | `artery/log.blood`, `artery/main.blood` (`--doctor`, `--logs`) | log export, per-job log filtering, more `--doctor` checks (disk space, permissions, port conflicts) |
| Transfer adapters | `artery/rakuten.blood`, `artery/engine.blood` | more host adapters (Mega/Google Drive/OneDrive style links), catalog picker UI on top of `Snapshot.link_catalog`, parallel `/view` prefetch |
| UI | `artery/ui_screen.blood`, `artery/ui_theme.blood` | column sorting, multi-select, per-row hover tooltips, keyboard navigation in the list, bulk pause/resume |
| Persistence | `artery/engine.blood` (`PersistState`) | schema version field + migrations, crash-safe journaling, export/import of the queue |
| Platform | `artery/ui.blood`, `artery/main.blood`, `.github/workflows` | interactive GUI runs on real Wayland/X11 + Metal desktops, a macOS `.app` bundle with `artery://` registration, Linux arm64 packages, `open -R` check on macOS |
| Benchmarks | `artery/bench.blood` | parallel host matrix, CSV output, automated comparison against `curl` |
| Docs | `README.md`, `AGENTS.md`, `docs/` | screenshots/GIFs; keep `docs/API.md`, `docs/CLI.md`, `docs/BROWSER.md`, `docs/HLS.md` and `docs/ENGINE.md` in sync with behavior |
| Packaging | `.github/workflows/release.yml` | winget/scoop/Homebrew manifests, installer and code signing |

If you are not sure where to start, open an issue with the **Feature request** template or comment on
an existing one — the autopilot will label it and help scope it.

## Pull request flow

1. Fork (or branch from `main` if you have write access): `feat/…`, `fix/…`, `docs/…`.
2. Keep one logical change per PR; follow Conventional Commits.
3. Run the checks above. CI (`.github/workflows/ci.yml`) runs them on `windows-latest`,
   `ubuntu-latest` and `macos-latest` (including a headless UI render on each platform).
4. Open the PR using the template. The autopilot will:
   - label it (`size/*`, `area/*`), welcome first-time contributors;
   - post an AI review when the `OPENAI_API_KEY` secret is configured;
   - answer maintainer commands in comments: `/agent review`, `/agent explain`, `/agent tests`,
     `/agent fix`, `/agent <instruction>`;
   - squash-merge automatically once CI is green and the PR is approved/owner-authored (or labeled
     `automerge`), deleting the branch.
5. If you disagree with an agent review, say so in a comment — the agent's output is advisory; the
   maintainer has the final call.

### Labels

| Label | Meaning |
| --- | --- |
| `size/S` … `size/XL` | diff size (set by autopilot) |
| `area/engine`, `area/ui`, `area/docs`, `area/ci`, `area/tests`, `area/core` | touched area |
| `automerge` | squash-merge automatically when CI is green |
| `needs-changes` | set when a review requests changes; blocks auto-merge |
| `do-not-merge` | hard block for auto-merge |
| `needs-manual-merge` | auto-merge could not proceed (e.g. workflow-file PR without `AUTOMERGE_TOKEN`) |
| `agent-fix` | an `/agent fix` run pushed commits to this PR |
| `dependencies` | Dependabot / dependency updates |

## Testing expectations

- **Pure tests** (`artery/engine_tests.blood`): no network, no filesystem, deterministic, fast.
  `blood test artery/engine_tests.blood` must pass offline on Windows, Linux and macOS (CI).
- **Headless UI tests** (`artery/ui_tests.blood`): drive `artery.ui_screen` with `ui.Scene` +
  `ui.FakeShell`, assert emitted `artery.model.Command`s and visible text.
- **Live checks** (`bench.exe`, `smoke.exe`): optional, need internet; use them to verify real
  downloads, pause/resume, engine restart and BLAKE3 integrity. Do not put network calls in `blood test`.
- **Visual checks**: `artery.ui_preview.*` entries render PNGs headlessly; inspect the image before
  and after UI changes.

## PR automation: workflows & secrets

No third-party app or paid bot is required — everything is in `.github/workflows/`:

| Workflow | Trigger | What it does |
| --- | --- | --- |
| `ci.yml` | push to `main`, every PR, manual | Windows, Linux and macOS jobs: Blood 0.0.23 + clang → `pkg lock`, engine tests, sys tests, UI tests, type-check, build, headless render, artifacts. The Linux job installs `wgpu-native` v29 so the Vulkan renderer is compiled and exercised under Xvfb + lavapipe |
| `pr-autopilot.yml` | `pull_request_target`, review submitted | Path/size labels, one-time welcome comment for newcomers, marks owner PRs `automerge`; `changes_requested` review adds `needs-changes` (blocks auto-merge), `approved` clears it |
| `ai-review.yml` | PR opened/synchronized, manual | Runs an AI reviewer (OpenAI Codex Action, read-only sandbox, `AGENTS.md` as contract), posts/updates one review comment with a verdict, sets/clears `needs-changes` |
| `agent-commands.yml` | PR comment `/agent …` (owner/collaborator) | `/agent review`, `/agent explain`, `/agent tests` (installs Blood on Linux and runs the checks), `/agent fix` (edits the PR branch, verifies, commits and pushes), or any custom read-only instruction |
| `automerge.yml` | CI completion, `/merge` comment | Squash-merges green PRs that are owner-authored or labeled `automerge`, with no `needs-changes` / `do-not-merge` labels and not drafts; deletes the branch and comments; `/merge` by a maintainer clears blockers and queues the merge |
| `release.yml` | tag `v*`, manual (`tag` input) | Builds on Windows, Linux and macOS in parallel: `artery-<version>-windows-x64.zip`, `artery-<version>-linux-x64.tar.gz` (bundles `libwgpu_native.so`), `artery-<version>-macos-arm64.tar.gz`, standalone binaries, `SHA256SUMS.txt`; publishes or updates the GitHub release with platform notes |
| `dependabot.yml` | weekly | Updates GitHub Actions versions |

The agent loop: a PR gets an AI review → `REQUEST_CHANGES` adds `needs-changes` → a maintainer
comments `/agent fix` → the agent edits, runs the Blood checks, pushes a commit → CI and the review
re-run → `APPROVE` clears the label → `automerge` merges when CI is green.

Secrets:

- **`OPENAI_API_KEY`** — enables the AI review (`ai-review.yml`) and `/agent` commands. Without it,
  CI, triage, labels and `/merge` still work; `/agent` replies that the agent is not configured.
  The reviewer is the official `openai/codex-action@v1`; swap in another agent action in
  `ai-review.yml` / `agent-commands.yml` if you prefer.
- **`AUTOMERGE_TOKEN`** (optional) — a fine-grained PAT with **Contents**, **Pull requests** and
  **Workflows** write access. `GITHUB_TOKEN` cannot merge a PR that modifies `.github/workflows/*`
  (GitHub App restriction); without the token the automerge job comments the reason and adds
  `needs-manual-merge`. Dependabot PRs can also be merged with `@dependabot merge`.

> **Note for forks:** since December 2026 GitHub blocks `pull_request_target` in public repositories
> by default, which makes `pr-autopilot.yml` fail at startup with `startup_failure`. This repository
> has a repository Actions policy allowing the event (Settings → Actions → Policies, or
> `POST /repos/{owner}/{repo}/actions/policies` with a `restrict_action_events` rule that includes
> `pull_request_target`). The triage job never checks out or executes PR code — it only reads PR
> metadata through the API. If you fork Artery and do not want that policy, switch the triage
> trigger to `workflow_run` on `CI` or drop the workflow; nothing else depends on it.

## Cutting a release

1. Make sure `main` is green (`CI` workflow) and `package.blood` version is bumped if needed.
2. Tag and push: `git tag v0.1.1 && git push origin v0.1.1`.
3. `release.yml` builds on Windows, Linux and macOS, packages
   `artery-<version>-windows-x64.zip`, `artery-<version>-linux-x64.tar.gz` (with
   `libwgpu_native.so`) and `artery-<version>-macos-arm64.tar.gz`, each including `README.md` +
   `LICENSE` + `CONTRIBUTING.md` + `AGENTS.md`, writes `SHA256SUMS.txt`, and publishes the GitHub
   release with platform notes. To add packages to an existing release, run the workflow manually
   with its `tag` input (`gh workflow run release.yml -f tag=v0.4.0`); it rebuilds every asset and
   uploads with `--clobber`. Verify checksums with `Get-FileHash artery.exe -Algorithm SHA256` or
   `sha256sum -c SHA256SUMS.txt`.

## Security & secrets

- Never commit `OPENAI_API_KEY`, `AUTOMERGE_TOKEN`, tokens, or `.toolchain/`.
- The AI agent runs in a read-only sandbox for reviews/explanations; `/agent fix` runs with write
  access only for maintainers/collaborators on the PR branch and pushes commits authored by the bot.
- Workflows use the least privilege: `pull_request_target` jobs only label/comment (they never check
  out or execute PR code); the agent jobs use `pull_request`/`issue_comment` with explicit permissions.

## License

Artery is released under the [MIT + No Capture License (MITNC-1.1)](LICENSE) — MIT-style permissive
terms for everyone except Anthropic, PBC and other Excluded Parties, with text/data-mining rights
reserved (`https://github.com/the-shop/mitnc`). It is a source-available license, not OSI open source.
By contributing you agree that your contributions are licensed under the same terms, and that the
copyright notice, the SPDX identifier and the full license text are kept in every copy or substantial
portion of the Work.
