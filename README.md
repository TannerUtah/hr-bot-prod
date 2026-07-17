# Tanner HR Assistant Bot

A Microsoft Teams bot that answers employee HR questions strictly from Tanner's official
HR documents, always citing the source, and refusing to answer when it is not confident.

## What It Does
Grounded RAG over HR content: hybrid search (vector + keyword + semantic reranker) against a
single Azure AI Search index, a reranker-score confidence gate, and a grounded-only LLM answer
that cites its sources. Below the confidence threshold it refuses and routes the employee to HR.

## Stack
Node/TypeScript, Express, Bot Framework (M365 Agents SDK), Azure AI Search (integrated
vectorization), Azure OpenAI (gpt-5.4 + text-embedding-3-large), Azure Blob Storage.

## Deploy Target
Azure App Service (Web App shared with the brand/marketing bot and the Cornerstone UI data
board; this bot is one of three co-tenants on the instance), provisioned/deployed via the
M365 Agents Toolkit. Teams app published via Teams Admin Center.

## Local Setup
1. `npm install`
2. Populate `env/` and `.localConfigs` (see the design spec in `docs/` for required variables)
3. `npm run dev:teamsfx:playground` for the fast inner loop, or F5 "Debug in Playground"

## Deployment
M365 Agents Toolkit: Provision -> Deploy -> Publish. See `docs/` for the design spec.

## Notes
- v1 uses in-memory conversation state (resets on restart/scale). Durable storage is phase 2.
- SharePoint -> Blob content sync is manual/scripted for v1.
- Model deployment names are configured via environment variables; code never hardcodes a
  model version, so a future model swap is a config change only.
