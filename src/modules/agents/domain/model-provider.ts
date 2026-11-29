export const agentModelProviders = ["CHATGPT", "GEMINI", "CLAUDE"] as const;
export type AgentModelProvider = (typeof agentModelProviders)[number];
