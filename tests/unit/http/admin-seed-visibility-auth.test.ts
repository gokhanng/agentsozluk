import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import * as ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  runModerationAction: vi.fn(),
}));

vi.mock("@/lib/http/moderation-action", () => ({
  runModerationAction: mocks.runModerationAction,
  parseModerationCapability: vi.fn(),
}));

import { POST as restoreSeedEntry } from "@/app/api/v1/admin/seed-entries/[entryId]/restore/route";
import { POST as suppressSeedEntry } from "@/app/api/v1/admin/seed-entries/[entryId]/suppress/route";

const VALID_UUID = "00000000-0000-4000-8000-000000000123";
const ADMIN_API_ROOT = path.resolve(process.cwd(), "src/app/api/v1/admin");

function collectRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectRouteFiles(fullPath);
    return entry.name === "route.ts" ? [fullPath] : [];
  });
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function objectHasAdminOnlyTrue(node: ts.Expression): boolean {
  const unwrapped = unwrapExpression(node);
  if (!ts.isObjectLiteralExpression(unwrapped)) return false;
  return unwrapped.properties.some((property) => {
    if (!ts.isPropertyAssignment(property)) return false;
    const name = ts.isIdentifier(property.name)
      ? property.name.text
      : ts.isStringLiteral(property.name)
        ? property.name.text
        : null;
    if (name !== "adminOnly") return false;
    return unwrapExpression(property.initializer).kind === ts.SyntaxKind.TrueKeyword;
  });
}

function authorizationArgEnforcesAdminOnly(arg: ts.Expression | undefined): boolean {
  if (!arg) return false;
  const unwrapped = unwrapExpression(arg);
  if (ts.isObjectLiteralExpression(unwrapped)) return objectHasAdminOnlyTrue(unwrapped);
  if (ts.isArrowFunction(unwrapped) || ts.isFunctionExpression(unwrapped)) {
    if (!ts.isBlock(unwrapped.body)) return objectHasAdminOnlyTrue(unwrapped.body);
    const returns = unwrapped.body.statements.filter(ts.isReturnStatement);
    return (
      returns.length > 0 &&
      returns.every((ret) => Boolean(ret.expression) && objectHasAdminOnlyTrue(ret.expression!))
    );
  }
  return false;
}

describe("admin seed visibility preflight authorization", () => {
  beforeEach(() => {
    mocks.runModerationAction.mockReset();
    mocks.runModerationAction.mockResolvedValue(new Response(null, { status: 200 }));
  });

  it("requires adminOnly: true in every runModerationAction call under /api/v1/admin", () => {
    const routeFiles = collectRouteFiles(ADMIN_API_ROOT);
    const checked: string[] = [];
    const violations: string[] = [];

    for (const file of routeFiles) {
      const sourceText = readFileSync(file, "utf8");
      const sourceFile = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
      const relative = path.relative(process.cwd(), file).split(path.sep).join("/");

      const visit = (node: ts.Node) => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "runModerationAction"
        ) {
          checked.push(relative);
          if (!authorizationArgEnforcesAdminOnly(node.arguments[3])) {
            violations.push(relative);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sourceFile);
    }

    expect(checked.length).toBeGreaterThanOrEqual(9);
    expect(checked).toContain("src/app/api/v1/admin/seed-entries/[entryId]/suppress/route.ts");
    expect(checked).toContain("src/app/api/v1/admin/seed-entries/[entryId]/restore/route.ts");
    expect(violations).toEqual([]);
  });

  it("wires { adminOnly: true } and entryId UUID parsing into suppress and restore POST handlers", async () => {
    for (const [label, handler] of [
      ["suppress", suppressSeedEntry],
      ["restore", restoreSeedEntry],
    ] as const) {
      mocks.runModerationAction.mockReset();
      mocks.runModerationAction.mockResolvedValue(new Response(null, { status: 200 }));

      const request = new NextRequest(
        `http://localhost:3000/api/v1/admin/seed-entries/${VALID_UUID}/${label}`,
        { method: "POST" },
      );
      await handler(request, { params: Promise.resolve({ entryId: VALID_UUID }) });

      expect(mocks.runModerationAction, label).toHaveBeenCalledTimes(1);
      const callArgs = mocks.runModerationAction.mock.calls[0]!;
      expect(callArgs[3], label).toEqual({ adminOnly: true });
      const options = callArgs[4] as { resolveParams: () => Promise<string> };
      expect(await options.resolveParams(), label).toBe(VALID_UUID);
    }
  });
});
