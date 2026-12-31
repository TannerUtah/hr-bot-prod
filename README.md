# Tanner HR Assistant Bot

A Microsoft Teams bot that answers employee HR questions strictly from Tanner's official
HR documents, always citing the source, and refusing to answer when it is not confident.

## What It Does
Grounded RAG over HR content: hybrid search (vector + keyword + semantic reranker) against a
single Azure AI Search index, a reranker-score confidence gate, and a grounded-only LLM answer
that cites its sources. Below the confidence threshold it refuses and routes the employee to HR.

## Features

- **Answers from the handbook:** policies, PTO, benefits, holidays, expenses and similar questions, asked in the bot's personal chat in Teams.
- **Shows the source:** every answer ends with the document and page numbers it used. The code adds these from the pages it found, so the AI can't make them up.
- **Refuses when unsure:** if the match is weak, or search or the AI fails, it says so and points the employee to HR.
- **Greets people by first name** and suggests common questions.
- **No personal records:** it can explain a policy but can't see anyone's PTO balance or pay.
- **Private questions:** the questions employees ask are not written to the logs.

**Not working yet:** thumbs up/down ratings. The code can save them, but answers are sent without rating buttons, so employees have no way to rate one.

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

Local runs use the live search index and Azure OpenAI.

**If it doesn't start:**

- `Missing required environment variable`: a line in `env/.env.playground.user` is missing or empty.
- `Client ID is missing` and `Client Secret is missing`: expected in the Playground. It doesn't use Teams sign-in.
- Every question gets "I could not find a confident answer": check the terminal for `Search unavailable`. The search key is usually wrong.
- Port 3978 or 9239 is in use: stop the other bot or Node process.

## If the live bot has a problem

You need `az login` and access to the `rg-hr-tanner-bot` resource group.

1. Check that the app is running. It should return `"status":"OK"`. The first request after a quiet period can take about 30 seconds.

   ```powershell
   curl.exe https://hr-tanner-bot-exftdgb9bzavb3ex.westus3-01.azurewebsites.net/health
   ```

2. Watch the live log, then ask the bot a question in Teams. Press Ctrl+C to stop.

   ```powershell
   az webapp log tail -g rg-hr-tanner-bot -n hr-tanner-bot
   ```

   In the Azure portal, the same log is under **App Services > hr-tanner-bot > Log stream**.

3. Look for one of these messages:

   | Log message | What to check |
   | --- | --- |
   | `Search unavailable` | Azure AI Search: the key, or whether `tannerbotdevsrch` is up. The bot answers every question with "I could not find a confident answer" |
   | `Answer generation failed` | Azure OpenAI: the key, the `gpt-5` deployment or its rate limit |
   | `Missing required environment variable` | The app's settings: **Settings > Environment variables** in the portal |
   | `CRITICAL: Client Secret is missing`, or sign-in errors | The bot's client secret. It expires on 2028-08-27 |
   | No error, but Teams gets no reply | Whether Teams is reaching the app: in the portal, open Application Insights > **Logs** and run `requests \| order by timestamp desc`. If there is no `POST /api/messages`, check the messaging endpoint on the `hr-tanner-bot` Azure Bot resource |

Application Insights (`hr-tanner-bot`) shows request counts, response times and failed calls. The messages above are in the App Service log, not there. A bot that is working normally logs very little.

Check logs for personal details before pasting them into tickets or chats.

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
