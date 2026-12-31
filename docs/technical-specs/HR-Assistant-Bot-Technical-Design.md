# Tanner HR Assistant Bot — Design (v1)

> **Note (2026-09-14):** This is the approved design of record and is kept unedited.
> Several decisions changed during implementation (chat model, search sharing, ingestion
> approach). For what is actually built, see
> [Implementation-Decisions.md](Implementation-Decisions.md).

**Date:** 2026-07-10
**Status:** Approved design, pending implementation plan
**Author:** Minho Cotache (with Claude)

## Purpose

A Microsoft Teams bot that answers employee HR questions (policies, benefits, procedures)
**strictly from Tanner's official HR documents**, always citing the source, and refusing to
answer when it is not confident. The bot must never contradict the employee handbook.

The existing marketing bot (`teams-bot-prod`) is used as a **reference/template** for proven
Teams plumbing. The HR bot is a **new, separate codebase** in its own directory
(`hr-bot-prod`), with its own Teams app, Azure resources, and git repo. The marketing bot
is not modified.

In Microsoft toolkit terms this is a **Custom Engine Agent** (own LLM + own orchestration),
not a Declarative Agent.

## Scope

### In scope (v1)
- General policy Q&A (PTO, benefits, holidays, conduct, expenses)
- Procedural how-to (how to enroll, how to request leave, etc.)
- Source citations on every answered response (document title + link)
- Refuse + route to HR when retrieval confidence is low
- Conversation follow-ups (context/history)
- Thumbs up/down feedback

### Out of scope (deferred to phase 2)
- Per-employee personal data (PTO balances, salary) — needs HR system of record
  (Workday/ADP/etc.) integration plus per-user access control and audit logging
- Automated SharePoint -> Blob sync — manual/scripted for v1
- Document-level permission trimming — all v1 content is company-wide, non-sensitive
- Durable conversation storage (v1 uses in-memory state)

## Architecture

Two pipelines: offline ingestion and online query.

### A. Ingestion (offline, run when HR content changes)

```
PDFs (from links)  ─┐
                    ├─> Blob Storage container ─> Azure Blob Indexer ─> skillset
SharePoint pages ───┘   (manual/scripted drop)     (GA)              (Text Split + AzureOpenAI embeddings)
                                                                              │
                                                                              v
                                                                    hr-content-index
                                                              (chunks + vectors + source metadata)
```

- Uses the **GA Azure Blob indexer** with **integrated vectorization** (GA): built-in
  chunking (Text Split skill) + embeddings (AzureOpenAIEmbedding skill).
- Each chunk stores **source document title and URL** as metadata. This powers citations.
- The **native SharePoint indexer is preview-only** (no CA support, fragile incremental
  indexing, no GA date) and is deliberately avoided. Microsoft's own recommended production
  pattern is to land SharePoint content in Blob Storage first, which is what v1 does.

### B. Query (online, per Teams message)

```
User (Teams) ─> Express server ─> Bot Framework adapter ─> Agent
   ─> hybrid search on hr-content-index (vector + keyword, semantic reranker)
   ─> confidence check (reranker score threshold)
        ├─ below threshold ─> "I don't have that, contact HR at <channel>"  (NO LLM guess)
        └─ above threshold ─> GPT-4o answers ONLY from retrieved chunks + appends source links
```

### Key design decisions
- **Single vectorized index, not seven.** The marketing bot used multiple indexes because its
  content was pre-categorized into curated fields. HR documents are unstructured; one chunked
  index with hybrid search is simpler and retrieves better across mixed content.
- **Hybrid search + semantic reranker**, not keyword-only. Better recall on natural-language
  HR questions.
- **Semantic reranker score is the confidence gate** — the primary guardrail against wrong
  answers. Below threshold -> refuse.
- **Grounded-only system prompt** — the LLM may use only retrieved chunks, must cite them, and
  must say "I don't know" if the chunks do not contain the answer. This prevents handbook
  contradiction.

## Components (new codebase layout)

