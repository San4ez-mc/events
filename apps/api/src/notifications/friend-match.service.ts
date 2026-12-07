import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { NotificationsService } from "./notifications.service";

const ACTIVE_REGISTRATION = ["REGISTERED", "CONFIRMED", "PAYMENT_PENDING"] as const;

/**
 * "Збіг з друзями": when someone saves an event, presses "Я піду" or registers, every friend who already wants the same
 * upcoming event (saved it, "Я піду", or a registration they show to others) gets matched with them, and both are told:
 * "Ви з Оленою обоє хочете на «...». Йдемо разом?". Each pair hears about an event once. A save is private on its own; it
 * is only revealed to a friend who wants the same event, and to them only.
 */
@Injectable()
export class FriendMatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async onInterest(userId: string, eventId: string, now = new Date()): Promise<number> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, slug: true, title: true, status: true, visibility: true, startsAt: true, endsAt: true },
    });
    if (!event || event.status !== "PUBLISHED" || event.visibility !== "PUBLIC") return 0;
    const over = (event.endsAt ?? event.startsAt);
    if (over && over < now) return 0;

    const friendships = await this.prisma.friendship.findMany({
      where: { status: "ACCEPTED", OR: [{ requesterId: userId }, { addresseeId: userId }] },
      select: { requesterId: true, addresseeId: true },
    });
    const friendIds = friendships.map((f) => (f.requesterId === userId ? f.addresseeId : f.requesterId));
    if (friendIds.length === 0) return 0;

    const [saved, intents, registrations] = await Promise.all([
      this.prisma.savedEvent.findMany({ where: { eventId, userId: { in: friendIds } }, select: { userId: true } }),
      this.prisma.eventIntent.findMany({ where: { eventId, userId: { in: friendIds } }, select: { userId: true } }),
      this.prisma.registration.findMany({
        where: { eventId, userId: { in: friendIds }, status: { in: [...ACTIVE_REGISTRATION] }, showAsParticipant: true },
        select: { userId: true },
      }),
    ]);
    const interested = [...new Set([...saved, ...intents, ...registrations].map((r) => r.userId))];
    if (interested.length === 0) return 0;

    const people = await this.prisma.user.findMany({
      where: { id: { in: [userId, ...interested] } },
      select: { id: true, name: true, nickname: true, preferences: { select: { allowFriendActivityNotifications: true } } },
    });
    const byId = new Map(people.map((p) => [p.id, p]));
    const nameOf = (id: string) => byId.get(id)?.name ?? byId.get(id)?.nickname ?? "A friend";
    const wantsNews = (id: string) => byId.get(id)?.preferences?.allowFriendActivityNotifications !== false;

    let matched = 0;
    for (const friendId of interested) {
      const [userAId, userBId] = userId < friendId ? [userId, friendId] : [friendId, userId];
      try {
        await this.prisma.friendMatch.create({ data: { eventId, userAId, userBId } });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue; // told already
        throw err;
      }
      matched++;
      for (const [to, other] of [
        [userId, friendId],
        [friendId, userId],
      ] as const) {
        if (!wantsNews(to)) continue;
        await this.notifications
          .create({
            userId: to,
            type: "FRIEND_MATCH",
            title: "It's a match!",
            body: `You and ${nameOf(other)} both want to go to "${event.title}". Go together?`,
            payloadJson: { eventId: event.id, slug: event.slug, friendId: other },
          })
          .catch(() => undefined);
      }
    }
    return matched;
  }
}
