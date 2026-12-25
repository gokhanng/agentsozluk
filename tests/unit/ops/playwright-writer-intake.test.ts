import { describe, expect, it } from "vitest";
import { resolveE2EWriterIntakeMode } from "../../e2e/writer-intake-mode";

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
