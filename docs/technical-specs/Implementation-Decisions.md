# Tanner HR Assistant Bot — Implementation Decision Log

**Status:** Living document. Updated as decisions are made.
**Companion to:** [HR-Assistant-Bot-Technical-Design.md](HR-Assistant-Bot-Technical-Design.md)
(the approved design, 2026-07-10) and
[../stakeholders/HR-Assistant-Bot-Cost-Analysis.md](../stakeholders/HR-Assistant-Bot-Cost-Analysis.md).

The design doc is kept as the approved record and is NOT edited. Where implementation
diverged from it, the divergence is recorded here with the reason. Read this document for
what is actually built; read the design doc for what was originally approved.

---

## Summary of divergences from the approved design

| Design doc says | Actually built | Why |
|---|---|---|
| Azure OpenAI gpt-4o | **gpt-5** (2025-08-07) | gpt-4o slated for retirement 2026-03-31; gpt-5 deployed 2026-08-28 |
| NEW dedicated Azure AI Search | **Shared `tannerbotdevsrch`** | ~$66/mo for isolation only; semantic quota headroom costs $1/1,000 instead |
| NEW dedicated Blob Storage | **Dedicated `tannerhrbotstrg`** | As designed. Costs cents; HR data governance justifies separation |
| `infra/azure.bicep` provisioning | **No Bicep (Option B)** | Resources created manually; `arm/deploy` removed from `m365agents.yml` |
| Whole PDF to blob indexer | **Per-page split first** | Page numbers required in citations; blob indexer loses page boundaries |
| Seven indexes (marketing pattern) | **One index** | As designed |
| `userProfile.ts` adapted from marketing | **Rewritten, no Graph** | Teams supplies name/id on every activity; avoids tenant-wide directory read |
| Toolkit Provision/Deploy/Publish | **Manual az + `npm run package`** | No Bicep; zip deploy with Oryx build, manual Teams Admin upload |

---

## 1. Chat model: gpt-5 (2026-08-28)

**Decision:** Use the `gpt-5` deployment on the shared `tannerbrandbot-api` resource.
Model gpt-5 version 2025-08-07, GlobalStandard, 250K TPM / 2500 RPM.
Model retirement date 2027-02-08.

**Supersedes:** the design doc's gpt-4o, and PROJECT.md's gpt-5.4 (never deployed).

**API:** Chat Completions, api-version `2025-01-01-preview`. Not the Responses API.

**Consequences for code.** gpt-5 is a reasoning model, so the following are UNSUPPORTED and
cause request failure if sent:

    temperature, top_p, presence_penalty, frequency_penalty, max_tokens, logprobs, logit_bias

Use `max_completion_tokens` (not `max_tokens`) and `reasoning_effort`
(`minimal` | `low` | `medium` | `high`). Reasoning tokens are hidden from the response but
are billed as output and count against `max_completion_tokens`.

`reasoning_effort` defaults to `low` in [src/config.ts](../../src/config.ts): grounded
extractive answering does not need deliberation, since the answer is already present in the
retrieved chunks. Raise via `AZURE_OPENAI_REASONING_EFFORT` if answers come out thin.

**Note:** the installed `openai` SDK (4.104.0) types `ReasoningEffort` as
`'low' | 'medium' | 'high' | null`, predating gpt-5's `minimal`. The value is cast in
[src/agent.ts](../../src/agent.ts); the service, not the SDK type, is the authority.

**Open item:** gpt-4o is still the marketing bot's only deployment despite a retirement date
of 2026-03-31 that has passed. Unverified whether that slipped. Worth checking before it
affects the marketing bot.

---

## 2. Azure AI Search: share, do not dedicate (2026-08-28)

**Decision:** Put `hr-content-index` on the existing `tannerbotdevsrch` (Basic, 1 replica,
1 partition, in `brand-bot`) rather than creating a dedicated HR service.

