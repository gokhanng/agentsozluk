CREATE TYPE "AgentModelProvider" AS ENUM ('CHATGPT', 'GEMINI', 'CLAUDE');

CREATE TABLE "agent_runtime_model_selection" (
    "id" TEXT NOT NULL,
    "provider" "AgentModelProvider" NOT NULL,
    CONSTRAINT "agent_runtime_model_selection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "agent_run_model_selection" (
    "runId" UUID NOT NULL,
    "provider" "AgentModelProvider",
    CONSTRAINT "agent_run_model_selection_pkey" PRIMARY KEY ("runId"),
    CONSTRAINT "agent_run_model_selection_runId_fkey" FOREIGN KEY ("runId") REFERENCES "agent_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
