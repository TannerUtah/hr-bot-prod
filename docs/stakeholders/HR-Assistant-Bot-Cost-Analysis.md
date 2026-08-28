# Tanner HR Assistant Bot — Cost Analysis

**Prepared for:** CFO, HR Manager, IT
**Date:** August 28, 2026
**Author:** Minho Cotache (with Claude)
**Status:** For decision

---

## 1. At a Glance

| | |
|---|---|
| **Current Azure spend, all bots** | $77.63/month actual, $87.79 forecast |
| **What the HR bot adds if we share infrastructure** | **~$1-6/month** plus AI usage |
| **What it would add under the original design** | **~$67-73/month** plus AI usage |
| **The single largest cost driver** | One search service at $66.46/month, 86% of the bill |
| **Recommendation** | Share the existing search service; move semantic ranking to its paid plan |
| **Cost of that paid plan** | **$1.00 per 1,000 questions**, first 1,000 free |

The original approved design called for a dedicated search service for HR. Now that we
have real invoice numbers, that choice costs roughly **$800/year for isolation we do not
yet need**. This document lays out the numbers and recommends sharing instead.

---

## 2. What We Are Spending Today

These are month-to-date actuals from Azure Cost Management, not estimates.

### The HR bot's own resource group

| Resource | Actual | Note |
|---|---|---|
| App Service Plan (idle) | $11.17 | **Deleted August 28.** It was running with nothing on it |
| HR web application | $0.00 | Billing attaches to the plan, not the application |
| Monitoring (App Insights) | $0.00 | Within the free allowance |
| **Total** | **$11.17** | Drops to about $0 next month |

### The shared resource group

| Resource | Actual |
|---|---|
| **Azure AI Search** | **$66.46** |
| App Service Plan (hosts 4 applications) | $11.17 |
| Storage | under $0.01 |
| The 4 applications themselves | $0.00 each |
| **Total** | **$77.63** |

**Two things stand out.** First, 86% of everything we spend is a single search service.
Second, one $11.17 plan hosts four separate applications, which is efficient; there are
no savings left to find in hosting.

So when we talk about reducing cost, we are talking about one line item: search.

---

## 3. An Important Correction About How Search Is Billed

It is natural to assume a search service costs more as more people use it. That is
mostly **not** how it works, and the distinction matters for this decision.

| Component | How it bills | Grows with more users? |
|---|---|---|
| Search service tier | **Fixed monthly rent** | **No.** Same price for 5 users or 500 |
| Semantic ranking feature | Per 1,000 questions, above a free allowance | **Yes** |
| Document storage | Per GB stored | With content, not users |
| The AI model (Azure OpenAI) | Per unit of text processed | **Yes, directly** |
| Teams bot registration | Free | No |

The $66.46 is rent on a provisioned service. We pay it whether the marketing bot is
queried once a month or once a minute. Firm-wide HR adoption does **not** increase that
number.

What firm-wide adoption *does* increase is the **semantic ranking** allowance and the
**AI model** usage. Those are addressed in sections 5 and 7.

---

## 4. Why the Two Bots Have Opposite Usage Patterns

| | Marketing bot | HR bot |
|---|---|---|
| Audience | 5-10 people | **The entire firm** |
| Frequency | Occasionally | Routine: benefits, PTO, onboarding, policy |
| Sensitivity of content | Low | Moderate (company-wide HR policy) |

This difference is the honest argument *against* sharing, and it is worth taking
seriously. But it lands on one specific limit, not on the $66.46, so it can be addressed
far more cheaply than by buying a second service.

---

## 5. The Real Constraint: Semantic Ranking Allowance

The bot's most important safety feature is that it **refuses to answer when it is not
confident**. Technically, it does this by asking the search service to score how well
each document actually answers the question, then declining to answer if no document
scores highly enough.

That scoring feature is called semantic ranking, and it runs on **every single question**.
It is what keeps the bot from contradicting the handbook.

**The free allowance is 1,000 semantically ranked questions per month, per search service.**

At firm-wide scale, 1,000 per month is roughly **45 questions per working day** across all
employees. A firm-wide HR assistant could plausibly pass that in its first month.

### Why this matters more than money

If we stay on the free allowance and exceed it, the scoring feature stops responding.
The bot then loses the input its confidence gate depends on. **That is a correctness risk,
not just a billing surprise** — precisely the failure mode this project exists to prevent.

### What the paid plan actually costs

Confirmed against the Azure Retail Prices API for our region (West US 3):

**$1.00 per 1,000 semantic queries**, with the first 1,000 per month free.

| Questions per month | Semantic cost |
|---|---|
| 1,000 | $0 (free allowance) |
| 1,500 | $0.50 |
| 3,000 | $2.00 |
| 5,000 | $4.00 |
| 10,000 | $9.00 |

At roughly 300 employees, even heavy adoption of 10 questions per person per month
(3,000 questions) costs **$2.00/month**.

This reframes the decision entirely. The choice is not "free versus paid," because the
paid plan is also free below 1,000. The choice is:

- **Free plan:** $0, but at 1,000 requests semantic ranking is refused and the confidence
  gate loses its input, mid-month, without warning.
- **Standard plan:** $0 below 1,000, then $1 per additional 1,000, and it never breaks.

For one or two dollars a month we remove a correctness cliff from a bot whose entire
purpose is not contradicting the handbook.

**This risk exists whether or not we share the service.** Sharing simply means it arrives
sooner, because marketing's questions draw from the same 1,000.

---

## 6. The Decision: Share or Buy a Second Search Service

The existing service is on the Basic tier at the smallest possible configuration. It
cannot be made cheaper. Below Basic, semantic ranking is not offered at all, so the
confidence gate would not work.

