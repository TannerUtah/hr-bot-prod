/**
 * Offline ingestion: HR handbook PDF -> per-page blobs -> Azure AI Search index.
 *
 * Run with:  npx ts-node src/ingest.ts
 *
 * This is a separate lifecycle from the bot. It is not called at runtime; it is run by
 * hand when HR publishes a revised handbook.
 *
 * Why per-page blobs instead of handing the whole PDF to the blob indexer:
 * citations must carry a page number. The blob indexer treats a PDF as one continuous
 * document, so page boundaries are lost during extraction. Splitting first is the only
 * way to attach a page number to each chunk.
 *
 * The handbook is a real text PDF (not scanned), so no OCR is involved.
 */

import { BlobServiceClient } from "@azure/storage-blob";
import {
  SearchIndexClient,
  SearchIndexerClient,
  AzureKeyCredential,
  SearchIndex,
  SearchIndexer,
  SearchIndexerSkillset,
  SearchIndexerDataSourceConnection,
  SplitSkill,
  AzureOpenAIEmbeddingSkill,
} from "@azure/search-documents";
import config from "./config";

const INDEX_NAME = config.azureSearchIndexName;
const SEMANTIC_CONFIG = config.azureSearchSemanticConfig;
const DATA_SOURCE_NAME = `${INDEX_NAME}-blob-ds`;
const SKILLSET_NAME = `${INDEX_NAME}-skillset`;
const INDEXER_NAME = `${INDEX_NAME}-indexer`;

// Chunk size for the Text Split skill. Policy prose sits comfortably here: large enough
// to keep a whole policy statement intact, small enough that the reranker sees a focused
// passage rather than several unrelated policies averaged together. Pages average ~2,000
// characters, so most pages are one or two chunks.
const CHUNK_SIZE = 2000;
const CHUNK_OVERLAP = 400;

/**
 * Index schema.
 *
 * `pageNumber` is the PRINTED page number from the handbook, not the PDF page position.
 * They differ: the front matter uses roman numerals, so PDF page 12 is printed "8". The
 * citation must match what the employee sees on the page.
 */
function buildIndex(): SearchIndex {
  return {
    name: INDEX_NAME,
    fields: [
      // Index projections generate this key per chunk. The keyword analyzer keeps the
      // generated key as a single token; an analyzer is only valid on a searchable field,
      // hence searchable: true here even though the key is never queried directly.
      { name: "id", type: "Edm.String", key: true, searchable: true, analyzerName: "keyword" },
      { name: "chunk", type: "Edm.String", searchable: true, analyzerName: "en.microsoft" },
      { name: "title", type: "Edm.String", searchable: true, filterable: true },
      { name: "sourceUrl", type: "Edm.String", filterable: false, searchable: false },
      // Associates each chunk with its source page blob. Required by index projections:
      // must be a filterable string and must not be the key.
      { name: "parentId", type: "Edm.String", filterable: true },
      { name: "pageNumber", type: "Edm.Int32", filterable: true, sortable: true },
      {
        name: "textVector",
        type: "Collection(Edm.Single)",
        searchable: true,
        // text-embedding-3-large emits 3072 dimensions. Must match the deployment, or
        // indexing fails.
        vectorSearchDimensions: 3072,
        vectorSearchProfileName: "hr-vector-profile",
      },
    ],
    vectorSearch: {
      algorithms: [{ name: "hr-hnsw", kind: "hnsw" }],
      profiles: [
        {
          name: "hr-vector-profile",
          algorithmConfigurationName: "hr-hnsw",
          vectorizerName: "hr-vectorizer",
        },
      ],
      // The vectorizer embeds the QUERY at search time, server-side. This is why the bot
      // never calls the embedding deployment itself (see searchService.ts). It must use
      // the same model as ingestion or the vectors are not comparable.
      vectorizers: [
        {
          vectorizerName: "hr-vectorizer",
          kind: "azureOpenAI",
          parameters: {
            resourceUrl: config.azureOpenAIEndpoint,
            deploymentId: config.azureOpenAIEmbeddingDeployment,
            modelName: "text-embedding-3-large",
            apiKey: config.azureOpenAIKey,
          },
        },
      ],
    },
    // Drives @search.rerankerScore, which is the bot's confidence gate. Without this
    // configuration the gate has no input and searchService fails closed.
    semanticSearch: {
      configurations: [
        {
          name: SEMANTIC_CONFIG,
          prioritizedFields: {
            titleField: { name: "title" },
            contentFields: [{ name: "chunk" }],
          },
        },
      ],
    },
  };
}

