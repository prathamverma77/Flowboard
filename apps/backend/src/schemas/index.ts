import { z } from "zod";

export function parseInput<T>(schema: z.ZodType<T>, data: unknown): T {
  return schema.parse(data);
}

const normalizedEmail = z
  .string()
  .trim()
  .toLowerCase()
  .email("Valid email is required");

const safeHttpUrl = z
  .string()
  .trim()
  .url("Valid URL is required")
  .refine(
    (val) => val.startsWith("https://") || val.startsWith("http://"),
    "Avatar URL must start with http:// or https://"
  );

const uniqueLabelIds = z
  .array(z.string().min(1))
  .transform((ids) => Array.from(new Set(ids)))
  .optional();

// Auth
export const signupSchema = z.object({
  email: normalizedEmail,
  password: z.string().min(6, "Password must be at least 6 characters"),
  name: z.string().trim().min(1).max(80).optional(),
});

export const signinSchema = z.object({
  email: normalizedEmail,
  password: z.string().min(1, "Password is required"),
});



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
  position: z.number().finite().optional(),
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
  labelIds: uniqueLabelIds,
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
  labelIds: uniqueLabelIds,
});

export const moveIssueSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  toSectionId: z.string().min(1, "toSectionId is required"),
  prevIssueId: z.string().min(1).nullable().optional(),
  nextIssueId: z.string().min(1).nullable().optional(),
  position: z.number().finite().optional(),
});

// Comments
export const getCommentsQuerySchema = z.object({
  issueId: z.string().min(1, "issueId query parameter is required"),
});

export const createCommentSchema = z.object({
  issueId: z.string().min(1, "issueId is required"),
  content: z.string().trim().min(1, "Comment content is required").max(2000),
});

export const updateCommentSchema = z.object({
  commentId: z.string().min(1, "commentId is required"),
  content: z.string().trim().min(1, "Comment content is required").max(2000),
});

// Phase 2: OTP, Google OAuth, Password Reset & Profile
export const verifyOtpSchema = z.object({
  email: normalizedEmail,
  code: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
});

export const resendOtpSchema = z.object({
  email: normalizedEmail,
});

export const googleAuthSchema = z.object({
  idToken: z.string().min(1, "Google idToken is required"),
});

export const forgotPasswordSchema = z.object({
  email: normalizedEmail,
});

export const resetPasswordSchema = z.object({
  email: normalizedEmail,
  code: z.string().trim().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
  newPassword: z.string().min(6, "Password must be at least 6 characters"),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty").max(80).optional(),
  avatarUrl: safeHttpUrl.nullable().optional(),
});



// Organizations & Phase 3 Invitations / Memberships
export const createOrgSchema = z.object({
  name: z.string().trim().min(1, "Organization name is required").max(80),
  description: z.string().trim().max(300).optional(),
});

export const orgIdBodySchema = z.object({
  orgId: z.string().min(1, "orgId is required"),
});

export const inviteSchema = z.object({
  email: normalizedEmail,
  orgId: z.string().min(1, "orgId is required"),
  role: z.enum(["ADMIN", "MEMBER"]).default("MEMBER"),
});

export const acceptInviteSchema = z.object({
  token: z.string().min(1, "Invitation token is required"),
});

export const getInvitationsQuerySchema = z.object({
  orgId: z.string().min(1, "orgId query parameter is required"),
});

export const updateMemberRoleSchema = z.object({
  userId: z.string().min(1, "userId is required"),
  orgId: z.string().min(1, "orgId is required"),
  role: z.enum(["ADMIN", "MEMBER"]),
});

export const transferOwnershipSchema = z.object({
  orgId: z.string().min(1, "orgId is required"),
  newOwnerId: z.string().min(1, "newOwnerId is required"),
});

export const deleteMembershipSchema = z.object({
  userId: z.string().min(1, "userId is required"),
  orgId: z.string().min(1, "orgId is required"),
});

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
