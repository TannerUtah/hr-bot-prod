# Azure Environment Guide — HR Assistant Bot

**Purpose:** what every Azure resource in this project does, how they connect, and which
commands touch which. Written to be read start to finish once, then used as a lookup.

**Audience:** you, six months from now, or whoever picks this up next.

---

## 1. The one-paragraph version

An employee types a question in Teams. Teams sends it to an **Azure Bot** resource, which
forwards it to a **Web App** running our Node code. The code asks **Azure AI Search** for the
handbook passages most relevant to the question, checks a confidence score, and if confident
sends those passages plus the question to **Azure OpenAI**, which writes an answer using only
that text. The answer goes back through the same path. **Blob Storage** holds the handbook
pages that were indexed, and the thumbs up/down feedback. **Application Insights** records
what happened.

---

## 2. Request flow

```
Employee in Teams
   |
   |  types "How many paid holidays do we get?"
   v
Microsoft Teams  ------- adds who sent it (name + Entra object id)
   |
   v
Azure Bot (hr-tanner-bot)          "routing + identity"
   |   knows one messaging endpoint, bound to one app registration
   |   signs the request so the Web App can verify it
   v
Web App (hr-tanner-bot)            "our code"
   |   POST /api/messages
   |   validates the JWT, then runs src/agent.ts
   |
   +---> Azure AI Search (tannerbotdevsrch)      "find the right passages"
   |        hybrid search + semantic reranker
   |        returns chunks + a 0-4 relevance score
   |        if score < 2.0 -> refuse, stop here
   |
   +---> Azure OpenAI (tannerbrandbot-api)       "write the answer"
   |        gpt-5 reads ONLY the retrieved chunks
   |
   +---> Blob Storage (tannerhrbotstrg)          "feedback CSV" (on thumbs up/down)
   |
   v
Answer + citation back to the employee
```

---

## 3. Every resource, what it is, why it exists

### Resources dedicated to this bot (`rg-hr-tanner-bot`)

| Resource | Azure type | Plain English |
|---|---|---|
| `hr-tanner-bot` | `Microsoft.BotService/botServices` | The switchboard. Teams talks to this; it forwards to our Web App. Free (F0) |
| `hr-tanner-bot` | `Microsoft.Web/sites` | The Web App: where our Node code actually runs |
| `tannerhrbotstrg` | `Microsoft.Storage/storageAccounts` | File storage. Holds the handbook page blobs and the feedback CSV |
| `hr-tanner-bot` | `microsoft.insights/components` | Application Insights: logs, errors, request traces |

### Resources shared with the marketing bot (`brand-bot`)

| Resource | Azure type | Plain English | Why shared |
|---|---|---|---|
| `tannerbotdev-linux` | `Microsoft.Web/serverFarms` | App Service **Plan**: the actual server (1 core, 1.75 GB) | $11/mo hosts 4 apps |
| `tannerbotdevsrch` | `Microsoft.Search/searchServices` | Azure AI Search: the search engine | $66/mo fixed; a second one buys isolation, not capability |
| `tannerbrandbot-api` | `Microsoft.CognitiveServices/accounts` | Azure OpenAI: hosts the AI models | Deployments inside it are HR-specific |

### The Plan vs. the Web App (a common confusion)

- **App Service Plan** = the rented computer. It is what you pay for.
- **Web App (site)** = one application running on that computer. Costs nothing by itself.

`tannerbotdev-linux` currently runs four sites: the marketing bot, the Cornerstone dashboard,
the RAT audit tool, and this HR bot. That is why the HR Web App shows $0.00 on the bill.

### Identity (not a "resource", lives in Entra ID)

| Thing | Value | What it is |
|---|---|---|
| App registration | `HR-bot` / `290d3394-...` | The bot's username, in effect |
| Client secret | expires **2028-08-27** | The bot's password. **Renew before this date or the bot stops working** |
| Teams app id | `5ef6afe2-...` | Identity of the Teams *app*, NOT the bot. Different thing |

---

## 4. Inside Azure AI Search

This is the piece with the most internal structure, and the one most worth understanding.

