/**
 * Who the bot is talking to.
 *
 * Teams includes the signed-in user's display name and Entra object id on every incoming
 * activity (`activity.from.name` / `activity.from.aadObjectId`), so no Microsoft Graph call
 * is needed to greet someone by name.
 *
 * This differs from the marketing bot, which calls Graph via DefaultAzureCredential and
 * therefore needs the User.Read.All application permission plus a credential to use it. The
 * HR bot's app registration has neither, and adding a tenant-wide directory-read permission
 * to an HR bot is a meaningful privilege increase to take on for a first name Teams already
 * supplies. If phase 2 needs richer profile data (department, manager, employee id), that is
 * the point to add Graph deliberately.
 *
 * Nothing here is persisted: the name lives only for the turn it arrives on.
 */

import { TurnContext } from "@microsoft/agents-hosting";

export interface UserIdentity {
  /** Entra object id when present, otherwise the channel-specific id. Stable per user. */
  id: string;
  /** Full display name from Teams, e.g. "Minho Cotache". Undefined outside Teams. */
  displayName?: string;
}

export function getUserIdentity(context: TurnContext): UserIdentity {
  const from = context.activity.from;
  return {
    // aadObjectId is the real directory identity; the channel id is a fallback for
    // playground and emulator, where aadObjectId is absent.
    id: from?.aadObjectId || from?.id || 'unknown',
    displayName: from?.name,
  };
}

/**
 * First name for greeting. Returns undefined rather than a placeholder so callers decide
 * how to phrase a greeting when the name is unavailable.
 */
export function getFirstName(context: TurnContext): string | undefined {
  const name = getUserIdentity(context).displayName?.trim();
  if (!name) return undefined;

  // Teams display names are usually "First Last", but some directories use "Last, First".
  if (name.includes(',')) {
    const afterComma = name.split(',')[1]?.trim().split(/\s+/)[0];
    if (afterComma) return afterComma;
  }
  return name.split(/\s+/)[0];
}

export function buildGreeting(context: TurnContext, hrContact: string): string {
  const firstName = getFirstName(context);
  const hello = firstName ? `Hi ${firstName}!` : 'Hi!';

  return (
    `${hello} I'm Tanner's HR Assistant. Ask me about HR policies and procedures (PTO, ` +
    `benefits, holidays, expenses, remote work) and I'll answer from Tanner's official HR ` +
    `documents and show you the source.\n\n` +
    `A couple of things to know: I can explain what a policy says, but I can't see anyone's ` +
    `individual records such as PTO balances or pay. And if I'm not confident the answer is ` +
    `in those documents, I'll say so and point you to ${hrContact} rather than guess.`
  );
}
