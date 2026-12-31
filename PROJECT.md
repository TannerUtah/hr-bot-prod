# Tanner HR Assistant Bot — Project Status

**Status**: `deployed-not-published`
**Last Deployed**: 2026-09-14 (App Service, verified healthy)
**CI/CD**: Not set up
**Stakeholder Visibility**: Internal (HR + employees)
**Branch**: `main`

For what it does, stack, deploy target, and local setup, see [README.md](README.md).
For decisions made during implementation, see
[docs/technical-specs/Implementation-Decisions.md](docs/technical-specs/Implementation-Decisions.md).

## Current Focus
Backend is live and the RAG core passes 52/52 retrieval, citation, and refusal tests against
the real index. Not yet available to employees: the Teams app package has been built but not
uploaded to Teams Admin Center.

## Next Action
1. Upload `appPackage/build/appPackage.dev.zip` in Teams Admin Center
2. Pilot with a few people, then switch the semantic plan to standard before firm-wide rollout

## Open Issues
- [x] Confirm Azure OpenAI model: **gpt-5** (2025-08-07), not gpt-5.4
- [x] Deploy gpt-5 + text-embedding-3-large
- [x] Enable JWT auth on /api/messages (verified rejecting untokened requests in Azure)
- [x] Entra app registration + client secret (blocker cleared 2026-08-28)
- [x] Azure Bot resource + Teams channel
- [x] Ingestion: 51 pages, 79 chunks indexed
- [x] Test harness: 52/52 passing
- [x] Deploy app + Web App application settings
- [x] User recognition (no Graph permissions needed)
- [ ] Upload the Teams app package (manual, Teams Admin Center)
- [x] Teams scope: personal only
- [ ] Switch tannerbotdevsrch semantic ranking to the standard plan before rollout
- [ ] Add thumbs up/down buttons to answers: `handleFeedback` saves ratings, but nothing sends the buttons
- [ ] Decide feedback privacy posture (storing employee questions verbatim)
- [ ] Tune chunk size / overlap (still unmeasured defaults)
- [ ] HR hub routing for task questions (proposed, needs tile URLs)

## Notes
- Azure: dedicated storage (`tannerhrbotstrg`), bot, and web app; SHARED AI Search
  (`tannerbotdevsrch`), App Service Plan, and OpenAI resource.
- The handbook is a text PDF, not scanned. No OCR. 55 pages, 84 sections, 51 indexed.
- gpt-5 is a reasoning model: no temperature/top_p/penalties; use max_completion_tokens
  and reasoning_effort.
- No Bicep, so Web App application settings are maintained by hand. A new env var in
  config.ts must also be added there or the app fails to start in Azure.
