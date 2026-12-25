# Contributing to Artery

Artery is a native download manager written in [Blood](https://github.com/anomalyco/blood) `v0.0.23`.
Contributions from humans and coding agents are equally welcome — the repository ships with an
[`AGENTS.md`](AGENTS.md) contract and a PR autopilot that reviews, labels and (optionally) fixes PRs.

## Quick start

```powershell
# 1. Blood 0.0.23 toolchain (release zip) + LLVM clang (BLOOD_CC)
#    See README.md -> "Build & run" for the exact paths used on Windows.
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

## Where to help (good first issues → deep cuts)

| Area | Files | Ideas |
| --- | --- | --- |
| Engine | `artery/engine.blood` | `If-Range` / ETag validation on resume, per-job speed history, configurable retry policy, HTTP/1.1 keep-alive reuse across segments, proxy support, checksum verification (BLAKE3) after completion |
| Engine tests | `artery/engine_tests.blood` | pure tests for retry classification, range parsing edge cases (`Content-Range: bytes */N`, `416`), state migration |
| UI | `artery/ui_screen.blood`, `artery/ui_theme.blood` | column sorting, multi-select, drag-free reorder, per-row hover tooltips, keyboard navigation in the list, bulk pause/resume |
| Persistence | `artery/engine.blood` (`PersistState`) | schema version field + migrations, crash-safe journaling, export/import of the queue |
| Benchmarks | `artery/bench.blood` | parallel host matrix, CSV output, automated comparison against `curl` |
| Docs | `README.md`, `AGENTS.md` | more screenshots, GIFs, a comparison table vs other download managers |
| Platform | `artery/ui.blood`, `artery/main.blood`, `.github/workflows` | **Linux/macOS packages (coming soon):** Linux builds + tests are green in CI — remaining: `tar.gz` release artifact and a real Wayland/X11 + Vulkan GUI run; macOS is unverified (Metal host build, release artifact, `open -R` check) |
| Packaging | `.github/workflows/release.yml` | winget/scoop manifest, checksum file, zip bundle with README |

If you are not sure where to start, open an issue with the **Feature request** template or comment on
an existing one — the autopilot will label it and help scope it.

## Pull request flow

1. Fork (or branch from `main` if you have write access): `feat/…`, `fix/…`, `docs/…`.
2. Keep one logical change per PR; follow Conventional Commits.
3. Run the checks above. CI (`.github/workflows/ci.yml`) runs the same on `windows-latest`.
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
| `area/engine`, `area/ui`, `area/docs`, `area/ci`, `area/tests` | touched area |
| `automerge` | squash-merge automatically when CI is green |
| `needs-changes` | set when a review requests changes; blocks auto-merge |
| `do-not-merge` | hard block for auto-merge |
| `needs-manual-merge` | auto-merge could not proceed (e.g. workflow-file PR without `AUTOMERGE_TOKEN`) |
| `agent-fix` | an `/agent fix` run pushed commits to this PR |
| `dependencies` | Dependabot / dependency updates |

## Testing expectations

- **Pure tests** (`artery/engine_tests.blood`): no network, no filesystem, deterministic, fast.
  `blood test artery/engine_tests.blood` must pass offline.
- **Headless UI tests** (`artery/ui_tests.blood`): drive `artery.ui_screen` with `ui.Scene` +
  `ui.FakeShell`, assert emitted `artery.model.Command`s and visible text.
- **Live checks** (`bench.exe`, `smoke.exe`): optional, need internet; use them to verify real
  downloads, pause/resume, engine restart and BLAKE3 integrity. Do not put network calls in `blood test`.
- **Visual checks**: `artery.ui_preview.*` entries render PNGs headlessly; inspect the image before
  and after UI changes.

## Cutting a release

1. Make sure `main` is green (`CI` workflow) and `package.blood` version is bumped if needed.
2. Tag and push: `git tag v0.1.1 && git push origin v0.1.1`.
3. `release.yml` builds `artery.exe` on Windows, packages `artery-<version>-windows-x64.zip` with
   `README.md` + `LICENSE` + `CONTRIBUTING.md` + `AGENTS.md`, writes `SHA256SUMS.txt`, and publishes
   the GitHub release with platform notes (Windows available, Linux/macOS coming soon). Verify the
   checksums locally with `Get-FileHash artery.exe -Algorithm SHA256`.

## Security & secrets

- Never commit `OPENAI_API_KEY`, tokens, or `.toolchain/`.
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
