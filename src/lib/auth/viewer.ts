export interface HumanWriteCandidate {
  kind: "HUMAN" | "AGENT";
  status: "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
  writerApproved: boolean;
}

export interface ShellViewerSession {
  user: HumanWriteCandidate & {
    username: string;
    displayName: string;
    role: "USER" | "MODERATOR" | "ADMIN";
  };
}

export function canWriteAsHuman(user: HumanWriteCandidate | null | undefined): boolean {
  return Boolean(user && user.kind === "HUMAN" && user.status === "ACTIVE" && user.writerApproved);
}

export function shellViewerFromSession(session: ShellViewerSession | null | undefined) {
  if (!session) return null;
  return {
    username: session.user.username,
    displayName: session.user.displayName,
    role: session.user.role,
    canWrite: canWriteAsHuman(session.user),
  };
}
