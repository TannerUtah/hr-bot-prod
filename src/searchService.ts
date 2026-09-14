import { SearchClient, AzureKeyCredential } from "@azure/search-documents";
import config from "./config";

// Shape of a chunk in hr-content-index. Field names must match what the indexer skillset
// writes; see ingest.ts / the index definition. Optional because a malformed or partially
// indexed document must not crash a turn.
export interface HrChunk {
  chunk?: string;
  title?: string;
  sourceUrl?: string;
  parentId?: string;
  // Printed page number from the handbook (not the PDF page position). Absent on front
  // matter, which is cited without a page.
  pageNumber?: number;
}

export interface RetrievedChunk {
  content: string;
  title: string;
  sourceUrl?: string;
  pageNumber?: number;
  rerankerScore: number;
}

// Outcome of a retrieval + confidence check. The caller never sees raw search results;
// it sees a decision. This keeps the confidence gate in one place instead of letting
// every call site re-implement the threshold comparison.
export type RetrievalResult =
  | { status: 'confident'; chunks: RetrievedChunk[]; topScore: number }
  | { status: 'below_threshold'; topScore: number }
  | { status: 'no_results' }
  | { status: 'unavailable'; reason: string };

let searchClient: SearchClient<HrChunk> | null = null;

function getSearchClient(): SearchClient<HrChunk> {
  if (!searchClient) {
    searchClient = new SearchClient<HrChunk>(
      config.azureSearchEndpoint,
      config.azureSearchIndexName,
      new AzureKeyCredential(config.azureSearchApiKey)
    );
  }
  return searchClient;
}

/**
 * Hybrid search (vector + keyword) with semantic reranking, then a confidence gate.
 *
 * Returns a decision, never a bare result list. Four outcomes:
 *   confident       - top reranker score >= threshold; safe to ground an answer on these
 *   below_threshold - retrieved something, but not confidently relevant => refuse
 *   no_results      - index returned nothing => refuse
 *   unavailable     - search or the reranker failed => refuse (FAIL CLOSED)
 *
 * The 'unavailable' case is deliberate. The reranker score is the primary guardrail
 * against contradicting the handbook, so when it cannot be obtained (search down,
 * semantic quota exhausted, misconfigured semantic config) the correct behavior is to
 * refuse and route to HR, never to answer ungated. See docs/stakeholders cost analysis
 * for why quota exhaustion is a realistic trigger.
 */
export async function retrieve(query: string): Promise<RetrievalResult> {
  // An empty search string is not charged by the semantic ranker and cannot produce a
  // meaningful reranker score, so short-circuit rather than issue a pointless query.
  if (!query || query.trim().length === 0) {
    return { status: 'no_results' };
  }

  let results;
  try {
    const client = getSearchClient();
    results = await client.search(query, {
      queryType: 'semantic',
      semanticSearchOptions: {
        configurationName: config.azureSearchSemanticConfig,
      },
      // Vector side of the hybrid query. The index's own vectorizer embeds the query text
      // server-side, so the bot never calls the embedding deployment at query time.
      vectorSearchOptions: {
        queries: [
          {
            kind: 'text',
            text: query,
            // Vector field on the index. Not part of HrChunk (never selected/returned), so
            // it is cast: the SDK types `fields` against the document shape, but this names
            // an index field rather than a field to retrieve.
            fields: ['textVector'] as any,
            kNearestNeighborsCount: 50,
          },
        ],
      },
      top: config.retrievalTopK,
      select: ['chunk', 'title', 'sourceUrl', 'parentId', 'pageNumber'],
    });
  } catch (error: any) {
    // Do not log the query itself: employee HR questions are sensitive and must not
    // land in App Service console logs.
    const reason = error?.message || 'search request failed';
    console.error('Search unavailable:', reason);
    return { status: 'unavailable', reason };
  }

  const chunks: RetrievedChunk[] = [];
  try {
    for await (const result of results.results) {
      const score = (result as any).rerankerScore;

      // No reranker score means semantic ranking did not run, even though the request
      // succeeded. Without it the gate has no input, so fail closed rather than fall
      // back to the BM25/RRF score, which is on a different scale and not calibrated
      // against confidenceThreshold.
      if (typeof score !== 'number') {
        console.error('Semantic reranker score missing from results; failing closed.');
        return {
          status: 'unavailable',
          reason: 'reranker score unavailable (check semantic configuration and quota)',
        };
      }

      const doc = result.document;
      if (!doc?.chunk) continue;

      chunks.push({
        content: doc.chunk,
        title: doc.title || 'HR document',
        sourceUrl: doc.sourceUrl,
        pageNumber: doc.pageNumber,
        rerankerScore: score,
      });
    }
  } catch (error: any) {
    const reason = error?.message || 'failed to read search results';
    console.error('Search result iteration failed:', reason);
    return { status: 'unavailable', reason };
  }

  if (chunks.length === 0) {
    return { status: 'no_results' };
  }

  // Results arrive in descending reranker order, but do not rely on that: take the max.
  const topScore = Math.max(...chunks.map((c) => c.rerankerScore));

  if (topScore < config.confidenceThreshold) {
    return { status: 'below_threshold', topScore };
  }

  // Drop chunks that individually fall below the gate. The top chunk clearing the bar
  // does not make a weak fourth chunk safe to ground on, and every chunk sent to the
  // model is a chunk it may cite.
  const confident = chunks.filter((c) => c.rerankerScore >= config.confidenceThreshold);

  return { status: 'confident', chunks: confident, topScore };
}
