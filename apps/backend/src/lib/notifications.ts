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
    if(recipientUserId === actorUserId) {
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
    } catch(err) {
        console.error("Notification creation failed:", err);
    }
}