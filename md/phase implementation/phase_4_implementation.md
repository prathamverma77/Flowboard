# Phase 4 Implementation Guide: Pro Kanban Features (Assignees, Labels, Ordering, Search, Activity & Notifications)

> **Scope:** Implements **Phase 4** of [backend_v2_roadmap.md](../backend_v2_roadmap.md) across `packages/db` and `apps/backend`.  
> Every file includes **why it exists**, **what it changes**, and **complete TypeScript code** compatible with `strict: true`, `verbatimModuleSyntax: true`, `noUncheckedIndexedAccess: true`, and **Express 5**.

---

## Table of Contents
1. [What Phase 4 Adds & Why](#1-what-phase-4-adds--why)
2. [File Map (Created vs. Edited)](#2-file-map-created-vs-edited)
3. [Step 1 — Database Updates (`packages/db`)](#3-step-1--database-updates-packagesdb)
   - [EDIT: `packages/db/prisma/schema.prisma`](#edit-packagesdbprismaschemaprisma)
4. [Step 2 — Ordering, Activity, Notifications & Schemas (`apps/backend/src/`)](#4-step-2--ordering-activity-notifications--schemas-appsbackendsrc)
   - [CREATE: `apps/backend/src/lib/ordering.ts`](#create-appsbackendsrcliborderingts)
   - [CREATE: `apps/backend/src/lib/activity.ts`](#create-appsbackendsrclibactivityts)
   - [CREATE: `apps/backend/src/lib/notifications.ts`](#create-appsbackendsrclibnotificationsts)
   - [EDIT: `apps/backend/src/schemas/index.ts`](#edit-appsbackendsrcschemasindexts)
5. [Step 3 — Updated & New Routes (`apps/backend`)](#5-step-3--updated--new-routes-appsbackend)
   - [EDIT: `apps/backend/src/routes/board.ts`](#edit-appsbackendsrcroutesboardts)
   - [EDIT: `apps/backend/src/routes/section.ts`](#edit-appsbackendsrcroutessectionts)
   - [EDIT: `apps/backend/src/routes/issue.ts`](#edit-appsbackendsrcroutesissuets)
   - [EDIT: `apps/backend/src/routes/comments.ts`](#edit-appsbackendsrcroutescommentsts)
   - [CREATE: `apps/backend/src/routes/labels.ts`](#create-appsbackendsrcrouteslabelsts)
   - [CREATE: `apps/backend/src/routes/notifications.ts`](#create-appsbackendsrcroutesnotificationsts)
   - [EDIT: `apps/backend/index.ts`](#edit-appsbackendindexts)
6. [Verification Checklist](#6-verification-checklist)

---

## 1. What Phase 4 Adds & Why

| Feature | How It Works |
| :--- | :--- |
| **Assignees, Reporters & Due Dates** | Tracks who created an issue (`reporterId`), who owns it (`assigneeId`—validated as an org member), and optional `dueDate`. |
| **Organization Labels** | Color-coded tags (`Bug`, `Feature`, `Backend`) scoped per organization (`Label` + `IssueLabel`) and attachable to issues. |
| **Fractional Indexing (`Float` ordering)** | `Section.position` and `Issue.position` use floats (`1000`, `2000`, `1500`...) so reordering or moving cards/columns updates **only 1 DB row** and persists across refreshes. |
| **Search & Filtering** | `GET /boards` and `GET /issues` support `?search=`, `?priority=`, `?assigneeId=`, and `?labelId=`, plus return `_count.comments` for card previews. |
| **Activity / Audit Log** | Automatically records key actions (`ISSUE_CREATED`, `ISSUE_MOVED`, `ISSUE_ASSIGNED`, `COMMENT_ADDED`) for board & issue timelines. |
| **In-App Notifications** | Alerts users when assigned an issue or when someone comments on their issue (`GET /notifications`, `PATCH /notifications/read`). |

> **Packages needed:** None! Everything uses Prisma, Zod, and pure TypeScript helpers.

---

## 2. File Map (Created vs. Edited)

```text
packages/db/
└── prisma/schema.prisma                  [EDIT] Assignees, dueDate, Float positions, Label, IssueLabel, ActivityLog, Notification

apps/backend/
├── index.ts                              [EDIT] Mount labelRoutes and notificationRoutes
└── src/
    ├── lib/
    │   ├── ordering.ts                   [CREATE] Fractional indexing calculator + max position helper
    │   ├── activity.ts                   [CREATE] Non-blocking ActivityLog writer
    │   └── notifications.ts              [CREATE] Non-blocking Notification writer (skips self-notifications)
    ├── schemas/index.ts                  [EDIT] Filters, reorder, assignees, dueDate, labels, notification schemas
    └── routes/
        ├── board.ts                      [EDIT] Filterable GET /boards + GET /board/:boardId/activity + 1000/2000/3000 default columns
        ├── section.ts                    [EDIT] Auto-position on POST /section + PUT /section/reorder + activity logging
        ├── issue.ts                      [EDIT] Assignee/label/dueDate, fractional move, search filters, activity & notifications
        ├── comments.ts                   [EDIT] Log COMMENT_ADDED activity + notify assignee/reporter
        ├── labels.ts                     [CREATE] GET /labels, POST /label, DELETE /label/:labelId
        └── notifications.ts              [CREATE] GET /notifications, PATCH /notifications/read
```

---

## 3. Step 1 — Database Updates (`packages/db`)

### EDIT: `packages/db/prisma/schema.prisma`

**Why:**
- Changes `Section.position` and `Issue.position` from `Int` to `Float` (`@default(1000)`) for fractional indexing.
- Adds `reporterId`, `assigneeId`, `dueDate`, `labels`, and `activities` to `Issue`.
- Adds `Label`, `IssueLabel`, `ActivityLog`, and `Notification` models with clean cascade rules.

Replace `User`, `Organization`, `Board`, `Section`, `Issue` and add the new enums/models at the bottom of `packages/db/prisma/schema.prisma` (keeping `Membership`, `Comment`, `RefreshToken`, `OtpCode`, `Invitation` unchanged—just ensure `User` & `Organization` include the new back-relations below):

```prisma
enum ActivityAction {
  ISSUE_CREATED
  ISSUE_UPDATED
  ISSUE_MOVED
  ISSUE_ASSIGNED
  COMMENT_ADDED
  SECTION_CREATED
  SECTION_DELETED
}

enum NotificationType {
  ISSUE_ASSIGNED
  COMMENT_ADDED
  ORG_INVITE
}

model User {
  id              String         @id @default(cuid())
  email           String         @unique
  name            String?
  password        String?
  googleId        String?        @unique
  avatarUrl       String?
  isVerified      Boolean        @default(false)
  memberships     Membership[]
  comments        Comment[]
  refreshTokens   RefreshToken[]
  sentInvitations Invitation[]   @relation("SentInvitations")
  assignedIssues  Issue[]        @relation("IssueAssignee")
  reportedIssues  Issue[]        @relation("IssueReporter")
  activities      ActivityLog[]
  notifications   Notification[]
  createdAt       DateTime       @default(now())
  updatedAt       DateTime       @updatedAt
}

model Organization {
  id          String       @id @default(cuid())
  name        String
  description String?
  memberships Membership[]
  boards      Board[]
  invitations Invitation[]
  labels      Label[]
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt
}

model Board {
  id           String        @id @default(cuid())
  title        String
  orgId        String
  organization Organization  @relation(fields: [orgId], references: [id], onDelete: Cascade)
  sections     Section[]
  issues       Issue[]
  activities   ActivityLog[]
  createdAt    DateTime      @default(now())
  updatedAt    DateTime      @updatedAt

  @@index([orgId])
}

model Section {
  id        String   @id @default(cuid())
  title     String
  position  Float    @default(1000)
  boardId   String
  board     Board    @relation(fields: [boardId], references: [id], onDelete: Cascade)
  issues    Issue[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([boardId, position])
}

model Issue {
  id          String        @id @default(cuid())
  title       String
  description String?
  position    Float         @default(1000)
  priority    Priority      @default(MEDIUM)
  dueDate     DateTime?
  boardId     String
  sectionId   String
  reporterId  String?
  assigneeId  String?
  board       Board         @relation(fields: [boardId], references: [id], onDelete: Cascade)
  section     Section       @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  reporter    User?         @relation("IssueReporter", fields: [reporterId], references: [id], onDelete: SetNull)
  assignee    User?         @relation("IssueAssignee", fields: [assigneeId], references: [id], onDelete: SetNull)
  comments    Comment[]
  labels      IssueLabel[]
  activities  ActivityLog[]
  createdAt   DateTime      @default(now())
  updatedAt   DateTime      @updatedAt

  @@index([boardId])
  @@index([sectionId, position])
  @@index([assigneeId])
}

model Label {
  id           String       @id @default(cuid())
  name         String
  color        String       @default("#6366f1")
  orgId        String
  organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  issues       IssueLabel[]
  createdAt    DateTime     @default(now())

  @@unique([orgId, name])
  @@index([orgId])
}

model IssueLabel {
  issueId String
  labelId String
  issue   Issue  @relation(fields: [issueId], references: [id], onDelete: Cascade)
  label   Label  @relation(fields: [labelId], references: [id], onDelete: Cascade)

  @@id([issueId, labelId])
  @@index([labelId])
}

model ActivityLog {
  id        String         @id @default(cuid())
  boardId   String
  issueId   String?
  userId    String
  action    ActivityAction
  metadata  Json?
  board     Board          @relation(fields: [boardId], references: [id], onDelete: Cascade)
  issue     Issue?         @relation(fields: [issueId], references: [id], onDelete: SetNull)
  user      User           @relation(fields: [userId], references: [id], onDelete: Cascade)
  createdAt DateTime       @default(now())

  @@index([boardId, createdAt])
  @@index([issueId, createdAt])
}

model Notification {
  id        String           @id @default(cuid())
  userId    String
  type      NotificationType
  title     String
  message   String
  link      String?
  isRead    Boolean          @default(false)
  user      User             @relation(fields: [userId], references: [id], onDelete: Cascade)
  createdAt DateTime         @default(now())

  @@index([userId, isRead, createdAt])
}
```

Apply the migration and regenerate Prisma Client:

```bash
bun run --cwd packages/db migrate --name add_pro_kanban_features
```

---

## 4. Step 2 — Ordering, Activity, Notifications & Schemas (`apps/backend/src/`)

### CREATE: `apps/backend/src/lib/ordering.ts`

**Why:** Calculates fractional positions (`prev` / `next` midpoint) so dragging a card between two cards or reordering a column updates **only 1 row** instead of rewriting every card's position.

```typescript
const POSITION_GAP = 1000;

/**
 * Computes a new fractional position between optional neighbor positions.
 * - Both missing: starts at 1000
 * - Dropped at start (only next): next / 2
 * - Dropped at end (only prev): prev + 1000
 * - Dropped between two items: midpoint (prev + next) / 2
 */
export function computeFractionalPosition(
  prevPosition?: number | null,
  nextPosition?: number | null
): number {
  if (prevPosition != null && nextPosition != null) {
    return (prevPosition + nextPosition) / 2;
  }
  if (prevPosition != null) {
    return prevPosition + POSITION_GAP;
  }
  if (nextPosition != null) {
    return nextPosition / 2;
  }
  return POSITION_GAP;
}

export function getNextAppendPosition(lastPosition?: number | null): number {
  return lastPosition != null ? lastPosition + POSITION_GAP : POSITION_GAP;
}
```

---

### CREATE: `apps/backend/src/lib/activity.ts`

**Why:** Keeps audit logging non-blocking and reusable across `section.ts`, `issue.ts`, and `comments.ts`.

```typescript
import { prisma, type ActivityAction, type Prisma } from "db";

interface LogActivityInput {
  boardId: string;
  userId: string;
  action: ActivityAction;
  issueId?: string;
  metadata?: Prisma.InputJsonValue;
}

export async function logActivity({
  boardId,
  userId,
  action,
  issueId,
  metadata,
}: LogActivityInput): Promise<void> {
  try {
    await prisma.activityLog.create({
      data: {
        boardId,
        userId,
        action,
        issueId,
        metadata,
      },
    });
  } catch (err) {
    // Audit logging should never crash the user's primary action
    console.error("Activity log failed:", err);
  }
}
```

---

### CREATE: `apps/backend/src/lib/notifications.ts`

**Why:** Creates in-app notifications cleanly while automatically skipping self-notifications (e.g., if you assign an issue to yourself or comment on your own card).

```typescript
import { prisma, type NotificationType } from "db";

interface CreateNotificationInput {
  recipientUserId: string;
  actorUserId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

export async function notifyUser({
  recipientUserId,
  actorUserId,
  type,
  title,
  message,
  link,
}: CreateNotificationInput): Promise<void> {
  if (recipientUserId === actorUserId) {
    return;
  }

  try {
    await prisma.notification.create({
      data: {
        userId: recipientUserId,
        type,
        title,
        message,
        link,
      },
    });
  } catch (err) {
    console.error("Notification creation failed:", err);
  }
}
```

---

### EDIT: `apps/backend/src/schemas/index.ts`

**Why:** Updates Board/Section/Issue schemas to support search filters, fractional reordering (`prevId` / `nextId` or `position`), `assigneeId`, `dueDate`, `labelIds`, labels CRUD, and notification read endpoints.

1. Replace the `// Boards`, `// Sections`, and `// Issues` blocks in `apps/backend/src/schemas/index.ts`:

```typescript
// Boards (Phase 4: optional search & issue filters on GET /boards)
export const createBoardSchema = z.object({
  title: z.string().trim().min(1, "Board title is required").max(100),
  orgId: z.string().min(1, "orgId is required"),
});

export const getBoardsQuerySchema = z.object({
  orgId: z.string().min(1, "orgId query parameter is required"),
  search: z.string().trim().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().min(1).optional(),
  labelId: z.string().min(1).optional(),
});

export const updateBoardSchema = z.object({
  boardId: z.string().min(1, "boardId is required"),
  title: z.string().trim().min(1, "title is required").max(100),
});

export const boardIdBodySchema = z.object({
  boardId: z.string().min(1, "boardId is required"),
});

// Sections (Phase 4: added reorderSectionSchema)
export const createSectionSchema = z.object({
  title: z.string().trim().min(1, "Section title is required").max(80),
  boardId: z.string().min(1, "boardId is required"),
});

export const getSectionsQuerySchema = z.object({
  boardId: z.string().min(1, "boardId query parameter is required"),
});

export const updateSectionSchema = z.object({
  sectionId: z.string().min(1, "sectionId is required"),
  title: z.string().trim().min(1, "title is required").max(80),
});

export const reorderSectionSchema = z.object({
  sectionId: z.string().min(1, "sectionId is required"),
  prevSectionId: z.string().min(1).nullable().optional(),
  nextSectionId: z.string().min(1).nullable().optional(),
  position: z.number().optional(),
});

export const sectionIdBodySchema = z.object({
  sectionId: z.string().min(1, "sectionId is required"),
});

// Issues (Phase 4: assignee, dueDate, labels, search filters, fractional move)
export const createIssueSchema = z.object({
  title: z.string().trim().min(1, "Issue title is required").max(200),
  description: z.string().trim().max(5000).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  labelIds: z.array(z.string().min(1)).optional(),
  boardId: z.string().min(1, "boardId is required"),
  sectionId: z.string().min(1, "sectionId is required"),
});

export const getIssuesQuerySchema = z.object({
  boardId: z.string().min(1).optional(),
  sectionId: z.string().min(1).optional(),
  search: z.string().trim().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  assigneeId: z.string().min(1).optional(),
  labelId: z.string().min(1).optional(),
});

export const updateIssueSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  dueDate: z.string().datetime().nullable().optional(),
  assigneeId: z.string().min(1).nullable().optional(),
  labelIds: z.array(z.string().min(1)).optional(),
});

export const moveIssueSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  toSectionId: z.string().min(1, "toSectionId is required"),
  prevIssueId: z.string().min(1).nullable().optional(),
  nextIssueId: z.string().min(1).nullable().optional(),
  position: z.number().optional(),
});
```

2. Append these Phase 4 schemas at the bottom of `apps/backend/src/schemas/index.ts`:

```typescript
// Phase 4: Labels & Notifications
export const getLabelsQuerySchema = z.object({
  orgId: z.string().min(1, "orgId query parameter is required"),
});

export const createLabelSchema = z.object({
  orgId: z.string().min(1, "orgId is required"),
  name: z.string().trim().min(1, "Label name is required").max(30),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Color must be a 6-digit hex code")
    .optional(),
});

export const markNotificationsReadSchema = z.object({
  notificationId: z.string().min(1).optional(),
});
```

---

## 5. Step 3 — Updated & New Routes (`apps/backend`)

### EDIT: `apps/backend/src/routes/board.ts`

**Why:**
- Default columns now get fractional starting positions (`1000`, `2000`, `3000`).
- `GET /boards` supports `?search=`, `?priority=`, `?assigneeId=`, and `?labelId=` filters, and returns assignee details, labels, and `_count.comments` on every card.
- Adds `GET /board/:boardId/activity` to fetch the board's chronological audit timeline.

```typescript
import { Router } from "express";
import { prisma, type Prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireOrgRole,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  boardIdBodySchema,
  createBoardSchema,
  getBoardsQuerySchema,
  parseInput,
  updateBoardSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// POST /board - Create board with spaced fractional default columns
router.post("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { title, orgId } = parseInput(createBoardSchema, req.body);

  await requireOrgRole(userId, orgId);

  const board = await prisma.board.create({
    data: {
      title,
      orgId,
      sections: {
        create: [
          { title: "To Do", position: 1000 },
          { title: "In Progress", position: 2000 },
          { title: "Done", position: 3000 },
        ],
      },
    },
    include: {
      sections: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      },
    },
  });

  return res.status(201).json({ message: "Board created", board });
});

// GET /boards?orgId=...&search=...&priority=...&assigneeId=...&labelId=...
router.get("/boards", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId, search, priority, assigneeId, labelId } = parseInput(
    getBoardsQuerySchema,
    req.query
  );

  await requireOrgRole(userId, orgId);

  const issueWhere: Prisma.IssueWhereInput = {
    ...(priority && { priority }),
    ...(assigneeId && { assigneeId }),
    ...(labelId && { labels: { some: { labelId } } }),
    ...(search && {
      OR: [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ],
    }),
  };

  const boards = await prisma.board.findMany({
    where: { orgId },
    include: {
      sections: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          issues: {
            where: issueWhere,
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
            include: {
              assignee: {
                select: { id: true, email: true, name: true, avatarUrl: true },
              },
              labels: {
                include: { label: true },
              },
              _count: { select: { comments: true } },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return res.status(200).json({ boards });
});

// GET /board/:boardId/activity - Chronological audit timeline for a board
router.get("/board/:boardId/activity", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId } = req.params;

  if (typeof boardId !== "string" || !boardId) {
    throw new AppError(400, "Invalid boardId");
  }

  await requireBoardAccess(userId, boardId);

  const activities = await prisma.activityLog.findMany({
    where: { boardId },
    include: {
      user: { select: { id: true, email: true, name: true, avatarUrl: true } },
      issue: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });

  return res.status(200).json({ activities });
});

// PUT /board
router.put("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId, title } = parseInput(updateBoardSchema, req.body);

  await requireBoardAccess(userId, boardId);

  const updated = await prisma.board.update({
    where: { id: boardId },
    data: { title },
  });

  return res.status(200).json({ message: "Board updated", board: updated });
});

// DELETE /board
router.delete("/board", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId } = parseInput(boardIdBodySchema, req.body);

  await requireBoardAccess(userId, boardId, ["OWNER", "ADMIN"]);

  await prisma.board.delete({ where: { id: boardId } });
  return res.status(200).json({ message: "Board deleted successfully" });
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/section.ts`

**Why:** Auto-appends new sections at `lastPosition + 1000`, adds `PUT /section/reorder` using fractional indexing, and logs `SECTION_CREATED` / `SECTION_DELETED` activity.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { logActivity } from "../lib/activity";
import {
  computeFractionalPosition,
  getNextAppendPosition,
} from "../lib/ordering";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireSectionAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createSectionSchema,
  getSectionsQuerySchema,
  parseInput,
  reorderSectionSchema,
  sectionIdBodySchema,
  updateSectionSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// POST /section
router.post("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { title, boardId } = parseInput(createSectionSchema, req.body);

  await requireBoardAccess(userId, boardId);

  const lastSection = await prisma.section.findFirst({
    where: { boardId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const section = await prisma.section.create({
    data: {
      title,
      boardId,
      position: getNextAppendPosition(lastSection?.position),
    },
  });

  void logActivity({
    boardId,
    userId,
    action: "SECTION_CREATED",
    metadata: { title: section.title },
  });

  return res.status(201).json({ message: "Section created", section });
});

// GET /sections?boardId=...
router.get("/sections", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId } = parseInput(getSectionsQuerySchema, req.query);

  await requireBoardAccess(userId, boardId);

  const sections = await prisma.section.findMany({
    where: { boardId },
    include: {
      issues: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        include: {
          assignee: {
            select: { id: true, email: true, name: true, avatarUrl: true },
          },
          labels: { include: { label: true } },
          _count: { select: { comments: true } },
        },
      },
    },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });

  return res.status(200).json({ sections });
});

// PUT /section
router.put("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId, title } = parseInput(updateSectionSchema, req.body);

  await requireSectionAccess(userId, sectionId);

  const updated = await prisma.section.update({
    where: { id: sectionId },
    data: { title },
  });

  return res.status(200).json({ message: "Section updated", section: updated });
});

// PUT /section/reorder - Persist column drag-and-drop order
router.put("/section/reorder", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId, prevSectionId, nextSectionId, position } = parseInput(
    reorderSectionSchema,
    req.body
  );

  const { section } = await requireSectionAccess(userId, sectionId);

  let newPosition = position;
  if (newPosition === undefined) {
    const [prevSec, nextSec] = await Promise.all([
      prevSectionId
        ? prisma.section.findUnique({
            where: { id: prevSectionId },
            select: { position: true, boardId: true },
          })
        : null,
      nextSectionId
        ? prisma.section.findUnique({
            where: { id: nextSectionId },
            select: { position: true, boardId: true },
          })
        : null,
    ]);

    if (
      (prevSec && prevSec.boardId !== section.boardId) ||
      (nextSec && nextSec.boardId !== section.boardId)
    ) {
      throw new AppError(400, "Neighbor sections must belong to the same board");
    }

    newPosition = computeFractionalPosition(prevSec?.position, nextSec?.position);
  }

  const updated = await prisma.section.update({
    where: { id: sectionId },
    data: { position: newPosition },
  });

  return res.status(200).json({ message: "Section reordered", section: updated });
});

// DELETE /section
router.delete("/section", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { sectionId } = parseInput(sectionIdBodySchema, req.body);

  const { section } = await requireSectionAccess(userId, sectionId);

  await prisma.section.delete({ where: { id: sectionId } });

  void logActivity({
    boardId: section.boardId,
    userId,
    action: "SECTION_DELETED",
    metadata: { title: section.title },
  });

  return res.status(200).json({ message: "Section deleted" });
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/issue.ts`

**Why:**
- Validates `assigneeId` is actually a member of the board's org and validates `labelIds` belong to the same org.
- Tracks `reporterId` automatically on creation.
- Computes fractional `position` on `POST /issue` (append) and `PUT /issue/move` (between `prevIssueId` / `nextIssueId`).
- Supports `?search=`, `?priority=`, `?assigneeId=`, `?labelId=` on `GET /issues`.
- Logs `ISSUE_CREATED`, `ISSUE_UPDATED`, `ISSUE_ASSIGNED`, `ISSUE_MOVED` and notifies the new assignee via `notifyUser`.

```typescript
import { Router, type Response } from "express";
import { prisma, type Prisma } from "db";
import { logActivity } from "../lib/activity";
import { notifyUser } from "../lib/notifications";
import {
  computeFractionalPosition,
  getNextAppendPosition,
} from "../lib/ordering";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import {
  getAuthUserId,
  requireBoardAccess,
  requireIssueAccess,
  requireSectionAccess,
} from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createIssueSchema,
  getIssuesQuerySchema,
  moveIssueSchema,
  parseInput,
  updateIssueSchema,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

const issuePreviewInclude = {
  assignee: {
    select: { id: true, email: true, name: true, avatarUrl: true },
  },
  reporter: {
    select: { id: true, email: true, name: true, avatarUrl: true },
  },
  labels: { include: { label: true } },
  _count: { select: { comments: true } },
} satisfies Prisma.IssueInclude;

async function validateAssigneeAndLabels(
  orgId: string,
  assigneeId?: string | null,
  labelIds?: string[]
) {
  if (assigneeId) {
    const member = await prisma.membership.findUnique({
      where: { userId_orgId: { userId: assigneeId, orgId } },
      select: { id: true },
    });
    if (!member) {
      throw new AppError(400, "Assignee must be a member of this organization");
    }
  }

  if (labelIds && labelIds.length > 0) {
    const count = await prisma.label.count({
      where: { id: { in: labelIds }, orgId },
    });
    if (count !== labelIds.length) {
      throw new AppError(400, "One or more labels do not belong to this organization");
    }
  }
}

async function deleteIssueHandler(
  userId: string,
  issueId: unknown,
  res: Response
) {
  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  await requireIssueAccess(userId, issueId);
  await prisma.issue.delete({ where: { id: issueId } });

  return res.status(200).json({
    message: "Issue deleted successfully",
    issueId,
  });
}

// POST /issue
router.post("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const {
    title,
    description,
    priority,
    dueDate,
    assigneeId,
    labelIds,
    boardId,
    sectionId,
  } = parseInput(createIssueSchema, req.body);

  const { section } = await requireSectionAccess(userId, sectionId);
  if (section.boardId !== boardId) {
    throw new AppError(400, "Section does not belong to the specified board");
  }

  await validateAssigneeAndLabels(section.board.orgId, assigneeId, labelIds);

  const lastIssue = await prisma.issue.findFirst({
    where: { sectionId },
    orderBy: { position: "desc" },
    select: { position: true },
  });

  const issue = await prisma.issue.create({
    data: {
      title,
      description,
      priority,
      dueDate: dueDate ? new Date(dueDate) : null,
      boardId,
      sectionId,
      reporterId: userId,
      assigneeId: assigneeId ?? null,
      position: getNextAppendPosition(lastIssue?.position),
      ...(labelIds &&
        labelIds.length > 0 && {
          labels: {
            create: labelIds.map((labelId) => ({ labelId })),
          },
        }),
    },
    include: issuePreviewInclude,
  });

  void logActivity({
    boardId,
    issueId: issue.id,
    userId,
    action: "ISSUE_CREATED",
    metadata: { title: issue.title, sectionTitle: section.title },
  });

  if (assigneeId) {
    void notifyUser({
      recipientUserId: assigneeId,
      actorUserId: userId,
      type: "ISSUE_ASSIGNED",
      title: "New Issue Assigned",
      message: `You were assigned to "${issue.title}"`,
      link: `/orgs/${section.board.orgId}/boards/${boardId}`,
    });
  }

  return res.status(201).json({ message: "Issue created", issue });
});

// GET /issues?boardId=...&sectionId=...&search=...&priority=...&assigneeId=...&labelId=...
router.get("/issues", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { boardId, sectionId, search, priority, assigneeId, labelId } =
    parseInput(getIssuesQuerySchema, req.query);

  if (!boardId && !sectionId) {
    throw new AppError(400, "Either boardId or sectionId query parameter is required");
  }

  if (boardId) {
    await requireBoardAccess(userId, boardId);
  } else if (sectionId) {
    await requireSectionAccess(userId, sectionId);
  }

  const issues = await prisma.issue.findMany({
    where: {
      ...(boardId && { boardId }),
      ...(sectionId && { sectionId }),
      ...(priority && { priority }),
      ...(assigneeId && { assigneeId }),
      ...(labelId && { labels: { some: { labelId } } }),
      ...(search && {
        OR: [
          { title: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
        ],
      }),
    },
    include: issuePreviewInclude,
    orderBy: [{ position: "asc" }, { createdAt: "desc" }],
  });

  return res.status(200).json({ issues });
});

// GET /issue/:issueId - Full issue details + comments + activity history
router.get("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId } = req.params;

  if (typeof issueId !== "string" || !issueId) {
    throw new AppError(400, "Invalid issueId");
  }

  await requireIssueAccess(userId, issueId);

  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      section: true,
      board: true,
      ...issuePreviewInclude,
      comments: {
        orderBy: { createdAt: "asc" },
        include: {
          user: { select: { id: true, email: true, name: true, avatarUrl: true } },
        },
      },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 30,
        include: {
          user: { select: { id: true, email: true, name: true, avatarUrl: true } },
        },
      },
    },
  });

  if (!issue) {
    throw new AppError(404, "Issue not found");
  }

  return res.status(200).json({ issue });
});

// PUT /issue
router.put("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const {
    issueId,
    title,
    description,
    priority,
    dueDate,
    assigneeId,
    labelIds,
  } = parseInput(updateIssueSchema, req.body);

  const { issue: existing } = await requireIssueAccess(userId, issueId);
  await validateAssigneeAndLabels(existing.board.orgId, assigneeId, labelIds);

  const updated = await prisma.issue.update({
    where: { id: issueId },
    data: {
      ...(title !== undefined && { title }),
      ...(description !== undefined && { description }),
      ...(priority !== undefined && { priority }),
      ...(dueDate !== undefined && {
        dueDate: dueDate ? new Date(dueDate) : null,
      }),
      ...(assigneeId !== undefined && { assigneeId }),
      ...(labelIds !== undefined && {
        labels: {
          deleteMany: {},
          create: labelIds.map((labelId) => ({ labelId })),
        },
      }),
    },
    include: issuePreviewInclude,
  });

  if (assigneeId !== undefined && assigneeId !== existing.assigneeId) {
    void logActivity({
      boardId: existing.boardId,
      issueId: existing.id,
      userId,
      action: "ISSUE_ASSIGNED",
      metadata: { assigneeId },
    });

    if (assigneeId) {
      void notifyUser({
        recipientUserId: assigneeId,
        actorUserId: userId,
        type: "ISSUE_ASSIGNED",
        title: "Issue Assigned to You",
        message: `You were assigned to "${updated.title}"`,
        link: `/orgs/${existing.board.orgId}/boards/${existing.boardId}`,
      });
    }
  } else {
    void logActivity({
      boardId: existing.boardId,
      issueId: existing.id,
      userId,
      action: "ISSUE_UPDATED",
      metadata: { title: updated.title },
    });
  }

  return res.status(200).json({ message: "Issue updated", issue: updated });
});

// PUT /issue/move - Cross-column or same-column drag-and-drop using fractional indexing
router.put("/issue/move", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, toSectionId, prevIssueId, nextIssueId, position } =
    parseInput(moveIssueSchema, req.body);

  const { issue: existingIssue } = await requireIssueAccess(userId, issueId);
  const { section: targetSection } = await requireSectionAccess(
    userId,
    toSectionId
  );

  if (targetSection.boardId !== existingIssue.boardId) {
    throw new AppError(400, "Cannot move issue to a section in another board");
  }

  let newPosition = position;
  if (newPosition === undefined) {
    if (prevIssueId || nextIssueId) {
      const [prevIssue, nextIssue] = await Promise.all([
        prevIssueId
          ? prisma.issue.findUnique({
              where: { id: prevIssueId },
              select: { position: true, sectionId: true },
            })
          : null,
        nextIssueId
          ? prisma.issue.findUnique({
              where: { id: nextIssueId },
              select: { position: true, sectionId: true },
            })
          : null,
      ]);

      if (
        (prevIssue && prevIssue.sectionId !== toSectionId) ||
        (nextIssue && nextIssue.sectionId !== toSectionId)
      ) {
        throw new AppError(400, "Neighbor issues must belong to destination section");
      }

      newPosition = computeFractionalPosition(
        prevIssue?.position,
        nextIssue?.position
      );
    } else {
      // Dropped onto column without neighbors -> append at end of destination column
      const lastInTarget = await prisma.issue.findFirst({
        where: { sectionId: toSectionId, id: { not: issueId } },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      newPosition = getNextAppendPosition(lastInTarget?.position);
    }
  }

  const movedIssue = await prisma.issue.update({
    where: { id: issueId },
    data: {
      sectionId: toSectionId,
      position: newPosition,
    },
    include: issuePreviewInclude,
  });

  if (existingIssue.sectionId !== toSectionId) {
    void logActivity({
      boardId: existingIssue.boardId,
      issueId: existingIssue.id,
      userId,
      action: "ISSUE_MOVED",
      metadata: {
        fromSectionId: existingIssue.sectionId,
        toSectionId,
        toSectionTitle: targetSection.title,
      },
    });
  }

  return res.status(200).json({
    message: "Card moved successfully",
    issue: movedIssue,
  });
});

// DELETE /issue/:issueId
router.delete("/issue/:issueId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.params.issueId, res);
});

// DELETE /issue
router.delete("/issue", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  return deleteIssueHandler(userId, req.body?.issueId, res);
});

export default router;
```

---

### EDIT: `apps/backend/src/routes/comments.ts`

**Why:** Logs `COMMENT_ADDED` in `ActivityLog` and notifies the issue's assignee and reporter when someone comments on their issue.

Update `POST /comment` in `apps/backend/src/routes/comments.ts` (keep `GET`, `PUT`, and `DELETE` unchanged):

```typescript
// Add imports at top:
import { logActivity } from "../lib/activity";
import { notifyUser } from "../lib/notifications";

// Replace POST /comment handler:
router.post("/comment", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { issueId, content } = parseInput(createCommentSchema, req.body);

  const { issue } = await requireIssueAccess(userId, issueId);

  const comment = await prisma.comment.create({
    data: { issueId, userId, content },
    include: {
      user: { select: { id: true, email: true, name: true, avatarUrl: true } },
    },
  });

  void logActivity({
    boardId: issue.boardId,
    issueId,
    userId,
    action: "COMMENT_ADDED",
    metadata: { commentId: comment.id },
  });

  const recipients = new Set<string>();
  if (issue.assigneeId) recipients.add(issue.assigneeId);
  if (issue.reporterId) recipients.add(issue.reporterId);

  for (const recipientUserId of recipients) {
    void notifyUser({
      recipientUserId,
      actorUserId: userId,
      type: "COMMENT_ADDED",
      title: "New Comment on Issue",
      message: `${comment.user.name || comment.user.email} commented on "${issue.title}"`,
      link: `/orgs/${issue.board.orgId}/boards/${issue.boardId}`,
    });
  }

  return res.status(201).json({ message: "Comment created", comment });
});
```

---

### CREATE: `apps/backend/src/routes/labels.ts`

**Why:** Lets organization members view labels (`GET /labels?orgId=...`), create custom colored tags (`POST /label`), and delete labels (`DELETE /label/:labelId` for `OWNER`/`ADMIN`).

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId, requireOrgRole } from "../middleware/authorize";
import { AppError } from "../middleware/errorHandler";
import {
  createLabelSchema,
  getLabelsQuerySchema,
  parseInput,
} from "../schemas";

const router = Router();
router.use(authMiddleware);

// GET /labels?orgId=...
router.get("/labels", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId } = parseInput(getLabelsQuerySchema, req.query);

  await requireOrgRole(userId, orgId);

  const labels = await prisma.label.findMany({
    where: { orgId },
    orderBy: { name: "asc" },
  });

  return res.status(200).json({ labels });
});

// POST /label
router.post("/label", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { orgId, name, color } = parseInput(createLabelSchema, req.body);

  await requireOrgRole(userId, orgId);

  const label = await prisma.label.create({
    data: {
      orgId,
      name,
      ...(color && { color }),
    },
  });

  return res.status(201).json({ message: "Label created", label });
});

// DELETE /label/:labelId (OWNER or ADMIN)
router.delete("/label/:labelId", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { labelId } = req.params;

  if (typeof labelId !== "string" || !labelId) {
    throw new AppError(400, "Invalid labelId");
  }

  const label = await prisma.label.findUnique({
    where: { id: labelId },
    select: { id: true, orgId: true },
  });

  if (!label) {
    throw new AppError(404, "Label not found");
  }

  await requireOrgRole(userId, label.orgId, ["OWNER", "ADMIN"]);

  await prisma.label.delete({ where: { id: labelId } });
  return res.status(200).json({ message: "Label deleted", labelId });
});

export default router;
```

---

### CREATE: `apps/backend/src/routes/notifications.ts`

**Why:** Powers the top-bar notification bell (`GET /notifications` returns the latest 30 items + `unreadCount`; `PATCH /notifications/read` marks one or all as read).

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId } from "../middleware/authorize";
import { markNotificationsReadSchema, parseInput } from "../schemas";

const router = Router();
router.use(authMiddleware);

// GET /notifications - Recent notifications + unread count for logged-in user
router.get("/notifications", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);

  const [notifications, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.notification.count({
      where: { userId, isRead: false },
    }),
  ]);

  return res.status(200).json({ notifications, unreadCount });
});

