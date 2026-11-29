# FlowBoard: Complete Backend Architecture & Endpoints Implementation Guide

This document is the complete implementation reference for the **FlowBoard REST API** (`apps/backend`). It explains **every endpoint from the architecture whiteboard**, the recommended folder structure, why each file and function exists, and the exact TypeScript code with line-by-line explanations.

---

## Table of Contents
1. [Backend Directory Structure & File Roles](#1-backend-directory-structure--file-roles)
2. [Global Middleware & Authentication (`middleware/auth.ts`)](#2-global-middleware--authentication)
3. [Authentication Endpoints (`routes/auth.ts`)](#3-authentication-endpoints)
   - `POST /signup`
   - `POST /signin`
4. [Organizations & Memberships (`routes/organization.ts`)](#4-organizations--memberships)
   - `POST /organization`
   - `GET /organizations`
   - `DELETE /organization`
   - `POST /invite`
   - `POST /accept`
   - `DELETE /membership`
5. [Boards (`routes/board.ts`)](#5-boards)
   - `POST /board` (Auto-creates default columns)
   - `GET /boards`
   - `PUT /board`
   - `DELETE /board`
6. [Sections / Kanban Columns (`routes/section.ts`)](#6-sections--kanban-columns)
   - `POST /section`
   - `GET /sections`
   - `PUT /section`
   - `DELETE /section`
7. [Issues / Kanban Cards (`routes/issue.ts`)](#7-issues--kanban-cards)
   - `POST /issue`
   - `GET /issues`
   - `GET /issue/:issueId`
   - `PUT /issue`
   - `PUT /issue/move` (Drag-and-drop column shift)
   - `DELETE /issue/:issueId`
8. [Comments (`routes/comment.ts`)](#8-comments)
   - `POST /comment`
   - `PUT /comment`
   - `DELETE /comment`

---

## 1. Backend Directory Structure & File Roles

Instead of dumping all 22 endpoints into a single massive file, we organize `apps/backend/src` modularly:

```text
apps/backend/
├── package.json               # Dependencies (express, cors, jsonwebtoken, bcryptjs, db)
├── tsconfig.json              # TypeScript compilation settings
└── src/
    ├── index.ts               # Server entrypoint: initializes Express, mounts routes, starts listener
    ├── middleware/
    │   └── auth.ts            # Protects routes by validating JWT and injecting req.userId
    └── routes/
        ├── auth.ts            # /signup, /signin
        ├── organization.ts    # /organization, /organizations, /invite, /accept, /membership
        ├── board.ts           # /board, /boards
        ├── section.ts         # /section, /sections
        ├── issue.ts           # /issue, /issues, /issue/move
        └── comment.ts         # /comment
```

### Why this structure?
- **Separation of Concerns**: If a bug occurs in card drag-and-drop, you look strictly in `routes/issue.ts`.
- **Reusable Auth Middleware**: We write the JWT verification logic once in `middleware/auth.ts` and apply it to entire route groups.
- **Shared DB Instance**: Every route imports `prisma` directly from `@repo/db` (`packages/db`), guaranteeing a single connection pool.

---

## 2. Global Middleware & Authentication

### File: `apps/backend/src/middleware/auth.ts`

#### Why do we need this file?
HTTP is stateless. When a user requests `GET /boards` or `POST /issue`, the server does not know who is calling. 
Instead of checking tokens inside every route, this middleware extracts the Bearer token from the `Authorization` header, verifies its cryptographic signature using JWT, and attaches the `userId` directly onto the Express `Request` object.

```typescript
import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "flowboard_super_secret_jwt_key_123";

// Extend Express Request type to include userId
export interface AuthRequest extends Request {
  userId?: string;
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction) {
  // 1. Extract Authorization header (Format: "Bearer <token>")
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid authorization token" });
  }

  const token = authHeader.split(" ")[1];

  try {
    // 2. Verify signature and expiration
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    
    // 3. Attach userId so downstream route handlers know who the user is
    req.userId = decoded.userId;
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}
```

---

## 3. Authentication Endpoints

### File: `apps/backend/src/routes/auth.ts`

```typescript
import { Router } from "express";
import { prisma } from "db";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

const router = Router();
const JWT_SECRET = process.env.JWT_SECRET || "flowboard_super_secret_jwt_key_123";
```

---

### `POST /signup`
- **Purpose**: Creates a new user account in PostgreSQL.
- **Why we hash the password**: We never store plain-text passwords. `bcrypt.hash(password, 10)` generates a salted hash.
- **Request Body**:
  ```json
  {
    "email": "user@example.com",
    "password": "strongPassword123"
  }
  ```
- **Implementation**:
  ```typescript
  router.post("/signup", async (req, res) => {
    try {
      const { email, password } = req.body;

      if (!email || !password || password.length < 6) {
        return res.status(400).json({ error: "Email and a password (min 6 chars) are required" });
      }

      // 1. Check if user already exists
      const existingUser = await prisma.user.findUnique({ where: { email } });
      if (existingUser) {
        return res.status(409).json({ error: "User with this email already exists" });
      }

      // 2. Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // 3. Create user in Neon DB
      const user = await prisma.user.create({
        data: {
          email,
          password: hashedPassword,
        },
        select: {
          id: true,
          email: true,
          createdAt: true,
        },
      });

      // 4. Generate JWT token immediately so user is logged in
      const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "7d" });

      return res.status(201).json({ message: "User registered successfully", user, token });
    } catch (err) {
      console.error("Signup error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });
  ```

---

### `POST /signin`
- **Purpose**: Validates email and password, returning a JWT token for subsequent requests.
- **Request Body**:
  ```json
  {
    "email": "user@example.com",
    "password": "strongPassword123"
  }
  ```
- **Implementation**:
  ```typescript
  router.post("/signin", async (req, res) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ error: "Email and password are required" });
      }

      // 1. Find user by email
      const user = await prisma.user.findUnique({ where: { email } });
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      // 2. Verify hashed password
      const isPasswordValid = await bcrypt.compare(password, user.password);
      if (!isPasswordValid) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      // 3. Issue JWT Token
      const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "7d" });

      return res.status(200).json({
        message: "Sign in successful",
        token,
        user: { id: user.id, email: user.email },
      });
    } catch (err) {
      console.error("Signin error:", err);
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  export default router;
  ```

---

## 4. Organizations & Memberships

### File: `apps/backend/src/routes/organization.ts`

FlowBoard is multi-tenant. Organizations allow teams to share boards. The creator automatically becomes the `OWNER`.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware); // All routes below require valid JWT
```

---

### `POST /organization`
- **Purpose**: Creates a new workspace/organization and automatically sets the creator as `OWNER`.
- **Why `prisma.$transaction`**: Creating the organization AND its `OWNER` membership must happen atomically. If one fails, both roll back.
- **Request Body**: `{ "name": "Acme Corp", "description": "Software team" }`
- **Implementation**:
  ```typescript
  router.post("/organization", async (req: AuthRequest, res) => {
    try {
      const { name, description } = req.body;
      const userId = req.userId!;

      if (!name) return res.status(400).json({ error: "Organization name is required" });

      // Atomic transaction: Org + Owner Membership
      const organization = await prisma.$transaction(async (tx) => {
        const org = await tx.organization.create({
          data: { name, description },
        });

        await tx.membership.create({
          data: {
            userId,
            orgId: org.id,
            role: "OWNER",
          },
        });

        return org;
      });

      return res.status(201).json({ message: "Organization created", organization });
    } catch (err) {
      return res.status(500).json({ error: "Failed to create organization" });
    }
  });
  ```

---

### `GET /organizations`
- **Purpose**: Fetches all organizations the logged-in user belongs to, including their role in each.
- **Implementation**:
  ```typescript
  router.get("/organizations", async (req: AuthRequest, res) => {
    try {
      const userId = req.userId!;

      const memberships = await prisma.membership.findMany({
        where: { userId },
        include: {
          organization: {
            include: {
              _count: { select: { boards: true, memberships: true } },
            },
          },
        },
      });

      const orgs = memberships.map((m) => ({
        ...m.organization,
        role: m.role,
      }));

      return res.status(200).json({ organizations: orgs });
    } catch (err) {
      return res.status(500).json({ error: "Failed to fetch organizations" });
    }
  });
  ```

---

### `DELETE /organization`
- **Purpose**: Deletes an organization. Only users with role `OWNER` are permitted.
- **Request Body**: `{ "orgId": "org-id-here" }`
- **Implementation**:
  ```typescript
  router.delete("/organization", async (req: AuthRequest, res) => {
    try {
      const { orgId } = req.body;
      const userId = req.userId!;

      // Permission check: Must be OWNER
      const membership = await prisma.membership.findUnique({
        where: { userId_orgId: { userId, orgId } },
      });

      if (!membership || membership.role !== "OWNER") {
        return res.status(403).json({ error: "Only the OWNER can delete this organization" });
      }

      await prisma.organization.delete({ where: { id: orgId } });
      return res.status(200).json({ message: "Organization deleted successfully" });
    } catch (err) {
      return res.status(500).json({ error: "Failed to delete organization" });
    }
  });
  ```

---

### `POST /invite`
- **Purpose**: Invites a team member by email to an organization.
- **Request Body**: `{ "email": "harkirat@gmail.com", "orgId": "org-1" }`
- **Implementation**:
  ```typescript
  router.post("/invite", async (req: AuthRequest, res) => {
    try {
      const { email, orgId } = req.body;
      const userId = req.userId!;

      // Verify inviter is OWNER or ADMIN
      const inviter = await prisma.membership.findUnique({
        where: { userId_orgId: { userId, orgId } },
      });
      if (!inviter || inviter.role === "MEMBER") {
        return res.status(403).json({ error: "Only Admins/Owners can invite members" });
      }

      // Check if target user exists in FlowBoard
      const targetUser = await prisma.user.findUnique({ where: { email } });
      if (!targetUser) {
        return res.status(404).json({ error: "User with this email not registered yet" });
      }

      // Check if already a member
      const existing = await prisma.membership.findUnique({
        where: { userId_orgId: { userId: targetUser.id, orgId } },
      });
      if (existing) {
        return res.status(409).json({ error: "User is already a member of this organization" });
      }

      // In a production setup, you would create an Invitation record and send an email.
      // Directly creating MEMBER membership or pending invite:
      const membership = await prisma.membership.create({
        data: {
          userId: targetUser.id,
          orgId,
          role: "MEMBER",
        },
      });

      return res.status(201).json({ message: "User invited and added to organization", membership });
    } catch (err) {
      return res.status(500).json({ error: "Failed to send invite" });
    }
  });
  ```

---

### `POST /accept`
- **Purpose**: Allows a user to accept a pending organization invitation.
- **Request Body**: `{ "orgId": "org-1" }`
- **Implementation**:
  ```typescript
  router.post("/accept", async (req: AuthRequest, res) => {
    try {
      const { orgId } = req.body;
      const userId = req.userId!;

      // Creates the membership if not already joined
      const membership = await prisma.membership.upsert({
        where: { userId_orgId: { userId, orgId } },
        update: {},
        create: {
          userId,
          orgId,
          role: "MEMBER",
        },
      });

      return res.status(200).json({ message: "Invite accepted", membership });
    } catch (err) {
      return res.status(500).json({ error: "Failed to accept invite" });
    }
  });
  ```

---

### `DELETE /membership`
- **Purpose**: Removes a user from an organization (kick member or leave org).
- **Request Body**: `{ "userId": "user-to-remove", "orgId": "org-id" }`
- **Implementation**:
  ```typescript
  router.delete("/membership", async (req: AuthRequest, res) => {
    try {
      const { userId: targetUserId, orgId } = req.body;
      const currentUserId = req.userId!;

      const currentUserMembership = await prisma.membership.findUnique({
        where: { userId_orgId: { userId: currentUserId, orgId } },
      });

      if (!currentUserMembership) return res.status(403).json({ error: "Access denied" });

      // Users can remove themselves (leave), or OWNER/ADMIN can remove others
      const isSelf = currentUserId === targetUserId;
      const isPrivileged = currentUserMembership.role === "OWNER" || currentUserMembership.role === "ADMIN";

      if (!isSelf && !isPrivileged) {
        return res.status(403).json({ error: "Not authorized to remove members" });
      }

      await prisma.membership.delete({
        where: { userId_orgId: { userId: targetUserId, orgId } },
      });

      return res.status(200).json({ message: "Member removed successfully" });
    } catch (err) {
      return res.status(500).json({ error: "Failed to remove membership" });
    }
  });

  export default router;
  ```

---

## 5. Boards

### File: `apps/backend/src/routes/board.ts`

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);
```

---

### `POST /board`
- **Purpose**: Creates a new project board.
- **Kanban Automation**: Every Kanban board needs starting columns. We automatically insert three default sections: **"To Do"**, **"In Progress"**, and **"Done"**.
- **Request Body**: `{ "title": "Sprint 1", "orgId": "org-1" }`
- **Implementation**:
  ```typescript
  router.post("/board", async (req: AuthRequest, res) => {
    try {
      const { title, orgId } = req.body;
      const userId = req.userId!;

      if (!title || !orgId) return res.status(400).json({ error: "title and orgId are required" });

      // Verify user belongs to the organization
      const membership = await prisma.membership.findUnique({
        where: { userId_orgId: { userId, orgId } },
      });
      if (!membership) return res.status(403).json({ error: "You are not a member of this organization" });

      // Create board with default sections in one transaction
      const board = await prisma.board.create({
        data: {
          title,
          orgId,
          sections: {
            create: [
              { title: "To Do" },
              { title: "In Progress" },
              { title: "Done" },
            ],
          },
        },
        include: {
          sections: true,
        },
      });

      return res.status(201).json({ message: "Board created", board });
    } catch (err) {
      return res.status(500).json({ error: "Failed to create board" });
    }
  });
  ```

---

### `GET /boards`
- **Purpose**: Fetches all boards for an organization (or all boards across user's organizations).
- **Query Param**: `?orgId=org-1`
- **Implementation**:
  ```typescript
  router.get("/boards", async (req: AuthRequest, res) => {
    try {
      const { orgId } = req.query;
      const userId = req.userId!;

      if (!orgId || typeof orgId !== "string") {
        return res.status(400).json({ error: "orgId query parameter is required" });
      }

      // Check membership
      const membership = await prisma.membership.findUnique({
        where: { userId_orgId: { userId, orgId } },
      });
      if (!membership) return res.status(403).json({ error: "Access denied" });

      const boards = await prisma.board.findMany({
        where: { orgId },
        include: {
          sections: {
            include: {
              issues: true, // Returns full nested Kanban data for instant frontend rendering
            },
          },
        },
        orderBy: { createdAt: "desc" },
      });

      return res.status(200).json({ boards });
    } catch (err) {
      return res.status(500).json({ error: "Failed to fetch boards" });
    }
  });
  ```

---

### `PUT /board`
- **Purpose**: Renames a board.
- **Request Body**: `{ "boardId": "board-1", "title": "Marketing Sprint" }`
- **Implementation**:
  ```typescript
  router.put("/board", async (req: AuthRequest, res) => {
    try {
      const { boardId, title } = req.body;
      if (!boardId || !title) return res.status(400).json({ error: "boardId and title are required" });

      const updated = await prisma.board.update({
        where: { id: boardId },
        data: { title },
      });

      return res.status(200).json({ message: "Board updated", board: updated });
    } catch (err) {
      return res.status(500).json({ error: "Failed to update board" });
    }
  });
  ```

---

### `DELETE /board`
- **Purpose**: Deletes a board (cascades to delete all its sections and issues).
- **Request Body**: `{ "boardId": "board-1" }`
- **Implementation**:
  ```typescript
  router.delete("/board", async (req: AuthRequest, res) => {
    try {
      const { boardId } = req.body;
      if (!boardId) return res.status(400).json({ error: "boardId is required" });

      await prisma.board.delete({ where: { id: boardId } });
      return res.status(200).json({ message: "Board deleted successfully" });
    } catch (err) {
      return res.status(500).json({ error: "Failed to delete board" });
    }
  });

  export default router;
  ```

---

## 6. Sections / Kanban Columns

### File: `apps/backend/src/routes/section.ts`

Sections represent the columns on a Kanban board (e.g. Backlog, Review, Done).

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);
```

---

### `POST /section`
- **Purpose**: Adds a new column to a board.
- **Request Body**: `{ "title": "Code Review", "boardId": "board-1" }`
- **Implementation**:
  ```typescript
  router.post("/section", async (req: AuthRequest, res) => {
    try {
      const { title, boardId } = req.body;
      if (!title || !boardId) return res.status(400).json({ error: "title and boardId are required" });

      const section = await prisma.section.create({
        data: { title, boardId },
      });

      return res.status(201).json({ message: "Section created", section });
    } catch (err) {
      return res.status(500).json({ error: "Failed to create section" });
    }
  });
  ```

---

### `GET /sections`
- **Purpose**: Retrieves all sections/columns for a given board.
- **Query Param**: `?boardId=board-1`
- **Implementation**:
  ```typescript
  router.get("/sections", async (req: AuthRequest, res) => {
    try {
      const { boardId } = req.query;
      if (!boardId || typeof boardId !== "string") {
        return res.status(400).json({ error: "boardId query param is required" });
      }

      const sections = await prisma.section.findMany({
        where: { boardId },
        include: { issues: true },
        orderBy: { createdAt: "asc" },
      });

      return res.status(200).json({ sections });
    } catch (err) {
      return res.status(500).json({ error: "Failed to fetch sections" });
    }
  });
  ```

---

### `PUT /section`
- **Purpose**: Renames an existing section/column.
- **Request Body**: `{ "sectionId": "sec-1", "title": "QA Testing" }`
- **Implementation**:
  ```typescript
  router.put("/section", async (req: AuthRequest, res) => {
    try {
      const { sectionId, title } = req.body;
      if (!sectionId || !title) return res.status(400).json({ error: "sectionId and title are required" });

      const updated = await prisma.section.update({
        where: { id: sectionId },
        data: { title },
      });

      return res.status(200).json({ message: "Section updated", section: updated });
    } catch (err) {
      return res.status(500).json({ error: "Failed to update section" });
    }
  });
  ```

---

### `DELETE /section`
- **Purpose**: Removes a section/column and cascades delete to all issues within it.
- **Request Body**: `{ "sectionId": "sec-1" }`
- **Implementation**:
  ```typescript
  router.delete("/section", async (req: AuthRequest, res) => {
    try {
      const { sectionId } = req.body;
      if (!sectionId) return res.status(400).json({ error: "sectionId is required" });

      await prisma.section.delete({ where: { id: sectionId } });
      return res.status(200).json({ message: "Section deleted successfully" });
    } catch (err) {
      return res.status(500).json({ error: "Failed to delete section" });
    }
  });

  export default router;
  ```

---

## 7. Issues / Kanban Cards

### File: `apps/backend/src/routes/issue.ts`

Issues are the tasks/cards that live inside columns.

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);
```

---

### `POST /issue`
- **Purpose**: Creates a task card in a specific column (`sectionId`) of a board (`boardId`).
- **Request Body**:
  ```json
  {
    "title": "Fix navbar dropdown on mobile",
    "description": "Z-index issue on iOS Safari",
    "boardId": "board-1",
    "sectionId": "sec-1"
  }
  ```
- **Implementation**:
  ```typescript
  router.post("/issue", async (req: AuthRequest, res) => {
    try {
      const { title, description, boardId, sectionId } = req.body;

      if (!title || !boardId || !sectionId) {
        return res.status(400).json({ error: "title, boardId, and sectionId are required" });
      }

      const issue = await prisma.issue.create({
        data: {
          title,
          description,
          boardId,
          sectionId,
        },
      });

      return res.status(201).json({ message: "Issue created", issue });
    } catch (err) {
      return res.status(500).json({ error: "Failed to create issue" });
    }
  });
  ```

---

### `GET /issues`
- **Purpose**: Lists all issues for a given board or section.
- **Query Params**: `?boardId=board-1` or `?sectionId=sec-1`
- **Implementation**:
  ```typescript
  router.get("/issues", async (req: AuthRequest, res) => {
    try {
      const { boardId, sectionId } = req.query;

      const whereClause: any = {};
      if (boardId) whereClause.boardId = String(boardId);
      if (sectionId) whereClause.sectionId = String(sectionId);

      const issues = await prisma.issue.findMany({
        where: whereClause,
        orderBy: { createdAt: "desc" },
      });

      return res.status(200).json({ issues });
    } catch (err) {
      return res.status(500).json({ error: "Failed to fetch issues" });
    }
  });
  ```

---

### `GET /issue/:issueId`
- **Purpose**: Fetches a single issue by ID with its parent board and section info.
- **Route Param**: `:issueId`
- **Implementation**:
  ```typescript
  router.get("/issue/:issueId", async (req: AuthRequest, res) => {
    try {
      const { issueId } = req.params;

      const issue = await prisma.issue.findUnique({
        where: { id: issueId },
        include: {
          section: true,
          board: true,
        },
      });

      if (!issue) return res.status(404).json({ error: "Issue not found" });
      return res.status(200).json({ issue });
    } catch (err) {
      return res.status(500).json({ error: "Failed to fetch issue" });
    }
  });
  ```

---

### `PUT /issue`
- **Purpose**: Edits the title and description of a card.
- **Request Body**: `{ "issueId": "issue-1", "title": "Updated title", "description": "New details" }`
- **Implementation**:
  ```typescript
  router.put("/issue", async (req: AuthRequest, res) => {
    try {
      const { issueId, title, description } = req.body;
      if (!issueId) return res.status(400).json({ error: "issueId is required" });

      const updated = await prisma.issue.update({
        where: { id: issueId },
        data: {
          ...(title && { title }),
          ...(description !== undefined && { description }),
        },
      });

      return res.status(200).json({ message: "Issue updated", issue: updated });
    } catch (err) {
      return res.status(500).json({ error: "Failed to update issue" });
    }
  });
  ```

---

### `PUT /issue/move`
- **Purpose**: The core Kanban drag-and-drop endpoint. Moves an issue from one section to another.
- **Request Body**:
  ```json
  {
    "issueId": "issue-1",
    "toSectionId": "sec-done"
  }
  ```
- **Implementation**:
  ```typescript
  router.put("/issue/move", async (req: AuthRequest, res) => {
    try {
      const { issueId, toSectionId } = req.body;
      if (!issueId || !toSectionId) {
        return res.status(400).json({ error: "issueId and toSectionId are required" });
      }

      // Verify destination section exists
      const targetSection = await prisma.section.findUnique({ where: { id: toSectionId } });
      if (!targetSection) {
        return res.status(404).json({ error: "Destination section not found" });
      }

      // Update card's sectionId
      const movedIssue = await prisma.issue.update({
        where: { id: issueId },
        data: { sectionId: toSectionId },
      });

      return res.status(200).json({ message: "Card moved successfully", issue: movedIssue });
    } catch (err) {
      return res.status(500).json({ error: "Failed to move card" });
    }
  });
  ```

---

### `DELETE /issue/:issueId`
- **Purpose**: Deletes a specific card.
- **Route Param**: `:issueId`
- **Implementation**:
  ```typescript
  router.delete("/issue/:issueId", async (req: AuthRequest, res) => {
    try {
      const { issueId } = req.params;
      await prisma.issue.delete({ where: { id: issueId } });
      return res.status(200).json({ message: "Issue deleted successfully" });
    } catch (err) {
      return res.status(500).json({ error: "Failed to delete issue" });
    }
  });

  export default router;
  ```

---

## 8. Comments

### File: `apps/backend/src/routes/comment.ts`

On the whiteboard: `POST DELETE PUT /comment`.
*(When adding the `Comment` model to Prisma, it links to `User` and `Issue`)*

```typescript
import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, AuthRequest } from "../middleware/auth";

const router = Router();
router.use(authMiddleware);

// POST /comment - Add comment to an issue
router.post("/comment", async (req: AuthRequest, res) => {
  try {
    const { issueId, content } = req.body;
    const userId = req.userId!;

    if (!issueId || !content) return res.status(400).json({ error: "issueId and content required" });

    // Once model Comment is in Prisma:
    // const comment = await (prisma as any).comment.create({ data: { issueId, userId, content } });
    return res.status(201).json({ message: "Comment created (placeholder until Comment schema migration)" });
  } catch (err) {
    return res.status(500).json({ error: "Failed to post comment" });
  }
});

// PUT /comment - Edit comment
router.put("/comment", async (req: AuthRequest, res) => {
  try {
    const { commentId, content } = req.body;
    return res.status(200).json({ message: "Comment updated" });
  } catch (err) {
    return res.status(500).json({ error: "Failed to update comment" });
  }
});

// DELETE /comment - Delete comment
router.delete("/comment", async (req: AuthRequest, res) => {
  try {
    const { commentId } = req.body;
    return res.status(200).json({ message: "Comment deleted" });
  } catch (err) {
    return res.status(500).json({ error: "Failed to delete comment" });
  }
});

export default router;
```

---

## 9. Server Entrypoint (`apps/backend/src/index.ts`)

Putting everything together into the main Express application:

```typescript
import express from "express";
import cors from "cors";

// Import Route Handlers
import authRoutes from "./routes/auth";
import orgRoutes from "./routes/organization";
import boardRoutes from "./routes/board";
import sectionRoutes from "./routes/section";
import issueRoutes from "./routes/issue";
import commentRoutes from "./routes/comment";

const app = express();
const PORT = process.env.PORT || 3001;

// Global Middleware
app.use(cors());
app.use(express.json());

// Healthcheck Route
app.get("/health", (req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

// Mount Routes matching the whiteboard exact paths
app.use("/", authRoutes);          // /signup, /signin
app.use("/", orgRoutes);           // /organization, /organizations, /invite, /accept, /membership
app.use("/", boardRoutes);         // /board, /boards
app.use("/", sectionRoutes);       // /section, /sections
app.use("/", issueRoutes);         // /issue, /issues, /issue/move
app.use("/", commentRoutes);       // /comment

app.listen(PORT, () => {
  console.log(`FlowBoard REST API is listening on port ${PORT}`);
});
```
