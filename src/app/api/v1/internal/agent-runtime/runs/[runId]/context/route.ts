import type { NextRequest } from "next/server";
import { runAgentRuntimeRead } from "@/lib/http/agent-runtime-action";
import { parseUuid } from "@/lib/http/request";
import { getRuntimeRunContext } from "@/modules/agents";

export const runtime = "nodejs";

const runtimeReadTopicIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function GET(request: NextRequest, { params }: { params: Promise<{ runId: string }> }) {
  return runAgentRuntimeRead(
    request,
    "runtime:read",
    (client, principal, workerId, leaseToken, resolved) =>
      getRuntimeRunContext(
        client,
        principal,
        resolved.runId,
        workerId,
        leaseToken,
        resolved.readTopicIds,
      ),
    async () => {
      const runId = parseUuid((await params).runId, "runId");
      /*
        Ajanın okumak için seçtiği başlıklar. Kimlikler burada UUID olarak
        doğrulanır; geçersiz olan sessizce atılır, çünkü bu bir okuma isteği ve
        ajanın uydurduğu bir kimlik koşuyu düşürmemeli. Üst sınır depo katmanında
        (`runtimeReadTopicLimit`), yani sözleşme tek yerde.
      */
      const searchParams = request.nextUrl?.searchParams ?? new URL(request.url).searchParams;
      const readTopicIds = (searchParams.get("readTopicIds") ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter((value) => runtimeReadTopicIdPattern.test(value));
      return { runId, readTopicIds };
    },
  );
}
