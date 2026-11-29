import { type ClaudeCliProvider, ClaudeWriterError } from "@/runtime/claude-cli-provider";
import { claudeWriterProfiles } from "@/runtime/claude-writer-profiles";
import {
  RuntimeProviderCancelledError,
  RuntimeProviderExecutionError,
  RuntimeProviderTimeoutError,
  type RuntimeProvider,
  type RuntimeProviderRequest,
  type RuntimeProviderResult,
} from "@/runtime/provider";

export class ClaudeRuntimeProvider implements RuntimeProvider {
  readonly providerName = "claude-cli";
  #version: string | undefined;

  constructor(private readonly cli: ClaudeCliProvider) {}

  async inspect(timeoutMs = 30_000) {
    if (!this.#version) this.#version = (await this.cli.inspect(timeoutMs)).version;
    const version = this.#version;
    const { model, effort } = claudeWriterProfiles[this.cli.profile];
    return { version, model, reasoningEffort: effort, supportsStructuredOutput: true };
  }

  async invoke(request: RuntimeProviderRequest): Promise<RuntimeProviderResult> {
    try {
      const startedAt = Date.now();
      if (request.signal?.aborted) throw new ClaudeWriterError("CLAUDE_CANCELLED");
      if (!Number.isFinite(request.timeoutMs) || request.timeoutMs <= 0)
        throw new ClaudeWriterError("CLAUDE_TIMEOUT");
      const capability = await this.inspect(Math.min(30_000, request.timeoutMs));
      const remainingMs = request.timeoutMs - (Date.now() - startedAt);
      const result = await this.cli.write({ ...request, timeoutMs: remainingMs });
      return {
        ...capability,
        ...result,
        durationMs: Date.now() - startedAt,
        provider: this.providerName,
      };
    } catch (error) {
      if (error instanceof ClaudeWriterError) {
        switch (error.safeCode) {
          case "CLAUDE_CANCELLED":
            throw new RuntimeProviderCancelledError();
          case "CLAUDE_TIMEOUT":
            throw new RuntimeProviderTimeoutError();
          case "CLAUDE_AUTH_REQUIRED":
            throw new RuntimeProviderExecutionError("CODEX_AUTH_REQUIRED");
          case "CLAUDE_USAGE_LIMITED":
            throw new RuntimeProviderExecutionError("CODEX_USAGE_LIMITED");
          case "CLAUDE_OUTPUT_INVALID":
            throw new RuntimeProviderExecutionError("CODEX_OUTPUT_INVALID");
        }
      }
      throw new RuntimeProviderExecutionError("CODEX_EXEC_FAILED");
    }
  }
}