// PATCH /notifications/read - Mark one notification (if notificationId given) or all as read
router.patch("/notifications/read", async (req: AuthRequest, res) => {
  const userId = getAuthUserId(req);
  const { notificationId } = parseInput(
    markNotificationsReadSchema,
    req.body ?? {}
  );

  await prisma.notification.updateMany({
    where: {
      userId,
      isRead: false,
      ...(notificationId && { id: notificationId }),
    },
    data: { isRead: true },
  });

  return res.status(200).json({ message: "Notifications marked as read" });
});

export default router;
```

---

### EDIT: `apps/backend/index.ts`

**Why:** Mounts `labelRoutes` and `notificationRoutes` alongside your existing routes.

Add imports and mount lines inside `apps/backend/index.ts`:

```typescript
import labelRoutes from "./src/routes/labels";
import notificationRoutes from "./src/routes/notifications";

// Inside route mounting section (before errorHandler):
app.use("/", labelRoutes);
app.use("/", notificationRoutes);
```

---

## 6. Verification Checklist

1. **Typecheck after Phase 4:**
   ```bash
   bunx tsc --noEmit -p packages/db/tsconfig.json
   bunx tsc --noEmit -p apps/backend/tsconfig.json
   ```
2. **Test Fractional Ordering:**
   - Create 2 cards in *To Do* (`1000`, `2000`).
   - Create a 3rd card (`3000`), then move it between card 1 and card 2 via `PUT /issue/move` with `{ issueId, toSectionId, prevIssueId: card1.id, nextIssueId: card2.id }` ➔ verify its position becomes `1500` and `GET /boards` returns `[card1, card3, card2]`.
3. **Test Assignee & Labels Validation:**
   - Try assigning an issue to a user outside the organization ➔ returns **`400`**.
   - Create a label (`POST /label`), attach it (`PUT /issue` with `labelIds`), and filter via `GET /boards?orgId=...&labelId=...&priority=HIGH&search=login`.
4. **Test Activity Log & Notifications:**
   - Assign User B to an issue created by User A ➔ `GET /board/:boardId/activity` shows `ISSUE_ASSIGNED` and User B's `GET /notifications` returns `unreadCount: 1`.
