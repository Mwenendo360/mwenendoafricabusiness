import type { z } from "zod";

export type ToolContext = {
  isAuthenticated: () => boolean;
  getToken: () => string | undefined;
  getUserId?: () => string | undefined;
  getClientId?: () => string | undefined | null;
  userId?: string;
  email?: string;
};

export type ToolDefinition<TInput = unknown> = {
  name: string;
  title?: string;
  description: string;
  inputSchema?: z.ZodType<TInput> | Record<string, unknown>;
  annotations?: Record<string, unknown>;
  handler: (input: TInput, ctx: ToolContext) => Promise<unknown>;
};

export type McpConfig = {
  name: string;
  title?: string;
  version: string;
  instructions?: string;
  auth?: unknown;
  tools: ToolDefinition[];
};

export function defineTool<TInput = unknown>(def: ToolDefinition<TInput>): ToolDefinition<TInput> {
  return def;
}

export function defineMcp(config: McpConfig): McpConfig {
  return config;
}

export const auth = {
  oauth: {
    issuer(opts: { issuer: string; acceptedAudiences?: string | string[] }) {
      return { type: "oauth" as const, ...opts };
    },
  },
};
