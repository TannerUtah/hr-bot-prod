# Tanner HR Assistant Bot — Project Status

**Status**: `in-dev`
**Last Deployed**: N/A
**CI/CD**: Not set up
**Stakeholder Visibility**: Internal (HR + employees)

For what it does, stack, deploy target, and local setup, see [README.md](README.md).

## Current Focus
Scaffolding the new codebase from the approved design spec, reusing proven plumbing from the
marketing bot (teams-bot-prod) and rewriting the RAG core.

## Next Action
Scaffold reuse-as-is core: src/adapter.ts, src/index.ts (JWT enabled, logging trimmed).

## Open Issues
- [x] Confirm Azure OpenAI model: gpt-5.4 (2026-03-05) + text-embedding-3-large
- [ ] Deploy gpt-5.4 + text-embedding-3-large (Azure, done by Minho; gpt-4o retired 2026-03-31)
- [ ] Enable JWT auth on /api/messages before production (carried from marketing bot TODO)

## Notes
- Azure resources: NEW (not shared) Azure AI Search + Blob Storage; Azure OpenAI resource
  shared with the marketing bot but needs a new gpt-5.4 deployment. (Hosting/co-tenancy is in
  the README Deploy Target.)
- gpt-5.4 is a reasoning model: no temperature control, higher latency/cost, strong instruction
  following. gpt-5.4-mini is the cost/latency fallback if needed.
