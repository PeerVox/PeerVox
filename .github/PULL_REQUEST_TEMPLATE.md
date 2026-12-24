<!-- Thanks for contributing. Keep one logical change per pull request.
     Open it as a draft, and mark it ready only once "Tested by hand" is complete. -->

## What this changes

<!-- A short summary of the change and the problem it solves. Link the issue it addresses. -->

Closes #

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor or cleanup
- [ ] Documentation
- [ ] Other

## Checklist

- [ ] `pnpm build` succeeds (shared types, server, and web all build)
- [ ] `pnpm dev` starts the server and web client without errors
- [ ] Tests pass where applicable (`pnpm test`)
- [ ] I updated the relevant `docs/systems/` spec if this changed schema, API routes, WebSocket events, the federation protocol, permissions, or the design system
- [ ] If this is an architectural change (new convention, dependency, schema, protocol,
      preload bridge, or more than two subsystems), it links the approved design proposal:
      #
- [ ] I reviewed the full diff after the last commit (with an agent, if one wrote it) and fixed what I found
- [ ] This change resolves the correct federated identity where it compares IDs, checks permissions, or talks to remote servers (no assumption of a single global user ID)
- [ ] I have the right to contribute this code, and I license it under the project's [AGPL-3.0](../LICENSE)

## Tested by hand

<!-- Tick only what you ran yourself: unit tests and CI do not count. Delete the lines that do
     not apply. If one that applies is not done, keep the pull request in draft and say so. -->

- [ ] I used the changed feature in the running app
- [ ] I attached evidence (screenshot, recording, or terminal output) if this affects packaging, installation, or the UI
- [ ] Updating an existing install keeps its data, settings and sessions (if this changes the database or anything stored)

Desktop app (delete if this cannot affect it). On each OS, with the packaged app: install,
sign in, use the change, restart, then update from the previous release.

- [ ] macOS (version: )
- [ ] Windows (version: )
- [ ] Linux (distribution and desktop environment: )

## Notes for reviewers

<!-- Anything that helps review: screenshots for UI, migration notes, edge cases, follow-ups. -->
