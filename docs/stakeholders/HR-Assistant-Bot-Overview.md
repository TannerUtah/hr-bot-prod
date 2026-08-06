# Tanner HR Assistant Bot
### Overview for HR Stakeholders

**Prepared for:** Tanner HR Manager, HR Team, Payroll, and Finance (CFO)
**Date:** July 28, 2026
**Status:** For review and approval
**Version:** 1.0 (first release, "v1")

---

## 1. At a Glance

The **HR Assistant Bot** is a chat assistant that lives inside **Microsoft Teams**. Employees
can ask it everyday HR questions in plain language ("How many vacation days do I get?", "How do
I enroll in benefits?") and get a clear answer **drawn straight from Tanner's official HR
documents**, with a link back to the source document every time.

Its most important feature is what it *won't* do: if it isn't confident the answer is in our
official documents, it will **not guess**. It says so and points the employee to HR. This keeps
the bot from ever giving out information that contradicts the employee handbook.

| | |
|---|---|
| **What it is** | A Teams chat assistant that answers general HR policy and procedure questions using Tanner's own documents, and always shows its sources. |
| **What it is not** | It is not a replacement for HR staff, it does not access personal employee records (PTO balances, pay, etc.) in this first version, and it never makes up answers. |

---

## 2. What the Bot Does

An employee opens a chat with the assistant in Teams, exactly like messaging a coworker, and
types a question. The bot finds the relevant passage in Tanner's HR documents and answers in a
few sentences, with a link to the source. It can also handle follow-up questions in the same
conversation, and employees can give a quick thumbs up or thumbs down so we can see how it's
doing.

**Example exchanges:**

> **Employee:** How many paid holidays does Tanner observe?
> **Bot:** Tanner observes 11 paid company holidays per year. You can see the full list and the
> observed dates in the Employee Handbook.
> *Source: Employee Handbook (2026), Section 4 — Holidays*

> **Employee:** How do I sign up for the dental plan?
> **Bot:** Benefits enrollment is done through the annual open-enrollment portal, or within 30
> days of your start date. Here are the step-by-step instructions.
> *Source: Benefits Enrollment Guide, "Getting Started"*

> **Employee:** What's the current balance of my vacation days?
> **Bot:** I'm not able to look up personal account details like your individual PTO balance.
> Please contact HR and they can help you with that.

That last example is the bot working exactly as designed: it recognizes a question it should not
answer and routes the employee to a person instead of guessing.

---

## 3. What It Won't Do (This First Version)

To keep the first release safe, reliable, and quick to deliver, some things are intentionally
left out of v1. None of these are permanent limits, most are planned for a later phase once the
foundation is proven.

| Not in v1 | Why |
|---|---|
| **Personal or payroll data** (individual PTO balances, pay, tax, or any employee-specific record) | The bot has no connection to payroll or the HR system of record and cannot see any individual's data. Answering these safely requires a secure live connection plus per-person access controls and audit logging, which is a deliberate later phase. For v1, payroll and personal questions always go to a person. |
| **Automatic document updates** | When HR content changes, documents are refreshed through a controlled, managed step rather than syncing automatically. This keeps full control over what the bot knows. |
| **Sensitive or restricted documents** | v1 only uses company-wide, non-confidential HR content that any employee is allowed to see. Documents with restricted access are out of scope until per-document permissions are added. |
| **Long-term memory of conversations** | The bot handles follow-ups within a single conversation but does not permanently store chat history in v1. |

---

## 4. Guardrails & Trustworthiness

This is the part that matters most for HR, so it is worth spelling out plainly. The bot is built
around four promises:

1. **Answers only from Tanner's official documents.** The bot cannot pull from the open internet
   or from general knowledge. It can only use the HR documents we give it. If the answer isn't in
   those documents, it doesn't have an answer.

2. **Always cites its source.** Every answer includes the document it came from, so employees (and
   HR) can verify it and read the full context.

3. **Refuses when unsure, instead of guessing.** The bot measures how confident it is that it
   found the right information. If that confidence is low, it declines to answer and points the
   employee to HR. A "no answer" is always preferred over a wrong answer.

4. **Never contradicts the handbook.** Because the bot may only repeat what is in the official
   documents and must cite them, it cannot invent a policy or state something the handbook doesn't
   say.

Together these mean the realistic worst case is the bot occasionally saying "I don't have that,
please contact HR" when it actually could have answered. That is a safe failure. The unsafe
failure, confidently giving a wrong policy answer, is what the design specifically guards against.

---

## 5. Knowledge Base

The bot's knowledge comes entirely from a defined set of Tanner HR documents. The list below is a
**starting point for HR to confirm and complete** — nothing is included unless HR approves it.

*Representative document set (to be confirmed by HR):*

- Employee Handbook
- Benefits Guide / Benefits Enrollment Guide
- PTO & Leave Policy
- Code of Conduct
- Expense & Reimbursement Policy
- Onboarding / New Hire documents
- Holiday schedule

**Keeping it current.** When a policy changes, HR provides the updated document and we refresh the
bot's knowledge through a controlled update step. Until that refresh happens, the bot keeps citing
the previous version, so its answers always match a real, known document rather than drifting.
There is no risk of the bot silently learning something HR did not approve.

---

## 6. How It Works (In Plain English)

The simplest way to picture the bot is as a **very fast, very literal librarian**.

When an employee asks a question, the bot does three things:

1. **Finds the right passage.** It searches across all the approved HR documents for the sections
   most relevant to the question, the way a librarian pulls the right pages off the shelf.
2. **Checks its confidence.** It asks itself, "Did I actually find a good match?" If not, it stops
   here and refers the employee to HR.
3. **Answers from those pages only.** If it did find a good match, it writes a short, clear answer
   using *only* those pages, and attaches the source.

```
   Employee asks a question in Teams
                 │
                 ▼
   Search Tanner's HR documents for the relevant passages
                 │
                 ▼
   Confident it found a good match?
        │                     │
        │ No                  │ Yes
        ▼                     ▼
   "I don't have that,   Write a short answer using ONLY
    please contact HR"    those passages + attach the source
```

Everything runs inside Tanner's own secure Microsoft cloud environment. The "answer writing" step
uses a secure AI model hosted within Tanner's Microsoft account, so questions and documents stay
within Tanner's environment and are not sent to any public AI service.

---

## 7. Where It Lives (Deployment)

- **For employees:** it appears as a chat assistant inside **Microsoft Teams**, which everyone
  already uses. There is nothing new to install or learn.
- **Hosting:** it runs on Tanner's **Microsoft Azure** cloud, in Tanner's own tenant, alongside
  our other internal tools. HR content and employee questions stay inside Tanner's environment.
- **Access:** available to Tanner employees through Teams. It is an internal tool, not public.
- **Rollout control:** it can be released first to a small pilot group, then to the whole company,
  so we can confirm it's working well before a broad launch.

### Cost (for Finance)

The bot runs on Tanner's existing Microsoft Azure account, so there is **no per-employee software
license** to buy. Ongoing cost has two parts:

- **Hosting** — a modest, predictable monthly charge for the cloud services that run the bot and
  store the documents. It shares infrastructure with existing internal tools where possible to
  keep this low.
- **AI usage** — a usage-based charge that scales with how many questions employees ask. Because
  each HR question is small, this is expected to be minor at Tanner's scale, and it can be
  monitored and capped.

There are no upfront licensing fees. A specific monthly estimate can be provided once the final
document set and expected question volume are confirmed, which is one reason we start with a small
pilot before company-wide rollout.

---

## 8. Testing & Quality

Because the bot speaks for HR, it is checked against a set of known questions **before anyone
relies on it**. Testing confirms three things:

1. **It finds the right information** — for a list of real HR questions, it retrieves the correct
   source documents.
2. **It cites its sources** — every answer it gives includes a working link to the document it
   came from.
3. **It refuses correctly** — for questions it should not answer (out of scope, or not covered in
   the documents), it declines and routes to HR rather than guessing.

This testing is repeated whenever documents are updated, so quality is verified on an ongoing
basis, not just once at launch. During the pilot, HR testers also try real questions and flag
anything that looks off.

---

## 9. Timeline (Estimate)

The phases below are an **effort estimate pending approval**, not fixed calendar dates. Durations
assume the knowledge-base documents are ready and one person is building.

| Phase | What happens | Rough duration |
|---|---|---|
| **1. Build** | Set up the secure cloud environment, load the approved documents, and build the chat assistant and its guardrails. | ~2–3 weeks |
| **2. Testing** | Run the question/citation/refusal checks; fix issues. | ~1–2 weeks |
| **3. Pilot** | Release to a small HR-selected group; gather real feedback; adjust. | ~2 weeks |
| **4. Rollout** | Publish to all employees in Teams; monitor feedback. | ~1 week |

**Total: roughly 6–8 weeks** from approval to full rollout, depending on document readiness and
pilot feedback.

---

## 10. Privacy & Data

- **What it reads:** only the HR documents HR approves for it. These are company-wide,
  non-confidential documents in v1.
- **What it stores:** thumbs up/down feedback (to help us improve answers) and temporary
  conversation context so it can handle follow-up questions. It does **not** permanently store
  chat transcripts in v1.
- **What it does not touch:** personal employee records, pay, or individual PTO balances. Those
  are out of scope for v1 and would require additional access controls and audit logging before
  ever being added.
- **Where the data goes:** everything stays inside Tanner's own Microsoft cloud environment.
  Employee questions and HR documents are not sent to any public or third-party AI service.

---

## 11. What We Need From HR

To move forward, we're asking HR to:

1. **Confirm the document set** — review the knowledge-base list in Section 5 and tell us the
   final set of documents the bot should use.
2. **Designate pilot testers** — name a small group of HR team members to try the bot during the
   pilot phase and give feedback.
3. **Approve to proceed** — give the go-ahead to begin the build.

---

*This document describes the planned first version (v1) of the Tanner HR Assistant Bot. Features
noted as out of scope are candidates for later phases and would be planned and reviewed
separately.*