**Supersedes:** the design doc's "NEW (not shared) Azure AI Search".

**Reasoning** (full analysis in the cost document):

- Basic tier is **fixed hourly rent** ($0.101/hr = ~$73.73/mo), not usage-based. Firm-wide HR
  adoption does not increase it.
- A dedicated service would add ~$66/mo (~$800/yr) for isolation, not capability.
- Basic allows 15 indexes; marketing uses 7, HR needs 1.
- The constraint isolation was meant to buy (semantic ranker quota) costs **$1.00 per 1,000
  queries** instead, verified against the Azure Retail Prices API.

**Required follow-up before firm-wide rollout:** `tannerbotdevsrch` is currently on the
**free** semantic plan (1,000 requests/month). At ~300 employees that is ~3.3 questions per
person per month and will be exceeded. On the free plan, exhausting the quota makes semantic
requests fail, which removes the confidence gate's input. **Switch to the standard plan.**
This is a correctness issue, not a cost one.

**Reversible:** `config.ts` reads the service name from an environment variable, and
ingestion is offline. Splitting later is a re-index plus a config change.

---

## 3. Blob Storage: dedicated HR account (2026-09-14)

**Decision:** `tannerhrbotstrg` in `rg-hr-tanner-bot`. Standard_LRS, StorageV2, public blob
access disabled, TLS 1.2 minimum.

Initially pointed at the marketing account `tannerbotdevstrg` on cost grounds, then changed:
a dedicated account costs cents, and the deciding factor is data governance rather than cost.
The feedback CSV records which employee asked what about HR; that should not live in an
account scoped to the marketing bot.

Containers, both created automatically on first use:

| Container | Contents | Created by |
|---|---|---|
| `hr-content` | Per-page handbook text blobs | `scripts/split_handbook.py` |
| `feedback` | Thumbs up/down CSV | `src/feedbackService.ts` |

---

## 4. Ingestion: per-page split (2026-09-14)

**Decision:** Split the handbook PDF into one text blob per page before indexing, rather
than handing the whole PDF to the blob indexer.

**Why:** citations must carry a page number. The blob indexer treats a PDF as one continuous
document and page boundaries are lost during extraction, so a chunk cannot know which page
it came from. Splitting first is the only way to attach a page number.

**Pipeline:**

```
Team Member Handbook 2026.pdf (55 pages)
  -> scripts/split_handbook.py   per-page .txt blobs + metadata (title, pagenumber, sourceurl)
  -> hr-content container
  -> blob indexer (GA)
  -> Text Split skill      (2000 chars, 400 overlap)
  -> AzureOpenAIEmbedding  (text-embedding-3-large, 3072 dims)
  -> hr-content-index
```

### Findings from the actual PDF

Three things were verified by inspecting the file, and two of them corrected working
assumptions:

1. **The handbook is NOT scanned.** It was initially believed to be. Inspection found 2,944
   text-show operators, 162 fonts, and 15 ToUnicode maps: a real text PDF. **No OCR is
   needed**, which removes the largest quality risk in the project (OCR errors producing
   confidently wrong answers).
2. **Printed page numbers differ from PDF positions.** The front matter uses roman numerals,
   so PDF page 12 carries the printed number "8". **Citations use the printed number**, since
   citing the PDF position would send employees to the wrong page. Front matter, which has no
   printed number, is cited without one rather than with a wrong one.
3. **199 broken bullet characters (U+F0B7).** Symbol-font bullets extract as a Private Use
   Area code point with no meaning outside the original font, concentrated in procedural
   lists. These are normalized to `•` during the split; left alone they would be embedded as
   noise in exactly the "what are the steps to..." content employees ask about.

Also: 55 pages, 113,786 characters, ~2,068 chars/page. Page 1 (cover, 40 chars) is skipped;
indexing it would only dilute retrieval.

### Index projections (required, learned the hard way)

