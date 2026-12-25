export type E2EWriterIntakeMode = "open" | "closed";

export const WRITER_INTAKE_CLOSED_SPEC = "**/writer-intake-closed.spec.ts";

export interface PlaywrightWriterIntakeOutputPaths {
  outputDir: string;
  htmlReportFolder: string;
}

export function resolvePlaywrightWriterIntakeOutputPaths(
  mode: E2EWriterIntakeMode,
): PlaywrightWriterIntakeOutputPaths {
  return mode === "closed"
    ? {
        outputDir: "test-results-writer-intake-closed",
        htmlReportFolder: "playwright-report-writer-intake-closed",
      }
    : {
        outputDir: "test-results",
        htmlReportFolder: "playwright-report",
      };
}

export function resolveE2EWriterIntakeMode(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): E2EWriterIntakeMode {
  const value = environment.E2E_WRITER_INTAKE ?? "open";
  if (value === "open" || value === "closed") return value;
  throw new Error(
    `Playwright requires E2E_WRITER_INTAKE to be "open" or "closed"; received "${value}".`,
  );
}
