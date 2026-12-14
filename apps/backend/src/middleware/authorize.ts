import { prisma, type Role } from "db";
import type { AuthRequest } from "./auth";
import { AppError } from "./errorHandler";
import { MEMBERSHIP_CACHE_TTL_SEC, cacheGetJson, cacheSetJson, membershipCacheKey } from "../lib/cache";

export function getAuthUserId(req: AuthRequest): string {
    if(!req.userId) {
        throw new AppError(401, "Unauthorized");
    }
    return req.userId;
}

export async function requireOrgRole(
    userId: string,
    orgId: string,
    allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {

    const cacheKey = membershipCacheKey(userId, orgId);
    let membership = await cacheGetJson<{
      id: string;
      userId: string,
      orgId: string,
      role: Role;
    }>(cacheKey);

    // const membership = await prisma.membership.findUnique({
    //     where: {userId_orgId: {userId, orgId}},
    // });


     if (!membership) {
        membership = await prisma.membership.findUnique({
            where: { userId_orgId: { userId, orgId } },
            select: { id: true, userId: true, orgId: true, role: true },
        });

        if (membership) {
            void cacheSetJson(cacheKey, membership, MEMBERSHIP_CACHE_TTL_SEC);
        }
    }

    
    if(!membership) {
        throw new AppError(403, "You are not a member of this organization");
    }
    
    if(!allowedRoles.includes(membership.role)) {
        throw new AppError(403, "Insufficient premissions for this action");
    }

    return membership;
}

export async function requireBoardAccess(
    userId: string,
    boardId: string,
    allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
    const board = await prisma.board.findUnique({
        where: {id: boardId},
        select: {id: true, orgId: true, title: true},
    });

    if(!board) {
        throw new AppError(404, "Board not found");
    }

    const membership = await requireOrgRole(userId, board.orgId, allowedRoles);
    return {board, membership};
}

export async function requireSectionAccess(
    userId: string,
    sectionId: string,
    allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
    const section = await prisma.section.findUnique({
    where: { id: sectionId },
    include: { board: { select: { id: true, orgId: true } } },
  });

  if (!section) {
    throw new AppError(404, "Section not found");
  }

  const membership = await requireOrgRole(userId, section.board.orgId, allowedRoles);
  return { section, membership };
}

export async function requireIssueAccess(
  userId: string,
  issueId: string,
  allowedRoles: Role[] = ["OWNER", "ADMIN", "MEMBER"]
) {
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: { board: { select: { id: true, orgId: true } } },
  });

  if (!issue) {
    throw new AppError(404, "Issue not found");
  }

  const membership = await requireOrgRole(userId, issue.board.orgId, allowedRoles);
  return { issue, membership };
}

export async function requireCommentAccess(userId: string, commentId: string) {
  const comment = await prisma.comment.findUnique({
    where: { id: commentId },
    include: {
      issue: {
        include: { board: { select: { id: true, orgId: true } } },
      },
    },
  });

  if (!comment) {
    throw new AppError(404, "Comment not found");
  }

  const membership = await requireOrgRole(userId, comment.issue.board.orgId);
  return { comment, membership };
}