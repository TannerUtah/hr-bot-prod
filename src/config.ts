function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optional(value: string | undefined): string | undefined {
  return value && value.length > 0 ? value : undefined;
}

// Numeric env var with a default. Throws on a non-numeric value so a typo fails fast
// rather than silently disabling the confidence gate.
function numberWithDefault(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.length === 0) return fallback;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Environment variable ${name} must be a number, got: ${value}`);
  }
  return parsed;
}

const config = {
  // --- Azure OpenAI (resource shared with the marketing bot; deployments are HR-specific) ---
  azureOpenAIKey: required('SECRET_AZURE_OPENAI_API_KEY', process.env.SECRET_AZURE_OPENAI_API_KEY),
  azureOpenAIEndpoint: required('AZURE_OPENAI_ENDPOINT', process.env.AZURE_OPENAI_ENDPOINT),
  // api-version supporting the gpt-5 reasoning model on Chat Completions. Overridable so a
  // bump is a config change, not a code change.
  azureOpenAIApiVersion: optional(process.env.AZURE_OPENAI_API_VERSION) ?? '2025-01-01-preview',
  // Deployment NAMES, never model version strings. Swapping models = redeploy + change these.
  azureOpenAIChatDeployment: required('AZURE_OPENAI_CHAT_DEPLOYMENT', process.env.AZURE_OPENAI_CHAT_DEPLOYMENT),
  // Used by the ingestion skillset/vectorizer (text-embedding-3-large). Query-time vectorization
  // is handled by the index's vectorizer, so the runtime path does not call this directly.
  azureOpenAIEmbeddingDeployment: required('AZURE_OPENAI_EMBEDDING_DEPLOYMENT', process.env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT),

  // --- gpt-5 reasoning controls ---
  // gpt-5 is a reasoning model: temperature / top_p / penalties are NOT supported and must
  // never be sent. Effort trades latency+cost for depth. 'low' suits grounded extractive
  // answering, where the chunks already contain the answer and little deliberation is needed.
  azureOpenAIReasoningEffort: optional(process.env.AZURE_OPENAI_REASONING_EFFORT) ?? 'low',
  // Ceiling on reasoning + visible answer tokens combined (reasoning tokens are hidden but
  // billed and counted here). Too low and the answer is truncated after reasoning consumes
  // the budget, so this stays generous.
  azureOpenAIMaxCompletionTokens: numberWithDefault(
    'AZURE_OPENAI_MAX_COMPLETION_TOKENS', process.env.AZURE_OPENAI_MAX_COMPLETION_TOKENS, 4000),

  // --- Azure AI Search (NEW dedicated service for HR) ---
  azureSearchApiKey: required('SECRET_AZURE_SEARCH_API_KEY', process.env.SECRET_AZURE_SEARCH_API_KEY),
  azureSearchServiceName: required('AZURE_SEARCH_SERVICE_NAME', process.env.AZURE_SEARCH_SERVICE_NAME),
  azureSearchEndpoint: `https://${required('AZURE_SEARCH_SERVICE_NAME', process.env.AZURE_SEARCH_SERVICE_NAME)}.search.windows.net`,
  // Single vectorized index (see design: one chunked index, not seven).
  azureSearchIndexName: required('AZURE_SEARCH_INDEX_NAME', process.env.AZURE_SEARCH_INDEX_NAME),
  // Semantic reranker configuration name defined on the index; required for the reranker score
  // that drives the confidence gate.
  azureSearchSemanticConfig: required('AZURE_SEARCH_SEMANTIC_CONFIG', process.env.AZURE_SEARCH_SEMANTIC_CONFIG),

  // --- Guardrails ---
  // Primary guardrail. Semantic reranker score (0-4 scale). Below this => refuse + route to HR,
  // no LLM guess. Starting value; tuned against the test harness in step 7.
  confidenceThreshold: numberWithDefault('HR_CONFIDENCE_THRESHOLD', process.env.HR_CONFIDENCE_THRESHOLD, 2.0),
  // How many chunks to retrieve and ground on. The semantic reranker only reranks the top 50
  // BM25/RRF results, so asking for more than a handful adds tokens without adding recall.
  retrievalTopK: numberWithDefault('HR_RETRIEVAL_TOP_K', process.env.HR_RETRIEVAL_TOP_K, 5),
  // Where employees are pointed on a refusal or an error. Human-readable.
  hrContact: optional(process.env.HR_CONTACT) ?? 'the HR team',

  // --- Storage (NEW account/containers for HR) ---
  azureStorageConnectionString: optional(process.env.AZURE_STORAGE_CONNECTION_STRING),
  // Ingestion source: HR PDFs / exported SharePoint pages are dropped here for the indexer.
  hrContentContainer: optional(process.env.HR_CONTENT_CONTAINER) ?? 'hr-content',
  // Thumbs up/down feedback CSV lands here.
  feedbackContainer: optional(process.env.FEEDBACK_CONTAINER) ?? 'feedback',

  // --- Identity (passthrough; used by Graph calls in userProfile.ts) ---
  azureTenantId: optional(process.env.AZURE_TENANT_ID || process.env.tenantId),
  azureClientId: optional(process.env.BOT_ID || process.env.AZURE_CLIENT_ID || process.env.clientId),
  azureClientSecret: optional(process.env.BOT_PASSWORD || process.env.SECRET_BOT_PASSWORD || process.env.AZURE_CLIENT_SECRET || process.env.clientSecret),
};

export default config;