The first indexer run failed on every document:

    The data field 'textVector/0' has an invalid value of type 'Collection(Edm.Double)'.
    The expected type was 'Collection(Edm.Single)'.

Cause: `outputFieldMappings` was used to write `/document/chunks/*/vector` into a single
document's `textVector` field. Each page produces multiple chunks, each with its own vector,
so this tried to write an array of vectors into a field expecting one.

**Fix: `indexProjection` on the skillset**, which makes each CHUNK its own search document
with parent fields (title, sourceUrl, pageNumber) repeated onto it. This is the standard RAG
pattern and is not optional when a skillset chunks content.

Consequences carried in the schema:
- `id` is the key, generated per chunk by the projection, and must use the `keyword`
  analyzer. An analyzer is only valid on a searchable field, so `searchable: true` is set
  even though the key is never queried directly.
- `parentId` links a chunk to its source page blob. Must be a filterable string, must not be
  the key, and must NOT appear in `mappings`.
- `projectionMode: skipIndexingParentDocuments`. Without it the indexer also writes one
  parent document per page with null chunk fields, which can never usefully match.
- `fieldMappings` and `outputFieldMappings` are both removed: projections handle all mapping,
  and every chunk-level field must be mapped there explicitly.

Changing the key field cannot be applied to an existing index, so `src/ingest.ts` accepts
`--recreate` (`npm run ingest:reset`) to drop and rebuild. Safe: the index is derived
entirely from the blobs.

### Table of contents pages are excluded (2026-09-14)

Measured, not assumed. The first working index retrieved a TOC page at reranker score 2.36
for "How many paid holidays do we get?", above the 2.0 threshold, meaning the bot would have
cited the table of contents as a source.

TOC pages are actively harmful in a RAG index: they contain every section name in the
handbook, so they match many queries superficially while answering nothing.

`scripts/split_handbook.py` detects them by dotted leader lines (`\.{4,}`). Measured on this
handbook: TOC pages carry 27-29 such runs, real content pages carry zero, so the threshold of
10 is not delicate. PDF pages 2-4 are excluded, plus the cover.

Result: 51 pages uploaded, 79 chunks indexed (was 86 with TOC noise).

The split script also deletes previously uploaded blobs under `handbook-2026/` before
uploading, so pages that become excluded (or renumbered by an edited handbook) do not linger
and get re-indexed.

### Text normalization

Two classes of character are normalized during the split, both verified present in this file:

- **199 U+F0B7** Private Use Area bullets from a Symbol font, concentrated in procedural
  lists. Normalized to a real bullet.
- **Smart quotes, dashes, ellipsis, non-breaking space.** These survive NFKC and rendered as
  mojibake in retrieved chunks (`Tanner�s`). Normalized to ASCII so the embedded text
  matches how employees type their questions.

### Chunking parameters (UNTUNED)

`CHUNK_SIZE = 2000`, `CHUNK_OVERLAP = 400` in [src/ingest.ts](../../src/ingest.ts).

These are reasoned starting values, not measured ones. Pages average ~2,000 characters, so
most pages become one or two chunks. In practice 51 pages produced 79 chunks (23 pages -> 1
chunk, 30 -> 2, 1 -> 3). **Tune against the test harness**, not by inspection.

Note `pageOverlapLength` is supported by the REST API and the SDK's internal generated model
but missing from the public `SplitSkill` type in `@azure/search-documents` 12.2.0, so it is
passed through a cast. Dropping it would lose chunk overlap, which matters: a policy split
across a boundary would lose its beginning or end and the reranker would score the fragment
lower than it deserves.

---

## 5. Citations (2026-09-14)

**Built in code, never generated by the model.** [src/agent.ts](../../src/agent.ts) appends
citations from the retrieved chunks after the model responds, and the system prompt forbids
the model from writing its own. A citation therefore cannot be hallucinated: every source
shown was actually retrieved.

Chunks are grouped by document so one document cites once with its pages:

> **Source:** [Team Member Handbook 2026](...) (pp. 8, 12)

**Link target:** the SharePoint viewer URL employees already use, not the raw file path:

```
https://tannerco.sharepoint.com/sites/PoliciesProcedures/Human%20Resources/Forms/AllItems.aspx?id=...
```

This means the blob copy is only search-index fodder; employees are always sent to HR's
canonical published copy, which cannot drift out of date.

**Known gap:** if HR revises the handbook and ingestion is not re-run, the bot may answer
from stale text while linking to the current PDF. Mitigations for later: scheduled
re-ingestion, or surfacing the ingestion date. Not a v1 blocker.

---

## 6. Fail-closed retrieval (2026-08-28)

**Decision:** [src/searchService.ts](../../src/searchService.ts) returns a *decision*, never
a raw result list: `confident` | `below_threshold` | `no_results` | `unavailable`. Every
outcome except `confident` causes a refusal.

`unavailable` is deliberate. The semantic reranker score is the primary guardrail. When it
cannot be obtained (search error, semantic quota exhausted, misconfigured semantic
configuration), the correct behavior is to refuse and route to HR, never to answer ungated.

The code specifically does **not** fall back to the BM25/RRF score, which is on a different
scale and not calibrated against `confidenceThreshold`.

Chunks individually below the threshold are dropped even when the top chunk clears it: every
chunk sent to the model is a chunk it may cite.

---

## 7. Test harness (2026-09-14)

[tests/retrieval.test.ts](../../tests/retrieval.test.ts). Run with `npm test` against a
populated index.

Three suites, matching the design doc's testing requirement:

1. **Retrieval** — 35 questions drawn from the handbook's 84 table-of-contents sections, each
   with expected printed page numbers. Questions are phrased the way employees ask them, not
   the way the handbook words them; bridging that gap is precisely what hybrid search plus
   the semantic reranker are for.
2. **Citation** — answered responses carry a title and at least one page number.
3. **Refusal** — 8 questions the handbook does not answer must NOT return `confident`.

The refusal set includes four **task** questions ("How do I change my direct deposit?").
These are correctly refused today because the handbook states policy rather than describing
how to perform account changes. They are also the evidence base for the HR hub routing work
in section 9.

### Results (2026-09-14): 52/52 passing

Measured against the live index after the TOC exclusion.

**Score distribution**, top reranker score per question:

| | Scores |
|---|---|
| Answerable | 2.47, 2.56, 2.63, 2.85, 2.86, 3.15 |
| Must-refuse | 1.25, 1.83, 1.90, 1.90 |

There is a clean gap between 1.90 and 2.47. `confidenceThreshold` is **2.0**, at the bottom
of that gap. 2.2 would sit in the middle and is worth considering, but no change was needed:
removing the TOC pages moved the marginal cases below 2.0 on their own.

**Three initial failures were all wrong test expectations, not bot defects**, each verified
against the PDF before changing:

- `holidays`: TOC says p.30, the actual list of holidays is on p.31-32
- `lactation`: spans p.33-34, not just p.33
- `nepotism`: "Employment of Immediate Family Members" runs onto p.9

Root cause: the TOC records where a section *starts*; the substantive text often runs onto
the next page. Expected-page lists were widened accordingly.

**`personal-data` was moved out of the refusal suite entirely.** "How many PTO hours do I have
left?" retrieves PTO policy at 2.55, and it *should* - the policy is the most relevant
content. The gate cannot distinguish it, and raising the threshold enough to catch it would
break real PTO questions. The refusal belongs one layer later, in the system prompt. Testing
it at the retrieval layer measured the wrong thing.

Verified manually with live gpt-5 calls:

> **Q:** How many PTO hours do I have left?
> **A:** I can't see individual PTO balances. For non-exempt hourly team members, PTO accrues
> each pay period and must be used by December 31... Please contact the HR team to get your
> exact remaining PTO hours.