A search service contains four kinds of object. Ours are all prefixed `hr-content-index`:

| Object | Ours | What it does |
|---|---|---|
| **Data source** | `hr-content-index-blob-ds` | Points at the blob container holding page files |
| **Skillset** | `hr-content-index-skillset` | Processing recipe: split into chunks, then embed each chunk |
| **Indexer** | `hr-content-index-indexer` | The job that reads the data source, runs the skillset, writes the index |
| **Index** | `hr-content-index` | The searchable result: 79 chunks with text + vectors |

Flow: **data source -> indexer -> skillset -> index**.

The marketing bot's 7 indexes live in the same service alongside ours. Basic tier allows 15,
so there is room. Nothing is shared between them beyond the service itself.

### Two things that are easy to confuse

**Embeddings vs. the chat model.** Both are Azure OpenAI, but they do different jobs:

- `text-embedding-3-large` turns text into 3,072 numbers capturing meaning. Used at ingestion
  (once per chunk) and at query time (the index's "vectorizer" embeds the question).
- `gpt-5` writes the answer. Used once per question.

**Keyword vs. vector vs. semantic.** All three run on every question:

- *Keyword* matches literal words. Catches "401k", "FMLA".
- *Vector* matches meaning. Catches "time off" when the handbook says "Paid Time Off".
- *Semantic reranker* re-scores the combined results 0-4. **This score is the confidence
  gate.** Below 2.0 the bot refuses rather than guessing.

---

## 5. Where configuration lives (three places, all must agree)

This trips people up. The same values exist in three separate places:

| Location | Used by | Committed to git? |
|---|---|---|
| `env/.env.dev.user` | Local runs, tests, ingestion | **No** (gitignored, has secrets) |
| Web App application settings | The deployed bot in Azure | No (lives in Azure) |
| `env/.env.dev` | Non-secret toolkit values | Yes |

**Because there is no Bicep, these do not sync automatically.** If you add an env var to
`src/config.ts`, you must add it to `.env.dev.user` AND to the Web App settings, or the
deployed app will crash on startup while working fine locally.

Check what Azure currently has:

    az webapp config appsettings list -g rg-hr-tanner-bot -n hr-tanner-bot --query "[].name" -o tsv

---

## 6. Command reference

### Content pipeline

| Command | What it does | When |
|---|---|---|
| `npm run ingest:split` | PDF -> 51 page blobs in Azure Storage | Handbook revised |
| `npm run ingest:index` | Create/update search objects, run the indexer | After a split |
| `npm run ingest` | Both of the above | Normal case |
| `npm run ingest:reset` | Same, but DROPS and recreates the index first | Schema changed |

Use `ingest:reset` when the index schema changes (key field, analyzer, vector dimensions).
Azure cannot alter those in place, and a plain run fails with a confusing error. Safe to run:
the index is rebuilt entirely from the blobs.

### Testing

    npm test        # 52 retrieval / citation / refusal tests against the LIVE index

Requires a populated index. Tests are not mocked; they issue real search queries.

### Deploying code

    npm run build   # TypeScript -> lib/ (local check; Azure builds its own copy)

Deploy is a zip of source only (~47 KB) with `SCM_DO_BUILD_DURING_DEPLOYMENT=true`, so Azure
runs `npm install` and `tsc` server-side. Do not bundle `node_modules` (139 MB, slow).

**Gotcha:** `az webapp deploy` may report `504 GatewayTimeout` and still have succeeded. Also
the site returns HTTP 200 serving *Azure's default welcome page* until the build finishes.
The only reliable check:

    curl https://hr-tanner-bot-exftdgb9bzavb3ex.westus3-01.azurewebsites.net/health
    # ours:  {"status":"OK","timestamp":"..."}

### Teams packaging

| Command | What it does |
|---|---|
| `npm run package` | Build the Teams zip |
| `npm run package:bump` | Increment version, then build. **Use this for any re-upload** |

Two rules pulling opposite directions:

- `version` must **increase** every upload, or Teams Admin Center rejects it
- `id` must **stay the same**, or Teams creates a duplicate app

Code changes do NOT need a repackage. The manifest only describes the bot; the bot itself
lives in App Service. Only manifest edits (name, description, commands, icons, scopes) do.

---

## 7. Useful diagnostics

Is the deployed app alive?

    curl https://hr-tanner-bot-exftdgb9bzavb3ex.westus3-01.azurewebsites.net/health

Did the last indexer run succeed?

    KEY=$(grep '^SECRET_AZURE_SEARCH_API_KEY=' env/.env.dev.user | cut -d= -f2-)
    curl -s -H "api-key: $KEY" \
      "https://tannerbotdevsrch.search.windows.net/indexers/hr-content-index-indexer/status?api-version=2024-07-01"

How many chunks are indexed? (expect 79)

    curl -s -H "api-key: $KEY" \
      "https://tannerbotdevsrch.search.windows.net/indexes/hr-content-index/docs/\$count?api-version=2024-07-01"

What models are deployed?

    az cognitiveservices account deployment list -g brand-bot -n tannerbrandbot-api -o table

Live application logs:

    az webapp log tail -g rg-hr-tanner-bot -n hr-tanner-bot

---

## 8. What costs money

| Resource | Cost | Notes |
|---|---|---|
| Azure AI Search Basic | **~$66-74/mo** | Fixed rent, shared. 86% of the whole bill |
| App Service Plan B1 | **~$11/mo** | Fixed, shared across 4 apps |
| Azure OpenAI | usage-based | Per token. Small at pilot volume |
| Semantic ranker | **$1 per 1,000** | First 1,000/month free |
| Blob Storage | <$1/mo | |
| Azure Bot F0 | **$0** | |
| Application Insights | $0-5/mo | |

The HR bot adds roughly **$1-6/month** because it shares the two expensive resources.

**Fixed vs. usage-based** is the key distinction: the Search tier and the App Service Plan
cost the same whether 5 people or 500 use the bot. Only OpenAI tokens and semantic ranker
queries scale with usage.

---

## 9. Things that will bite you later

1. **Client secret expires 2028-08-27.** The bot stops working that day with no warning.
   Put it in a calendar.
2. **Semantic ranker is on the FREE plan** (1,000 queries/month). At ~300 employees that is
   ~3.3 questions per person. When exhausted, semantic requests fail, and the confidence gate
   loses its input. Switch to standard before firm-wide rollout: $1 per 1,000.
3. **No Bicep**, so Web App settings are maintained by hand. See section 5.
4. **Four apps share one B1 core.** If the HR bot gets busy, all four get slow together.
5. **In-memory conversation state.** An App Service restart wipes every conversation's
   history. Acceptable for a single-instance pilot; phase 2 needs durable storage.
6. **Ingestion is manual.** If HR revises the handbook and nobody runs `npm run ingest`, the
   bot answers from the old text while linking to the new PDF.

---

## 10. Glossary

| Term | Meaning |
|---|---|
| **RAG** | Retrieval-Augmented Generation: find real passages, then have the model answer using only those. Prevents made-up answers |
| **Chunk** | A piece of a document small enough to search and feed to the model. Ours are ~2,000 characters |
| **Embedding / vector** | A list of numbers representing meaning. Similar meanings produce nearby numbers |
| **Reranker score** | 0-4 relevance rating from the semantic reranker. Our confidence gate |
| **Indexer** | The Azure Search job that reads source data and populates an index |
| **Skillset** | The processing recipe an indexer applies (split, embed) |
| **Index projection** | Setting that makes each chunk its own search document. Required when chunking |
| **App registration** | An identity in Entra ID that an application uses to authenticate |
| **Managed identity** | An Azure-managed identity attached to a resource, avoiding stored secrets. **We do not use one** |
| **Oryx** | Azure's server-side build system. Runs `npm install` and `tsc` after a zip deploy |
| **Kudu / SCM** | The deployment engine behind App Service. The `.scm.` URL |
| **Delegated vs. application permission** | Delegated acts on behalf of a signed-in user; application acts as itself, tenant-wide, and needs admin consent |
