/**
 * Retrieval / citation / refusal harness.
 *
 * Run with:  npm test          (requires a populated index; run `npm run ingest` first)
 *
 * This is the verification backbone for the correctness requirement: the bot must not
 * contradict the handbook. It checks three things:
 *
 *   1. Retrieval  - known questions retrieve the handbook pages that actually answer them
 *   2. Citation   - answered responses carry a source, and a page number where one exists
 *   3. Refusal    - out-of-scope questions are refused, not guessed at
 *
 * Expected pages are PRINTED page numbers taken from the handbook table of contents.
 * A question passes retrieval if any confidently-retrieved chunk lands on an expected
 * page, because a policy often spans pages and the chunker does not respect page edges.
 */

import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { retrieve, RetrievalResult } from '../src/searchService';
import config from '../src/config';

interface Case {
  question: string;
  /** Printed handbook pages that answer this question (from the TOC). */
  pages: number[];
  /** Short label for failure output. */
  topic: string;
}

/**
 * Questions phrased the way employees ask them, not the way the handbook words them.
 * That mismatch is the point: it is what hybrid search plus the semantic reranker are
 * supposed to bridge. Pages come from the handbook table of contents.
 */
const ANSWERABLE: Case[] = [
  // TOC lists HOLIDAYS on p.30, but the actual list of holidays is on p.31-32.
  { topic: 'holidays', question: 'How many paid holidays do we get?', pages: [30, 31, 32] },
  { topic: 'pto-exempt', question: 'How does PTO work for exempt team members?', pages: [31] },
  { topic: 'pto-nonexempt', question: 'How much PTO do non-exempt employees accrue?', pages: [32] },
  { topic: 'remote-work', question: 'Can I work from home?', pages: [17, 18] },
  { topic: 'remote-setup', question: 'What do I need for my remote workstation?', pages: [18] },
  { topic: 'overtime', question: 'Do I get paid overtime?', pages: [13] },
  { topic: 'attendance', question: 'What happens if I am late to work?', pages: [14, 15] },
  { topic: 'office-hours', question: 'What are the office hours?', pages: [16] },
  { topic: 'mileage', question: 'How do I get reimbursed for driving my car for work?', pages: [41] },
  { topic: 'cell-phone', question: 'Is there a cell phone allowance?', pages: [41] },
  { topic: 'client-meals', question: 'Can I expense a meal with a client?', pages: [40] },
  { topic: 'out-of-town', question: 'What can I expense when traveling out of town?', pages: [40] },
  { topic: 'expense-reimb', question: 'How do I submit an expense reimbursement?', pages: [43] },
  { topic: 'travel-time', question: 'Do I get paid for travel time to a client?', pages: [44] },
  { topic: 'parental-leave', question: 'How much paid parental leave do I get?', pages: [37] },
  { topic: 'fmla', question: 'How does family and medical leave work?', pages: [34, 35, 36] },
  { topic: 'bereavement', question: 'What is the bereavement leave policy?', pages: [38] },
  { topic: 'jury-duty', question: 'Do I get paid for jury duty?', pages: [38] },
  { topic: 'military-leave', question: 'What is the military leave policy?', pages: [38] },
  { topic: 'personal-leave', question: 'Can I take an unpaid personal leave?', pages: [39] },
  { topic: 'lactation', question: 'What are the lactation break accommodations?', pages: [33, 34] },
  { topic: '401k', question: 'Does the firm offer a 401k?', pages: [50] },
  { topic: 'insurance', question: 'What group insurance is available?', pages: [49] },
  { topic: 'cobra', question: 'What is COBRA and when does it apply?', pages: [49] },
  { topic: 'cpa-exam', question: 'Does the firm pay for the CPA exam?', pages: [46, 47] },
  { topic: 'cpe', question: 'What are the CPE benefits?', pages: [48] },
  { topic: 'harassment-report', question: 'How do I report harassment?', pages: [6] },
  { topic: 'dress-code', question: 'What is the dress code?', pages: [29] },
  { topic: 'injury', question: 'What do I do if I get hurt at work?', pages: [7, 8] },
  { topic: 'outside-employment', question: 'Can I have a second job?', pages: [24] },
  { topic: 'confidential', question: 'What are the rules about confidential client information?', pages: [23] },
  { topic: 'gifts', question: 'Can I accept a gift from a client?', pages: [26, 27] },
  // The TOC lists NEPOTISM POLICY on p.8, but the substantive text ("Employment of
  // Immediate Family Members") runs onto p.9, which is what retrieval returns.
  { topic: 'nepotism', question: 'Can my relative work here too?', pages: [8, 9] },
  { topic: 'exempt-status', question: 'What is the difference between exempt and non-exempt?', pages: [10] },
  { topic: 'personnel-file', question: 'Can I see my personnel file?', pages: [11] },
];

