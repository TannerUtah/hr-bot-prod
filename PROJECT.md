# Tanner HR Assistant Bot

**Status**: `in-dev`
**Stack**: Node/TS + Express + M365 Agents SDK + Azure AI Search + Azure OpenAI + Blob Storage
**Deploy Target**: Azure App Service (Web App on shared Plan) via M365 Agents Toolkit
**Last Deployed**: N/A
**CI/CD**: Not set up
**Stakeholder Visibility**: Internal (HR + employees)

## What It Does
Teams bot answering HR policy/procedure questions strictly from official HR documents, with
citations and a confidence gate that refuses + routes to HR when unsure. Must never contradict
the employee handbook.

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
- Azure resources: App Service Plan shared with marketing bot; NEW Azure AI Search + Storage;
  Azure OpenAI resource shared but needs new gpt-5.4 deployment.
- The App Service (Web App) hosting this bot also hosts the brand/marketing bot and the
  Cornerstone UI data board. This bot is one of three co-tenants on that Web App, not the sole
  app; account for all three when restarting, scaling, or deploying (shared instance = shared
  blast radius).
- gpt-5.4 is a reasoning model: no temperature control, higher latency/cost, strong instruction
  following. gpt-5.4-mini is the cost/latency fallback if needed.
- Model deployment names live in config (env vars); code never hardcodes model versions.
