## What & why

<!-- One or two sentences: what changes and what problem it solves. Link the issue: Fixes #123 -->

## Changes

<!-- Bullet list of the important changes (files/areas). -->

## How it was verified

<!-- Paste the commands you ran and their results. CI runs the same on Windows. -->

- [ ] `blood check artery/main.blood`
- [ ] `blood test artery/engine_tests.blood`
- [ ] `blood test artery/ui_tests.blood`
- [ ] `blood build artery.main -o artery.exe`
- [ ] `.\artery.exe --headless-render ci-shot.png --frames 12` (attach the PNG if UI changed)
- [ ] New behavior is covered by a test (pure or headless) — or explained below why not

## Checklist

- [ ] Read `AGENTS.md` (architecture rules, Blood v0.0.23 gotchas, definition of done)
- [ ] One logical change; Conventional Commit title (`feat(engine): …`, `fix(ui): …`, `docs: …`)
- [ ] `README.md` / `AGENTS.md` updated if user-visible behavior, commands or contracts changed
- [ ] No binaries, `.toolchain/`, secrets, or unrelated formatting churn
- [ ] License: contributions are under MITNC-1.1 (`LICENSE`); no copyright/SPDX lines removed

## Notes for the agent

<!-- Optional: /agent review | /agent explain | /agent tests | /agent fix | /agent <instruction> (maintainers) -->