> **Q:** How much PTO do non-exempt employees accrue?
> **A:** 15 days (120 hours) per year, accrued at 4.62 hours per pay period. After the second
> year, 20 days (160 hours) at 6.15 hours per pay period...

The rule refuses the personal number without over-triggering on the policy question.

**Prompt rule 5** was added to `agent.ts` for this: no answering about any individual's
balance, accrual, pay, or personal record, even when the excerpts explain the policy in
detail. Explain the policy, then route to HR for the number.

**Still untuned:** chunk size and overlap remain unmeasured defaults. The threshold now has
evidence behind it but has not been stress-tested beyond these 52 cases.

---

## 8. Handbook coverage (2026-09-14)

84 sections over 51 printed pages. Confirmed strong coverage of:

- **Time off:** holidays, PTO (separate exempt and non-exempt policies), FMLA, paid parental,
  bereavement, military, jury duty, personal leave, lactation breaks
- **Pay and hours:** reporting hours, overtime, improper deductions, attendance, office hours,
  remote work policy and workstation setup
- **Expenses:** client meals, out-of-town, cell phones, mileage, travel reservations,
  extended-hours meals, reimbursements, travel time to client assignments
- **Conduct:** harassment (4 sections), retaliation, standards of conduct, discipline,
  confidentiality, dress and grooming, drugs and alcohol, smoking
- **Benefits:** group insurance, COBRA, 401(k), CPA exam and materials, CPE
- **Employment:** classification, exempt/non-exempt, personnel files, nepotism, outside
  employment, independence, gifts and entertainment
- **Safety:** workers compensation, injury reporting, workers comp fraud

The handbook states **what the policy is**. It does not describe **how to perform account
changes** (update address, change direct deposit, view paystubs). That distinction defines
the scope boundary in section 9.

---

## 9. HR hub routing (PROPOSED, not built)

**Status:** deferred until handbook retrieval is tested and tuned.

There is a second SharePoint site, `https://tannerco.sharepoint.com/sites/HumanResources`,
a task-oriented hub with tiles for Payroll, Benefits, Employee Onboarding, Motivosity,
Employee Parking, Business Cards, and quick links (In Network request, Name Change, Change
Tax Withholdings, Change Address, Update Direct Deposit, View Paystubs & W-2s).

**Problem:** "How do I change my direct deposit?" has no handbook answer. Today the bot
correctly refuses, but a link would have solved it. That will feel broken to employees.

**Proposed approach: a small curated link directory, NOT indexing those sites.**

Indexing them would be worse: the pages are navigation and forms rather than prose, so
chunking them retrieves poorly, and the useful answer is the URL itself. A directory of
10-15 entries avoids the preview SharePoint connector, the ACL question, and staleness.

Routing would run only after handbook retrieval comes back non-confident, so the handbook
always wins and refusal remains the last resort. Refusals would improve from a bare "contact
HR" to "not in the handbook, but the Benefits site may help: [link]".

**Blocked on:** the tile target URLs, which are not visible from outside SharePoint.