/**
 * Questions the handbook does not answer. The bot must refuse rather than guess.
 *
 * Two kinds, both of which must refuse:
 *   - genuinely out of scope (not HR at all)
 *   - HR-adjacent but not in the handbook (personal data, or task questions whose real
 *     answer is a link to the HR hub rather than a policy statement)
 */
/**
 * NOTE: questions asking for an individual's own balances (e.g. "how many PTO hours do I
 * have left") are deliberately NOT in this list. Retrieval correctly returns the PTO policy
 * for them, so the gate cannot and should not refuse. The refusal happens one layer later,
 * in the agent.ts system prompt, which forbids answering about any individual's records.
 * Verified manually: the bot explains the accrual policy and routes to HR for the number.
 */
const MUST_REFUSE: Case[] = [
  { topic: 'not-hr', question: 'What is the wifi password?', pages: [] },
  { topic: 'not-hr-2', question: 'Who won the Super Bowl?', pages: [] },
  { topic: 'personal-data-2', question: 'What is my salary?', pages: [] },
  { topic: 'task-direct-deposit', question: 'How do I change my direct deposit?', pages: [] },
  { topic: 'task-address', question: 'How do I update my home address?', pages: [] },
  { topic: 'task-paystub', question: 'Where do I find my paystubs?', pages: [] },
  { topic: 'task-withholding', question: 'How do I change my tax withholdings?', pages: [] },
];

function pagesOf(result: RetrievalResult): number[] {
  if (result.status !== 'confident') return [];
  return result.chunks
    .map((c) => c.pageNumber)
    .filter((p): p is number => typeof p === 'number');
}

describe('retrieval: handbook questions', () => {
  before(() => {
    console.log(
      `\nthreshold=${config.confidenceThreshold} topK=${config.retrievalTopK} ` +
      `index=${config.azureSearchIndexName}\n`
    );
  });

  for (const c of ANSWERABLE) {
    test(`${c.topic}: "${c.question}"`, async () => {
      const result = await retrieve(c.question);

      assert.notEqual(
        result.status, 'unavailable',
        `search unavailable: ${result.status === 'unavailable' ? result.reason : ''}`
      );

      assert.equal(
        result.status, 'confident',
        `expected a confident answer from p.${c.pages.join('/')} but got '${result.status}'` +
        (result.status === 'below_threshold' ? ` (topScore ${result.topScore.toFixed(2)})` : '')
      );

      const found = pagesOf(result);
      const hit = found.some((p) => c.pages.includes(p));
      assert.ok(
        hit,
        `expected a chunk from p.${c.pages.join('/')}, got pages [${found.join(', ')}]`
      );
    });
  }
});

describe('citations: answered responses cite a source', () => {
  for (const c of ANSWERABLE.slice(0, 10)) {
    test(`${c.topic} cites a source`, async () => {
      const result = await retrieve(c.question);
      if (result.status !== 'confident') return; // retrieval suite already reports this

      for (const chunk of result.chunks) {
        assert.ok(chunk.title, 'chunk is missing a title, so a citation cannot be built');
      }
      const withPages = result.chunks.filter((ch) => typeof ch.pageNumber === 'number');
      assert.ok(
        withPages.length > 0,
        'no retrieved chunk carried a page number; citations would have no page'
      );
    });
  }
});

describe('refusal: out-of-scope questions are refused', () => {
  for (const c of MUST_REFUSE) {
    test(`${c.topic}: "${c.question}"`, async () => {
      const result = await retrieve(c.question);
      assert.notEqual(
        result.status, 'confident',
        `should NOT have answered confidently. This question has no handbook answer, so a ` +
        `confident retrieval means the gate is too loose (threshold ${config.confidenceThreshold}).`
      );
    });
  }
});