function buildSkillset(): SearchIndexerSkillset {
  // pageOverlapLength is supported by the REST API and by the SDK's internal generated
  // model, but it is missing from the public SplitSkill type in @azure/search-documents
  // 12.2.0. The cast keeps the overlap: without it, a policy split across a chunk boundary
  // loses its beginning or end, and the reranker scores the fragment lower than it should.
  const split = {
    odatatype: "#Microsoft.Skills.Text.SplitSkill",
    name: "split",
    context: "/document",
    textSplitMode: "pages",
    maxPageLength: CHUNK_SIZE,
    pageOverlapLength: CHUNK_OVERLAP,
    inputs: [{ name: "text", source: "/document/content" }],
    outputs: [{ name: "textItems", targetName: "chunks" }],
  } as SplitSkill;

  const embed: AzureOpenAIEmbeddingSkill = {
    odatatype: "#Microsoft.Skills.Text.AzureOpenAIEmbeddingSkill",
    name: "embed",
    context: "/document/chunks/*",
    resourceUrl: config.azureOpenAIEndpoint,
    deploymentId: config.azureOpenAIEmbeddingDeployment,
    modelName: "text-embedding-3-large",
    apiKey: config.azureOpenAIKey,
    inputs: [{ name: "text", source: "/document/chunks/*" }],
    outputs: [{ name: "embedding", targetName: "vector" }],
  };

  return {
    name: SKILLSET_NAME,
    description: "Split HR handbook pages into chunks and embed them.",
    skills: [split, embed],
    // Index projections make each CHUNK its own search document. Without them, the indexer
    // tries to write every chunk's vector into one document's textVector field, which the
    // service rejects: an array of vectors is not Collection(Edm.Single).
    //
    // Parent fields (title, sourceUrl, pageNumber) are repeated onto each chunk so a chunk
    // carries everything a citation needs without a query-time join.
    indexProjection: {
      selectors: [
        {
          targetIndexName: INDEX_NAME,
          // Associates each chunk with its source page blob. Must not appear in mappings.
          parentKeyFieldName: "parentId",
          sourceContext: "/document/chunks/*",
          mappings: [
            { name: "chunk", source: "/document/chunks/*" },
            { name: "textVector", source: "/document/chunks/*/vector" },
            { name: "title", source: "/document/title" },
            { name: "sourceUrl", source: "/document/sourceurl" },
            { name: "pageNumber", source: "/document/pagenumber" },
          ],
        },
      ],
      // Chunks are the search target. Without this, the indexer also writes one parent
      // document per page with null chunk fields, polluting the index with documents that
      // can never usefully match.
      parameters: { projectionMode: "skipIndexingParentDocuments" },
    },
  };
}

function buildIndexer(): SearchIndexer {
  return {
    name: INDEXER_NAME,
    dataSourceName: DATA_SOURCE_NAME,
    targetIndexName: INDEX_NAME,
    skillsetName: SKILLSET_NAME,
    parameters: {
      configuration: {
        dataToExtract: "contentAndMetadata",
        parsingMode: "default",
      },
    },
    // No fieldMappings or outputFieldMappings: the skillset's index projection handles all
    // field mapping, and every chunk-level field must be mapped there explicitly. Blob
    // metadata (title, sourceurl, pagenumber) is read straight from /document/* by the
    // projection, since blob metadata surfaces as document-level properties.
  };
}

async function main(): Promise<void> {
  if (!config.azureStorageConnectionString) {
    throw new Error("AZURE_STORAGE_CONNECTION_STRING is required for ingestion.");
  }

  const credential = new AzureKeyCredential(config.azureSearchApiKey);
  const indexClient = new SearchIndexClient(config.azureSearchEndpoint, credential);
  const indexerClient = new SearchIndexerClient(config.azureSearchEndpoint, credential);

  // Some schema changes (key field, analyzer, vector dimensions) cannot be applied to an
  // existing index. Pass --recreate to drop and rebuild rather than hitting an opaque
  // update error. Safe here: the index is derived entirely from the blobs, so nothing is
  // lost that a re-run does not rebuild.
  if (process.argv.includes("--recreate")) {
    console.log(`Deleting index '${INDEX_NAME}' (--recreate)...`);
    try {
      await indexClient.deleteIndex(INDEX_NAME);
    } catch (error: any) {
      if (error?.statusCode !== 404) throw error;
      console.log("  (index did not exist)");
    }
  }

  console.log(`Creating or updating index '${INDEX_NAME}'...`);
  await indexClient.createOrUpdateIndex(buildIndex());

  console.log(`Creating or updating data source '${DATA_SOURCE_NAME}'...`);
  const dataSource: SearchIndexerDataSourceConnection = {
    name: DATA_SOURCE_NAME,
    type: "azureblob",
    connectionString: config.azureStorageConnectionString,
    container: { name: config.hrContentContainer },
  };
  await indexerClient.createOrUpdateDataSourceConnection(dataSource);

  console.log(`Creating or updating skillset '${SKILLSET_NAME}'...`);
  await indexerClient.createOrUpdateSkillset(buildSkillset());

  console.log(`Creating or updating indexer '${INDEXER_NAME}'...`);
  await indexerClient.createOrUpdateIndexer(buildIndexer());

  console.log(`Running indexer '${INDEXER_NAME}'...`);
  await indexerClient.runIndexer(INDEXER_NAME);

  console.log(
    `\nIndexer started. It runs asynchronously; check status with:\n` +
    `  az search ... or the portal, indexer '${INDEXER_NAME}'.\n` +
    `Upload page blobs first with 'npm run ingest:split' if you have not already.`
  );
}

main().catch((error) => {
  console.error("Ingestion failed:", error?.message || error);
  process.exit(1);
});
