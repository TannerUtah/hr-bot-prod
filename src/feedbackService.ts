import { BlobServiceClient, AppendBlobClient, ContainerClient } from "@azure/storage-blob";
import config from "./config";

// Container name comes from config (feedbackContainer) so it stays consistent with the rest
// of the app; everything else is the marketing bot's proven append-blob CSV writer, unchanged.
const CONTAINER_NAME = config.feedbackContainer;
const BLOB_NAME = "feedback.csv";
const CSV_HEADER = "timestamp,userId,responseId,rating,reason,userMessage,botResponse\n";

let blobServiceClient: BlobServiceClient | null = null;
let initPromise: Promise<AppendBlobClient> | null = null;

function getBlobServiceClient(): BlobServiceClient | null {
  if (!config.azureStorageConnectionString) return null;
  if (!blobServiceClient) {
    blobServiceClient = BlobServiceClient.fromConnectionString(config.azureStorageConnectionString);
  }
  return blobServiceClient;
}

function ensureContainerAndBlob(): Promise<AppendBlobClient> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const svc = getBlobServiceClient();
    if (!svc) throw new Error("AZURE_STORAGE_CONNECTION_STRING not set");

    const containerClient: ContainerClient = svc.getContainerClient(CONTAINER_NAME);
    await containerClient.createIfNotExists();

    const appendBlobClient = containerClient.getAppendBlobClient(BLOB_NAME);
    try {
      await appendBlobClient.getProperties();
    } catch {
      await appendBlobClient.create();
      await appendBlobClient.appendBlock(CSV_HEADER, Buffer.byteLength(CSV_HEADER));
    }
    return appendBlobClient;
  })();

  initPromise.catch(() => { initPromise = null; });
  return initPromise;
}

function escapeCsvField(value: string): string {
  if (!value) return "";
  const escaped = value.replace(/"/g, '""');
  if (escaped.includes(",") || escaped.includes('"') || escaped.includes("\n")) {
    return `"${escaped}"`;
  }
  return escaped;
}

export interface FeedbackData {
  userId: string;
  responseId: string;
  rating: "positive" | "negative";
  reason?: string;
  userMessage?: string;
  botResponse?: string;
}

export async function saveFeedback(data: FeedbackData): Promise<void> {
  const timestamp = new Date().toISOString();

  console.log("Feedback received:", {
    timestamp,
    userId: data.userId,
    responseId: data.responseId,
    rating: data.rating,
    reason: data.reason || ""
  });

  if (!config.azureStorageConnectionString) {
    console.warn("AZURE_STORAGE_CONNECTION_STRING not set, feedback only logged to console.");
    return;
  }

  const row = [
    timestamp,
    escapeCsvField(data.userId),
    escapeCsvField(data.responseId),
    data.rating,
    escapeCsvField(data.reason || ""),
    escapeCsvField(data.userMessage || ""),
    escapeCsvField(data.botResponse || "")
  ].join(",") + "\n";

  try {
    const appendBlobClient = await ensureContainerAndBlob();
    await appendBlobClient.appendBlock(row, Buffer.byteLength(row));
    console.log("Feedback saved to blob storage.");
  } catch (error) {
    console.error("Failed to save feedback to blob storage:", error);
  }
}
