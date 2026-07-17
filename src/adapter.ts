import { CloudAdapter } from "@microsoft/agents-hosting";

// Resolve auth config from environment, tolerating the several naming conventions
// the toolkit / App Service settings can use for the same value.
function getAuthConfig() {
  const clientId = process.env.BOT_ID ||
    process.env.AZURE_CLIENT_ID ||
    process.env.clientId ||
    process.env.MicrosoftAppId;

  const clientSecret = process.env.BOT_PASSWORD ||
    process.env.SECRET_BOT_PASSWORD ||
    process.env.AZURE_CLIENT_SECRET ||
    process.env.clientSecret ||
    process.env.MicrosoftAppPassword;

  const tenantId = process.env.AZURE_TENANT_ID ||
    process.env.tenantId ||
    process.env.MicrosoftAppTenantId;

  return {
    clientId,
    clientSecret,
    tenantId,
    issuers: ['https://api.botframework.com']
  };
}

export function createAdapter() {
  const authConfig = getAuthConfig();

  if (!authConfig.clientId) {
    console.error('CRITICAL: Client ID is missing. Set one of: BOT_ID, AZURE_CLIENT_ID, clientId, MicrosoftAppId');
  }

  if (!authConfig.clientSecret) {
    console.error('CRITICAL: Client Secret is missing. Set one of: BOT_PASSWORD, SECRET_BOT_PASSWORD, AZURE_CLIENT_SECRET, clientSecret, MicrosoftAppPassword');
  }

  const adapter = new CloudAdapter(authConfig);

  // Last-resort guardrail: any unhandled failure in a turn (search down, OpenAI error,
  // etc.) degrades to a safe message rather than a silent failure or a wrong answer.
  adapter.onTurnError = async (context, error) => {
    console.error('Bot turn error:', error?.message || error);

    if (context.activity?.type === "message") {
      try {
        await context.sendTraceActivity(
          "OnTurnError Trace",
          `${error}`,
          "https://www.botframework.com/schemas/error",
          "TurnError"
        );
        await context.sendActivity(
          "Sorry, I ran into a problem answering that. Please try again in a moment, " +
          "and reach out to HR directly if it keeps happening."
        );
      } catch (sendError) {
        console.error('Failed to send error message to user:', sendError);
      }
    }
  };

  return adapter;
}
