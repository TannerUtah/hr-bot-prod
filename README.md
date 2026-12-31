# Tanner HR Assistant Bot

A Microsoft Teams bot that answers employee HR questions strictly from Tanner's official
HR documents, always citing the source, and refusing to answer when it is not confident.

## What It Does
Grounded RAG over HR content: hybrid search (vector + keyword + semantic reranker) against a
single Azure AI Search index, a reranker-score confidence gate, and a grounded-only LLM answer
that cites its sources. Below the confidence threshold it refuses and routes the employee to HR.

## Stack
Node/TypeScript, Express, Bot Framework (M365 Agents SDK), Azure AI Search (integrated
vectorization), Azure OpenAI (gpt-5 + text-embedding-3-large), Azure Blob Storage.

## Run it locally

You need:

- Node.js 22 (20 also works)
- VS Code with the [Microsoft 365 Agents Toolkit](https://aka.ms/teams-toolkit) extension
- [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli), signed in with `az login`, with access to the `brand-bot` and `rg-hr-tanner-bot` resource groups. Ask IT if you don't have it.

1. Install, and create your settings file (PowerShell):

   ```powershell
   npm ci
   Copy-Item env/.env.playground.user.example env/.env.playground.user
   ```

2. Fill in the three secrets in `env/.env.playground.user`. The other values are already correct. The file is gitignored: never commit it.

   ```powershell
   # SECRET_AZURE_OPENAI_API_KEY
   az cognitiveservices account keys list -g brand-bot -n tannerbrandbot-api --query key1 -o tsv
   # SECRET_AZURE_SEARCH_API_KEY (read-only key, enough to run the bot)
   az search query-key list -g brand-bot --service-name tannerbotdevsrch --query "[0].key" -o tsv
   # AZURE_STORAGE_CONNECTION_STRING
   az storage account show-connection-string -g rg-hr-tanner-bot -n tannerhrbotstrg --query connectionString -o tsv
   ```

3. In VS Code, open **Run and Debug**, choose **Debug in Microsoft 365 Agents Playground**, and press F5. A browser chat opens. Ask "How many paid holidays do we get?"

Local runs use the live search index and Azure OpenAI, and thumbs up/down feedback is saved to the live `feedback` container.

**If it doesn't start:**

- `Missing required environment variable`: a line in `env/.env.playground.user` is missing or empty.
- `Client ID is missing` and `Client Secret is missing`: expected in the Playground. It doesn't use Teams sign-in.
- Every question gets "I could not find a confident answer": check the terminal for `Search unavailable`. The search key is usually wrong.
- Port 3978 or 9239 is in use: stop the other bot or Node process.

## Tests

`npm test` runs the retrieval, citation and refusal tests against the **live** index, so they need real keys and use a little of the monthly search allowance. They read `env/.env.dev.user`:

```powershell
Copy-Item env/.env.playground.user env/.env.dev.user
npm test
```

`npm run build` checks that the code compiles and needs no keys.

## Updating the handbook

Only needed when HR revises the handbook. You need Python 3, the handbook PDF (gitignored, ask HR) saved as `handbook/Team Member Handbook 2026.pdf`, and an admin search key in `env/.env.dev.user`:

```powershell
pip install pymupdf azure-storage-blob
az search admin-key show -g brand-bot --service-name tannerbotdevsrch --query primaryKey -o tsv
npm run ingest
```

This replaces what the live bot answers from.

## Deployment

The bot runs on the `hr-tanner-bot` Web App. Deploys are manual: there is no CI/CD. See the command reference in the [Azure Environment Guide](docs/technical-specs/Azure-Environment-Guide.md).

## More docs

- [PROJECT.md](PROJECT.md): current status and next steps
- [Azure Environment Guide](docs/technical-specs/Azure-Environment-Guide.md): resources, settings, commands and costs
- [Implementation Decisions](docs/technical-specs/Implementation-Decisions.md): what was built and why

## Notes
- v1 uses in-memory conversation state (resets on restart/scale). Durable storage is phase 2.
- SharePoint -> Blob content sync is manual/scripted for v1.
- Model deployment names are configured via environment variables; code never hardcodes a
  model version, so a future model swap is a config change only.
