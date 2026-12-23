// Mwenendo — AI intent gate.
//
// Credits buy AI assistance, never access to journalism. Ordinary newsroom
// work (creating, writing, editing, classifying, reviewing, approving,
// scheduling, publishing, sending to Publer) runs inside a credit-free scope:
// any AI call attempted from inside it is refused before it reaches the
// gateway, so a normal CMS action can never quietly spend credits.
//
// Explicit AI tools (generate, rewrite, summarise, research, image generation)
// run outside the scope, or inside `withAiAllowed`, and work as before.

import { AsyncLocalStorage } from "node:async_hooks";

type IntentCtx = { creditFree: boolean; label: string };

const intent = new AsyncLocalStorage<IntentCtx>();

/** Raised when an AI call is attempted from a credit-free newsroom action. */
export class AiNotRequested extends Error {
  constructor(name: string, label: string) {
    super(
      `"${name}" was not run: ${label} is a manual newsroom action and does not use AI credits.`,
    );
    this.name = "AiNotRequested";
  }
}

/**
 * Run ordinary newsroom logic with AI switched off. Everything inside is
 * deterministic application logic; any AI call raises AiNotRequested instead
 * of spending a credit.
 */
export function runCreditFree<T>(label: string, fn: () => Promise<T>): Promise<T> {
  return intent.run({ creditFree: true, label }, fn);
}

/** Explicit AI work: re-permits AI calls even inside a credit-free scope. */
export function withAiAllowed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  return intent.run({ creditFree: false, label }, fn);
}

/** The active scope, if any. */
export function aiIntentContext(): IntentCtx | null {
  return intent.getStore() ?? null;
}

/** False when the caller is inside a credit-free newsroom action. */
export function aiCallPermitted(): boolean {
  return intent.getStore()?.creditFree !== true;
}
