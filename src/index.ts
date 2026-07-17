// Load environment variables before anything else imports config.
import dotenv from 'dotenv';
dotenv.config({ path: 'env/.env.dev.user' });

if (process.env.RUNNING_ON_AZURE) {
  console.log("Running on Azure, using App Service environment variables");
} else {
  console.log("Loading .localConfigs for development");
  dotenv.config({ path: '.localConfigs', override: true });
}

// Import and create the adapter AFTER env vars are loaded. config.ts (imported
// transitively via ./agent) is responsible for validating required settings.
import { createAdapter } from "./adapter";
const adapter = createAdapter();

import {
  AuthConfiguration,
  authorizeJWT,
  loadAuthConfigFromEnv,
  Request,
} from "@microsoft/agents-hosting";
import express, { Response } from "express";

// This bot's main dialog.
import { agentApp } from "./agent";

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("Uncaught Exception:", error);
});

const authConfig: AuthConfiguration = loadAuthConfigFromEnv();

const expressApp = express();
expressApp.use(express.json({ limit: '50mb' }));
expressApp.use(express.urlencoded({ extended: true }));

// JWT auth on /api/messages is ON by default (secure by default). It can only be
// turned off by explicitly setting DISABLE_JWT_AUTH=true, which we do ONLY in the
// local playground config so the F5 inner loop still works. Production never sets it,
// so the endpoint is always protected there. (Resolves the marketing bot's disabled TODO.)
if (process.env.DISABLE_JWT_AUTH === 'true') {
  console.warn("JWT auth on /api/messages is DISABLED (local/playground only).");
} else {
  expressApp.use('/api/messages', authorizeJWT(authConfig));
}

expressApp.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

expressApp.get('/', (req, res) => {
  res.json({
    message: 'Tanner HR Assistant Bot is running',
    status: 'OK',
    endpoints: { health: '/health', messages: '/api/messages' }
  });
});

// Incoming Teams activities. We deliberately do NOT log message text or user identity
// here: employee HR questions are sensitive and must not land in App Service console logs.
expressApp.post("/api/messages", async (req: Request, res: Response) => {
  try {
    await adapter.process(req, res, async (context) => {
      await agentApp.run(context);
    });
  } catch (error: any) {
    console.error('Message processing error:', error?.message || error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  }
});

const port = process.env.PORT || 8080;
expressApp.listen(port, () => {
  console.log(`HR Assistant agent started, listening on port ${port}`);
});

export default expressApp;
