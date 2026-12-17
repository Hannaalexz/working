import type { AuthContext } from '../types/enterprise.ts';

export interface SessionSnapshotGuard {
  beginAuthTransition: (uid: string | null) => number;
  beginWorkspaceRequest: () => number;
  isCurrentSession: (sessionSeq: number, expectedUid: string | null, actualUid: string | null) => boolean;
  isCurrentWorkspaceRequest: (
    sessionSeq: number,
    workspaceSeq: number,
    expectedUid: string,
    actualUid: string | null,
  ) => boolean;
  currentSessionSeq: () => number;
  currentUid: () => string | null;
}

export function createSessionSnapshotGuard(): SessionSnapshotGuard {
  let sessionSeq = 0;
  let workspaceSeq = 0;
  let activeUid: string | null = null;

  return {
    beginAuthTransition(uid: string | null): number {
      sessionSeq += 1;
      workspaceSeq += 1;
      activeUid = uid;
      return sessionSeq;
    },
    beginWorkspaceRequest(): number {
      workspaceSeq += 1;
      return workspaceSeq;
    },
    isCurrentSession(seq: number, expectedUid: string | null, actualUid: string | null): boolean {
      return seq === sessionSeq && activeUid === expectedUid && actualUid === expectedUid;
    },
    isCurrentWorkspaceRequest(
      seq: number,
      reqSeq: number,
      expectedUid: string,
      actualUid: string | null,
    ): boolean {
      return (
        seq === sessionSeq &&
        reqSeq === workspaceSeq &&
        activeUid === expectedUid &&
        actualUid === expectedUid
      );
    },
    currentSessionSeq(): number {
      return sessionSeq;
    },
    currentUid(): string | null {
      return activeUid;
    },
  };
}

export function filterAuthorizedBranches<T extends { id: string }>(
  branches: T[],
  authContext: Pick<AuthContext, 'allowAllBranches' | 'allowedBranchIds'>,
): T[] {
  if (authContext.allowAllBranches) {
    return branches;
  }
  return branches.filter((b) => authContext.allowedBranchIds.includes(b.id));
}

export function isRequestedBranchPermitted(
  branchId: string,
  authContext: Pick<AuthContext, 'allowAllBranches' | 'allowedBranchIds'>,
): boolean {
  const clean = branchId.trim();
  if (!clean) return true;
  if (authContext.allowAllBranches) return true;
  return authContext.allowedBranchIds.includes(clean);
}