```
hr-bot-prod/
├── src/
│   ├── index.ts          [reuse] Express server + endpoints; JWT enabled; logging trimmed
│   ├── adapter.ts        [reuse] Bot Framework CloudAdapter (as-is)
│   ├── config.ts         [adapt] drop marketing indexes; add blob container, embedding, search config
│   ├── userProfile.ts    [adapt] Graph profile; rewrite greeting for HR
│   ├── feedbackService.ts[reuse] thumbs up/down to blob CSV (as-is)
│   ├── agent.ts          [rewrite] HR orchestration: intent, retrieve, confidence gate, answer+cite
│   ├── searchService.ts  [rewrite] single-index hybrid search (vector + keyword + semantic reranker)
│   └── ingest.ts         [new]     script: push PDFs/exported pages to Blob, (re)run indexer
├── infra/azure.bicep     [adapt] App Service + Blob + Azure AI Search + OpenAI (embeddings + gpt-4o)
├── appPackage/           [adapt] new manifest, name, icons
├── m365agents.*.yml      [adapt] app name, resource wiring; keep full toolkit workflow
└── tests/                [new]    retrieval + citation + refusal test harness
```

### Reuse assessment (from codebase review)
- **Strong reuse (copy ~as-is):** `adapter.ts`, `feedbackService.ts`, and most of `index.ts`
  and `config.ts`. Clean, generic, no marketing coupling.
- **Adapt:** `userProfile.ts` (greeting is marketing-specific), `config.ts` (index names).
- **Drop entirely:** the 1,900-line marketing `agent.ts`, 7-index `searchService.ts`, and
  `manage_indexes.ts`. Rewritten fresh for RAG.

### Known issues to fix on the way in (carried as required tasks)
1. **Enable JWT auth on `/api/messages`** before production (currently a disabled TODO in the
   marketing bot's `index.ts`).
2. **In-memory conversation state** (`MemoryStorage`) resets on App Service restart/scale.
   Acceptable for v1 single-instance; note for phase 2 (Blob/Cosmos storage).
3. **Add a retrieval/citation/refusal test harness** — the marketing bot had no tests; the HR
   bot's correctness requirement makes this mandatory in v1.
4. **Trim verbose env-var console logging** when copying `index.ts`.

## Toolkit workflow

The M365 Agents Toolkit is used fully, exactly as the marketing bot uses it:
- **Provision** — `arm/deploy` of `infra/azure.bicep` + Teams app registration.
- **Deploy** — `npm install` -> `build` -> `azureAppService/zipDeploy`.
- **Publish** — submit to Teams Admin Center.
- **Local debug** — F5 "Debug in Playground" (fast inner loop) and "Debug in Teams".

Copying the marketing bot's `m365agents.*.yml`, `infra/`, and `appPackage/` gives a filled-in,
proven recipe; we adjust app name, resources, manifest, and env IDs for HR. The toolkit
scaffolder menu is not needed because copying already yields a toolkit-managed project.

## Error handling & guardrails

- **Confidence gate:** reranker score below threshold -> refuse + route to HR. No LLM guess.
- **Grounded-only prompt:** answer only from retrieved chunks; cite; say "I don't know" if
  chunks lack the answer.
- **Citations:** every answered response appends source doc title + link from chunk metadata.
- **Infra failures:** search/OpenAI errors degrade to a safe "try again / contact HR" message
  via the adapter's `onTurnError`.
- **Security:** JWT auth enabled on `/api/messages` before production.

## Testing

A retrieval/citation/refusal test harness:
- A set of known HR questions with expected source documents.
- Assert: (1) correct chunks retrieved, (2) citations present in answered responses,
  (3) out-of-scope / low-confidence questions get refused (not answered).

This is the verification backbone for the "must match the handbook" requirement.

## Open questions for phase 2
- Automate SharePoint -> Blob sync (Logic App or Graph job on a schedule).
- Per-employee data via HR system of record + per-user access control + audit logging.
- Durable conversation state.
- Document-level ACL trimming if sensitive content is later added.