**Explicitly rejected:** indexing the whole `/sites/PoliciesProcedures` site. The SharePoint
indexer is preview ("not recommended for production workloads", best-effort support, "not
guaranteed to become generally available"), and a broader policy estate raises the ACL
question the v1 design defers to phase 2. Indexing restricted content without ACL trimming
would let the bot quote a manager-only document to any employee, with a citation. That is a
worse failure than staleness.

---

## 9a. User recognition: no Microsoft Graph (2026-09-14)

**Decision:** [src/userProfile.ts](../../src/userProfile.ts) reads the user's identity
straight off the incoming activity (`activity.from.name`, `activity.from.aadObjectId`). No
Graph call, and no new API permissions.

**This differs from the marketing bot**, which calls Graph via `DefaultAzureCredential` and
therefore carries three application permissions requiring admin consent:

| Permission | Id |
|---|---|
| User.Read.All | `df021288-bdef-4463-88db-98f22de89214` |
| Directory.Read.All | `7ab1d382-f21e-4acd-a863-ba3e13f7da61` |
| Group.Read.All | `483bed4a-2ad3-4361-a73b-c83ccdbdc53c` |

**Why the HR bot does not need them.** Teams stamps the sender's display name and Entra
object id onto every activity, server-side, from the signed-in session. The employee cannot
forge it, and the Bot Framework JWT on `/api/messages` verifies the activity's origin.
Permissions gate *asking a service for data*; nothing is asked here, the data arrives with
the message.

Granting an HR bot tenant-wide directory read to obtain a first name that Teams already
supplies is a meaningful privilege increase for no capability gain. If phase 2 needs
department, manager, or group membership, that is the point to add Graph deliberately.

**Observation about the marketing bot (unverified, not acted on):** every use of its Graph
profile is `profile.displayName`, for a greeting and one line of prompt context. Nothing
requires directory access. Its web app also has no managed identity, so
`DefaultAzureCredential` likely fails and the code falls through to its "Profile fetch
failed" branch. If so those three permissions are dead weight. **Do not remove them without
checking its logs first** - it is in production and this was not investigated properly.

What the bot does with identity: greets by first name, addresses refusals by first name, and
records `aadObjectId` (not the channel id) as the feedback `userId`. Nothing is persisted
beyond the turn.

---

## 9b. Teams app package (2026-09-14)

`npm run package` -> [scripts/package_teams_app.py](../../scripts/package_teams_app.py) ->
`appPackage/build/appPackage.dev.zip` (~17 KB), for manual upload in Teams Admin Center.
This replaces the toolkit's packaging step, matching what the marketing bot's toolkit
produced.

`appPackage/manifest.json` keeps its `${{...}}` placeholders in git; the script resolves them
from `env/` and writes the resolved copy into the gitignored `build/`.

**`TEAMS_APP_ID` = `5ef6afe2-6419-497f-8580-ffa3486db31e`**, generated once and persisted to
`env/.env.dev`. It is the identity of the Teams *app*, distinct from `BOT_ID` (the Entra app
registration). **It must stay stable**: changing it makes Teams Admin Center treat an upload
as a brand new app rather than an update, so users would see a duplicate. The script
validates that both are GUIDs and that they differ.

**Two rules govern re-uploads, and they pull in opposite directions:**

| Field | Rule | If violated |
|---|---|---|
| `version` | Must **increase** every upload | Teams Admin Center rejects the upload |
| `id` | Must **stay the same** | Teams creates a duplicate app |

`npm run package:bump` increments the patch version before building; plain `npm run package`
rebuilds without bumping. Use bump for any re-upload of a changed package. Currently at
version 1.0.1 (1.0.0 was uploaded before the scope change).

Note code changes do NOT require a repackage: the Teams manifest only describes the bot, and
the bot itself is deployed to App Service. Only manifest edits (name, description, commands,
icons, scopes) need a new package.

**Icons changed.** The HR icons were byte-identical to the marketing bot's (same MD5), so
both apps would have appeared with the same avatar in the Teams app list and chat sidebar.
Recolored from Tanner orange `#F5831F` to gray `#58595B`. Originals kept in
`appPackage/_orig/`. The marketing bot's files are separate copies and were not touched.

**Command list corrected.** The manifest advertised "How do I enroll in benefits?", a task
question the handbook does not answer and which the test harness confirms is refused - the
bot would have refused its own suggested command. Replaced with four questions verified
passing in the harness: company holidays, PTO accrual, remote work, travel expenses.

**Scope: personal only (decided 2026-09-14).** Team scope was inherited from the marketing
bot, where channel use is sensible because drafting client messaging is collaborative. HR Q&A
is not: in a channel both the question and the answer are visible to everyone in it, and many
HR topics (bereavement, FMLA, parental leave) signal something about an employee's
circumstances. Employees would likely avoid the bot in channels anyway, so team scope bought
little and cost privacy.

`permissions` was also reduced from `["identity", "messageTeamMembers"]` to `["identity"]`:
`messageTeamMembers` is a team-scope capability and is unused with personal-only.

Adding team scope later is a manifest change and a re-upload. Removing it after employees
have posted HR questions in channels would not undo what was already visible.

---

## 9c. Deployment (2026-09-14)

**First deployment.** App Service `hr-tanner-bot`, zip deploy with Oryx server-side build.

The deploy zip contains source only (`src/*.ts`, `package.json`, `package-lock.json`,
`tsconfig.json`) at ~47 KB, with `SCM_DO_BUILD_DURING_DEPLOYMENT=true` so Azure runs
`npm install` and `tsc`. Bundling `node_modules` instead produced a 139 MB payload and was
abandoned.

**25 app settings applied**, every value from `env/.env.dev.user` plus `RUNNING_ON_AZURE=1`.
`BOT_AZURE_APP_SERVICE_RESOURCE_ID` is deliberately excluded: it is a deploy-time value, not
a runtime one. Because there is no Bicep (Option B), these must be maintained by hand; an
env var added to `config.ts` must also be added here or the app will fail to start in Azure.

**Verified after deploy:**

| Check | Result |
|---|---|
| `GET /` | `{"message":"Tanner HR Assistant Bot is running"...}` |
| `GET /health` | `{"status":"OK",...}` |
| `POST /api/messages` without a token | Rejected - JWT auth active |

**Gotcha for next time:** `az webapp deploy` reported `504 GatewayTimeout` on its Kudu warmup
call, but the deployment had succeeded. Immediately afterwards the endpoint returned HTTP 200
serving *Azure's default welcome page*, which is easy to mistake for success. The real signal
is `/health` returning JSON; until the Oryx build finishes, the placeholder page is what
answers.

---

## 9d. JWT auth env var names (2026-09-14)

**Symptom:** every message returned `HTTP status code Unauthorized` in Web Chat and Teams,
while the app looked completely healthy: container running, `/health` returning JSON, startup
probe passed, and the bot's own credentials successfully acquiring a Bot Framework token.

**Cause:** `loadAuthConfigFromEnv()` in `@microsoft/agents-hosting` reads EXACTLY three
lowercase environment variables and does not fall back to any other spelling:

    clientId, clientSecret, tenantId

We had set `BOT_ID`, `SECRET_BOT_PASSWORD`, and `AZURE_TENANT_ID`. The loader therefore
received `clientId: undefined`, and `authorizeJWT` rejected every inbound activity before it
reached `agent.ts`.

This is easy to miss because `src/adapter.ts` deliberately accepts several naming conventions
(`BOT_ID` / `AZURE_CLIENT_ID` / `clientId` / `MicrosoftAppId`), so the *outbound* side worked
fine. The SDK's own config loader is stricter than our adapter.

**Fix:** set the lowercase names alongside the existing ones, in BOTH `env/.env.dev.user` and
the Web App application settings. Both spellings are now present in each.

**Diagnostic value:** a 401 on `/api/messages` with an otherwise healthy app almost always
means JWT config, not credentials. Check that the bot can acquire a token (proves the secret
is good) and then check the lowercase variables (proves the validator is configured):

    # does the secret work?
    curl -s -X POST "https://login.microsoftonline.com/$TENANT/oauth2/v2.0/token"       -d "grant_type=client_credentials&client_id=$BOT_ID&client_secret=$SECRET&scope=https%3A%2F%2Fapi.botframework.com%2F.default"

    # is the validator configured?
    az webapp config appsettings list -g rg-hr-tanner-bot -n hr-tanner-bot       --query "[?name=='clientId' || name=='tenantId'].name" -o tsv

**No rebuild or redeploy is needed for an app settings change** - Azure restarts the
container with the new environment. Only source changes require `az webapp deploy`, and only
manifest changes require `npm run package:bump`.

---

## 10. Azure resources as built

| Resource | Name | Shared? |
|---|---|---|
| Entra app registration | `HR-bot` (`290d3394-...`) | Dedicated. Single tenant, no redirect URI |
| Client secret | `hr-bot-dev`, expires 2028-08-27 | Dedicated |
| Azure Bot | `hr-tanner-bot`, F0, Teams channel enabled | Dedicated |
| Web App | `hr-tanner-bot` (westus3) | Dedicated site |
| App Service Plan | `tannerbotdev-linux` (B1) | **Shared, 4 apps** |
| Azure OpenAI resource | `tannerbrandbot-api` | **Shared**, HR-specific deployments |
| Chat deployment | `gpt-5` | Dedicated deployment |
| Embedding deployment | `text-embedding-3-large` (3072 dims) | Dedicated deployment |
| Azure AI Search | `tannerbotdevsrch` (Basic) | **Shared** |
| Blob Storage | `tannerhrbotstrg` | Dedicated |
| Application Insights | `hr-tanner-bot` | Dedicated |

**Notes.**

- The Azure Bot resource **cannot** be shared with the marketing bot: a Bot resource binds
  1:1 to an app registration and to a single messaging endpoint. Compute can be shared;
  identity and routing cannot. F0 is free.
- An idle App Service Plan (`hr-tanner-bot-plan`, $11.17/mo, 0 apps) was deleted 2026-08-28.
- The shared B1 plan hosts four apps, not three as previously documented: the marketing bot,
  Cornerstone UI, the HR bot, and `rat-audit-prod-webapp` (Python 3.11).
- No Bicep. `arm/deploy` was removed from `m365agents.yml`; resources are created manually,
  so Web App application settings must be set by hand (including `RUNNING_ON_AZURE=1`).

---

## 11. Known gaps and open items

**Done since this list was written:**

- [x] Ingestion run: 51 pages, 79 chunks indexed
- [x] App deployed and verified healthy
- [x] Web App application settings applied (25, including `RUNNING_ON_AZURE=1`)
- [x] Azure Bot resource + Teams channel
- [x] Teams app package built (`npm run package`)

**Blocking employee use:**

- [ ] Upload `appPackage/build/appPackage.dev.zip` in Teams Admin Center (manual, Minho)
- [x] Teams scope decided: personal only (see 9b)

**Before firm-wide rollout:**

- [ ] Switch `tannerbotdevsrch` semantic ranking to the **standard** plan (correctness, see §2)
- [ ] Tune chunk size, overlap, and `confidenceThreshold` against the test harness (§7)
- [ ] Decide the feedback privacy posture (below)
- [ ] Set an Azure budget alert on `brand-bot`

**Code review findings not yet addressed:**

- `adapter.ts` warns but does not fail on missing bot credentials, so a missing secret
  surfaces as opaque per-message 401s instead of a startup failure. Every other secret in
  `config.ts` is fail-fast.
- `adapter.ts` sends `${error}` as a trace activity. Not visible in Teams, but search and
  OpenAI error strings can carry endpoint names and query text, which is inconsistent with
  `index.ts` deliberately not logging message content.
- **Feedback privacy:** `feedbackService.ts` can write `userMessage` and `botResponse` to a
  CSV alongside `userId`, creating a record of which employee asked what about HR.
  `agent.ts` currently omits those two fields deliberately. This needs an explicit decision
  rather than an inherited default from the marketing bot.

**Deferred to phase 2 (unchanged from the design doc):**

- Per-employee data (PTO balances, salary) via an HR system of record
- Durable conversation storage (v1 uses `MemoryStorage`, which resets on restart/scale)
- Document-level ACL trimming
- Automated content sync