The existing service allows **15 separate document collections**. The marketing bot uses
**7**. HR needs **1**.

### Option A — Share the existing service

| | |
|---|---|
| Added fixed cost | **$0** |
| Capacity | 7 of 15 collections used; HR content is megabytes, not gigabytes |
| Semantic allowance | **Shared** with the marketing bot |
| Risk | A problem with HR content reindexing could affect the marketing bot |

### Option B — Dedicated HR search service

| | |
|---|---|
| Added fixed cost | **+$66.46/month (~$800/year)** |
| Semantic allowance | HR gets its own |
| Risk | Fully isolated from the marketing bot |
| Matches original design | Yes |

### Option C — Share now, separate later if warranted (recommended)

Start shared. Watch actual question volume and storage. Move HR to its own service only
if the shared allowance or performance becomes a genuine problem.

**Reversing this later is inexpensive.** The content pipeline already runs separately from
the bot, and the service name is a configuration setting rather than something written
into the code. Splitting later means re-uploading the HR documents and changing one
setting, not rebuilding anything.

---

## 7. Recommendation

**Adopt Option C, with two conditions:**

1. **Move semantic ranking to its paid plan before firm-wide rollout.** On the free
   allowance, exceeding 1,000 questions degrades the bot's confidence gate, which is its
   core safety guarantee. Paying per 1,000 questions is dramatically cheaper than a
   dedicated service and eliminates a correctness cliff.
2. **Set an Azure budget alert** on the shared resource group so any overage is visible
   early rather than on a month-end invoice.

**Reasoning:** the $66.46 buys isolation, not capability. The bot behaves identically
either way. During a pilot, with HR content that is explicitly company-wide and
non-sensitive, and with fewer than half the available document collections in use, that
isolation is not worth $800/year.

**One condition would change this recommendation.** If HR content later includes
per-employee personal data (pay, PTO balances, reviews), that argues for a separate
service on access-control grounds regardless of cost. That work is already deferred to
phase 2, so the decision can be revisited then.

---

## 8. Projected Monthly Cost After Launch

Under the recommendation:

| Item | Monthly |
|---|---|
| Search service tier (shared, unchanged) | $0 added |
| Semantic ranking, paid plan | **~$0-2** at 300 employees |
| Hosting (HR runs on the existing plan) | $0 added |
| Teams bot registration | $0 |
| Document + feedback storage | under $1 |
| Monitoring | $0-5 |
| Azure OpenAI (the AI model) | Usage-based — see below |
| **Added fixed cost** | **~$1-6** |

Total firm spend stays near today's $77.63 plus AI usage, rather than the roughly $144
the original dedicated design implied.

### The AI model cost cannot be responsibly estimated yet

Two things are unresolved:

1. **No chat model is deployed yet.** The shared AI resource currently has exactly one
   model available (GPT-4o), and it is not the one the design specifies.
2. **The specified model is a "reasoning" model.** These do internal deliberation before
   answering, and that deliberation is billed. Cost per question can be several times
   that of a conventional model for the same visible answer. This single choice moves the
   AI line item materially.

Rough shape per question: a few thousand units of input (the retrieved policy text plus
instructions) and a few hundred of output. At pilot volumes this is likely a small number
of dollars per month, but that estimate is not firm until the model is chosen.

**A related item for IT:** internal notes indicate GPT-4o was scheduled for retirement in
March 2026, which has passed, yet it remains the only model deployed and the marketing bot
depends on it. Worth confirming that the marketing bot is not quietly running on
borrowed time.

---

## 9. What Is Verified and What Is Not

In the interest of not presenting estimates as facts:

**Confirmed directly against our live Azure subscription:** every dollar figure in
sections 2, all resource inventories, service tiers and sizes, and which applications run
on which plan.

**Confirmed against current Microsoft documentation (dated August 2026):** the Basic tier
capacity limits; that the semantic ranking free allowance is 1,000 requests per month;
that semantic ranking requires Basic tier or above; and the 0-4 scoring scale the bot's
confidence threshold relies on.

**Confirmed against the Azure Retail Prices API** (live pricing endpoint, West US 3,
queried August 28, 2026):

| Meter | Price |
|---|---|
| Basic Unit | **$0.101 per hour** = ~$73.73/month at 730 hours |
| Semantic Ranker queries | **$1.00 per 1,000** |

The $0.101/hour figure resolves an earlier open question: it confirms the $73.73/month
list price, and our observed $66.46 is a partial month rather than a discount.

**Still not confirmed:**

- **Whether our search service qualifies for newer, higher storage limits**, which depends
  on when it was originally created. Either way, capacity is adequate for HR content.
- **Whether the query-rewrite feature, if enabled, counts as one semantic request or up to
  ten.** It expands a question into as many as 10 variants. At $1 per 1,000 this is
  financially trivial, but it matters for staying under the free allowance. The bot does
  not use query rewrite unless we deliberately enable it.

---

## 10. Decisions Already Taken

- **August 28, 2026** — Deleted an idle App Service Plan that was billing $11.17/month
  with no applications on it. The HR bot runs on the existing shared plan.
- **August 28, 2026** — Confirmed the shared plan hosts four applications, not three as
  previously documented: the marketing bot, the Cornerstone dashboard, the HR bot, and the
  RAT audit tool.

---

## 11. Open Decisions

| Decision | Recommendation | Owner |
|---|---|---|
| Share the search service, or buy a dedicated one | Share (Option C) | CFO / IT |
| Semantic ranking: free allowance or paid plan | **Paid** ($1/1,000, free under 1,000) | IT |
| Which AI model to deploy | Pending — drives cost and latency | IT |
| Document storage: reuse existing or create new | Either; cost is negligible | IT |
| Budget alert threshold | Set one | IT |
