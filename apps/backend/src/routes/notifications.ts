import { Router } from "express";
import { prisma } from "db";
import { authMiddleware, type AuthRequest } from "../middleware/auth";
import { getAuthUserId } from "../middleware/authorize";
import { markNotificationsReadSchema, parseInput } from "../schemas";

const router = Router();
router.use(authMiddleware);

//GET ROUTE FOR NOTIFICATIONS - RECENT AND UNREAD COUNT FOR LOGGED IN USER
router.get("/notifications", async(req: AuthRequest, res) => {
    const userId = getAuthUserId(req);

    const[notifications, unreadCount] = await Promise.all([
        prisma.notification.findMany({
            where: {userId},
            orderBy: {createdAt: "desc"},
            take: 30,
        }),
        prisma.notification.count({
            where: {userId, isRead: false},
        }),
    ]);

    return res.status(200).json({notifications, unreadCount});
})

//PATCH ROUTER TO MARK NOTIFICATION AS READ ..
router.patch("/notifications/read", async (req: AuthRequest, res) => {
    const userId = getAuthUserId(req);
    const {notificationId} = parseInput(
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