import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  resolveE2EWriterIntakeMode,
  resolvePlaywrightWriterIntakeOutputPaths,
} from "../../e2e/writer-intake-mode";

describe("resolveE2EWriterIntakeMode", () => {
  it("defaults to open when unset", () => {
    expect(resolveE2EWriterIntakeMode({})).toBe("open");
  });

  it("accepts open and closed", () => {
    expect(resolveE2EWriterIntakeMode({ E2E_WRITER_INTAKE: "open" })).toBe("open");
    expect(resolveE2EWriterIntakeMode({ E2E_WRITER_INTAKE: "closed" })).toBe("closed");
  });

  it("rejects invalid values", () => {
    for (const invalid of ["acik", "", "CLOSED"]) {
      expect(() => resolveE2EWriterIntakeMode({ E2E_WRITER_INTAKE: invalid })).toThrow(
        /E2E_WRITER_INTAKE/u,
      );
    }
  });
});

describe("resolvePlaywrightWriterIntakeOutputPaths", () => {
  it("separates closed-mode output and HTML report directories from open mode", () => {
    const open = resolvePlaywrightWriterIntakeOutputPaths("open");
    const closed = resolvePlaywrightWriterIntakeOutputPaths("closed");
    expect(open).toEqual({
      outputDir: "test-results",
      htmlReportFolder: "playwright-report",
    });
    expect(closed).toEqual({
      outputDir: "test-results-writer-intake-closed",
      htmlReportFolder: "playwright-report-writer-intake-closed",
    });
    expect(closed.outputDir).not.toBe(open.outputDir);
    expect(closed.htmlReportFolder).not.toBe(open.htmlReportFolder);
  });

  it("pins explicit writer intake modes in package.json E2E scripts", () => {
    const packageScripts = (
      JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    expect(packageScripts["test:e2e"]).toMatch(/^E2E_WRITER_INTAKE=open /u);
    expect(packageScripts["test:agent-e2e"]).toMatch(/^E2E_WRITER_INTAKE=open /u);
    expect(packageScripts["test:e2e:writer-intake-closed"]).toMatch(/^E2E_WRITER_INTAKE=closed /u);
  });

  it("excludes closed-mode Playwright directories from git, prettier, docker, and eslint", () => {
    const { outputDir, htmlReportFolder } = resolvePlaywrightWriterIntakeOutputPaths("closed");
    const root = process.cwd();
    const gitignore = readFileSync(path.join(root, ".gitignore"), "utf8");
    const prettierignore = readFileSync(path.join(root, ".prettierignore"), "utf8");
    const dockerignore = readFileSync(path.join(root, ".dockerignore"), "utf8");
    const eslintConfig = readFileSync(path.join(root, "eslint.config.mjs"), "utf8");

    for (const dir of [outputDir, htmlReportFolder]) {
      expect(gitignore).toContain(`${dir}/`);
      expect(prettierignore).toContain(`${dir}/`);
      expect(dockerignore).toContain(dir);
      expect(eslintConfig).toContain(`"${dir}/**"`);
    }
  });
});
