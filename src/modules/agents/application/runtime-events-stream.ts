import { inTransaction } from "@/lib/db/transaction";
import type { DatabaseExecutor } from "@/lib/db/types";
import { requireHumanAdmin } from "@/modules/agents/domain/authorization";
import {
  findAgentAdminPrincipal,
  listRuntimeEventsRecord,
} from "@/modules/agents/repository/control-plane";
import { assertSessionStillActiveInTransaction } from "@/modules/auth/application/sessions";
import { actorFromSession } from "@/modules/auth/domain/actor";
import { lockUserStateForMutation } from "@/modules/auth/repository/users";

export function listRuntimeEventsForActiveSession(
  client: DatabaseExecutor,
  input: {
    rawSessionToken: string | undefined;
    expectedSessionId: string;
    expectedUserId: string;
    requestId: string;
    afterId?: bigint;
    take: number;
    includeTechnical?: boolean;
    isAborted?: () => boolean;
  },
) {
  return inTransaction(client, async (transaction) => {
    if (input.isAborted?.()) return [];
    const initialSession = await assertSessionStillActiveInTransaction(
      transaction,
      input.rawSessionToken,
      {
        sessionId: input.expectedSessionId,
        userId: input.expectedUserId,
      },
    );
    if (input.isAborted?.()) return [];
    const freshActor = actorFromSession(initialSession, input.requestId, "API");
    requireHumanAdmin(
      {
        id: initialSession.user.id,
        kind: initialSession.user.kind,
        role: initialSession.user.role,
        status: initialSession.user.status,
      },
      freshActor,
    );
    await lockUserStateForMutation(transaction, freshActor.actorId);
    if (input.isAborted?.()) return [];
    const principal = await findAgentAdminPrincipal(transaction, freshActor.actorId);
    requireHumanAdmin(principal, freshActor);
    if (input.isAborted?.()) return [];
    const records = await listRuntimeEventsRecord(transaction, {
      ...(input.afterId !== undefined ? { afterId: input.afterId } : {}),
      take: input.take,
      ...(input.includeTechnical !== undefined ? { includeTechnical: input.includeTechnical } : {}),
    });
    if (input.isAborted?.()) return [];
    const verifiedSession = await assertSessionStillActiveInTransaction(
      transaction,
      input.rawSessionToken,
      {
        sessionId: input.expectedSessionId,
        userId: input.expectedUserId,
      },
    );
    requireHumanAdmin(
      {
        id: verifiedSession.user.id,
        kind: verifiedSession.user.kind,
        role: verifiedSession.user.role,
        status: verifiedSession.user.status,
      },
      freshActor,
    );
    return records.map((event) => ({ ...event, id: event.id.toString() }));
  });
}
