# FlowBoard: Complete Database Models & Schema Guide (`packages/db`)

This document contains the complete, updated Prisma schema (`packages/db/prisma/schema.prisma`) for **FlowBoard**, including the new **`Comment`** model required by `apps/backend/src/routes/comments.ts` and lightweight schema fine-tuning for Kanban ordering and query performance.

---

## 1. Entity-Relationship Overview

```mermaid
erDiagram
    User ||--o{ Membership : "belongs to"
    Organization ||--o{ Membership : "has"
    User ||--o{ Comment : "authors"
    Organization ||--o{ Board : "owns"
    Board ||--o{ Section : "contains"
    Board ||--o{ Issue : "tracks"
    Section ||--o{ Issue : "groups"
    Issue ||--o{ Comment : "has"
```

---

## 2. What Was Updated & Fine-Tuned (Zero Breaking Changes)

Every addition below is either **backwards-compatible** (uses `@default(...)` or `?` optional) or directly required by your existing backend routes:

1. **Added `Comment` model (Required for `routes/comments.ts`):**
   - Matches the exact field names already referenced in [apps/backend/src/routes/comments.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/comments.ts): `id`, `content`, `issueId`, `userId`, `createdAt`, `updatedAt`.
   - Configured with `onDelete: Cascade` so deleting an `Issue` or `User` automatically cleans up associated comments.
2. **Added `position Int @default(0)` to `Section` and `Issue`:**
   - Enables drag-and-drop card and column reordering to persist across page refreshes.
   - Defaults to `0`, so your existing `POST /board`, `POST /section`, and `POST /issue` routes continue working without any code changes.
3. **Added `Priority` enum (`LOW`, `MEDIUM`, `HIGH`, `URGENT`) with `@default(MEDIUM)` on `Issue`:**
   - Useful for Kanban card badges/filtering later, with a safe default so existing `POST /issue` calls don't break.
4. **Added optional `name String?` on `User`:**
   - Lets you display human-friendly names on cards, comments, and live WebSocket presence later without breaking `POST /signup`.
5. **Added `@@index(...)` on foreign keys (`orgId`, `boardId`, `sectionId`, `issueId`, `userId`):**
   - Speeds up your hottest queries (`GET /boards?orgId=...`, `GET /sections?boardId=...`, `GET /issues`, and WebSocket `canAccessBoard` lookups).

---

## 3. Complete Updated `schema.prisma`

Copy-paste ready for `packages/db/prisma/schema.prisma`:

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

enum Role {
  OWNER
  ADMIN
  MEMBER
}

enum Priority {
  LOW
  MEDIUM
  HIGH
  URGENT
}

model User {
  id          String       @id @default(cuid())
  email       String       @unique
  name        String?
  password    String
  memberships Membership[]
  comments    Comment[]
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt
}

model Organization {
  id          String       @id @default(cuid())
  name        String
  description String?
  memberships Membership[]
  boards      Board[]
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt
}

model Membership {
  id           String       @id @default(cuid())
  userId       String
  orgId        String
  role         Role         @default(MEMBER)
  user         User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  createdAt    DateTime     @default(now())
  updatedAt    DateTime     @updatedAt

  @@unique([userId, orgId])
  @@index([orgId])
}

model Board {
  id           String       @id @default(cuid())
  title        String
  orgId        String
  organization Organization @relation(fields: [orgId], references: [id], onDelete: Cascade)
  sections     Section[]
  issues       Issue[]
  createdAt    DateTime     @default(now())
  updatedAt    DateTime     @updatedAt

  @@index([orgId])
}

model Section {
  id        String   @id @default(cuid())
  title     String
  position  Int      @default(0)
  boardId   String
  board     Board    @relation(fields: [boardId], references: [id], onDelete: Cascade)
  issues    Issue[]
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([boardId])
}

model Issue {
  id          String    @id @default(cuid())
  title       String
  description String?
  position    Int       @default(0)
  priority    Priority  @default(MEDIUM)
  boardId     String
  sectionId   String
  board       Board     @relation(fields: [boardId], references: [id], onDelete: Cascade)
  section     Section   @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  comments    Comment[]
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt

  @@index([boardId])
  @@index([sectionId])
}

model Comment {
  id        String   @id @default(cuid())
  content   String
  issueId   String
  userId    String
  issue     Issue    @relation(fields: [issueId], references: [id], onDelete: Cascade)
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([issueId])
  @@index([userId])
}
```

---

## 4. Model-by-Model Reference

| Model | Purpose | Cascade Behavior | Used By Routes / Services |
| :--- | :--- | :--- | :--- |
| **`User`** | Stores account credentials and profile info. | Deleting a user deletes their `Membership` and `Comment` rows. | `routes/auth.ts`, `routes/organization.ts`, `routes/comments.ts` |
| **`Organization`** | Multi-tenant team workspace root. | Deleting an org deletes all its `Membership`s, `Board`s, `Section`s, `Issue`s, and `Comment`s. | `routes/organization.ts` |
| **`Membership`** | Links `User` ↔ `Organization` with `OWNER` / `ADMIN` / `MEMBER` role (`@@unique([userId, orgId])`). | Deleted if either `User` or `Organization` is deleted. | `routes/organization.ts`, `routes/board.ts`, `websockets/src/auth.ts` |
| **`Board`** | A Kanban project board inside an organization. | Deleting a board cascades to all `Section`s, `Issue`s, and `Comment`s inside it. | `routes/board.ts`, `websockets/src/auth.ts` |
| **`Section`** | A vertical column on a board (e.g., *To Do*, *In Progress*, *Done*), ordered by `position`. | Deleting a section deletes all `Issue`s (and their `Comment`s) inside it. | `routes/board.ts`, `routes/section.ts` |
| **`Issue`** | A Kanban task/card inside a `Section` & `Board`, with optional `description`, `priority`, and `position`. | Deleting an issue deletes all its `Comment`s. | `routes/issue.ts` |
| **`Comment`** | Discussion comment posted by a `User` on an `Issue`. | Deleted if the parent `Issue` or author `User` is deleted. | `routes/comments.ts` |

---

## 5. How to Apply This Update

Once you paste the updated schema into [packages/db/prisma/schema.prisma](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/packages/db/prisma/schema.prisma), run:

```bash
bun run --cwd packages/db migrate --name add_comment_and_ordering
```

This will:
1. Create and apply the new SQL migration on your Neon PostgreSQL database.
2. Regenerate `@prisma/client` so `prisma.comment` becomes available in TypeScript, allowing you to uncomment [apps/backend/src/routes/comments.ts](file:///c:/Users/pratham%20verma/OneDrive/Desktop/FULLSTACK/PROJECTS/FlowBoard/apps/backend/src/routes/comments.ts).
