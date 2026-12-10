import { Injectable } from "@nestjs/common";
import type { Prisma, RegistrationField } from "@prisma/client";
import { PAGINATION } from "@kiro/config";
import type { CursorPage } from "@kiro/types";
import { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "../common/exceptions/api.exception";
import { ForbiddenActionException, ResourceNotFoundException } from "../common/exceptions/common-exceptions";
import { ACTIVE_REGISTRATION_STATUSES as ACTIVE_STATUSES, ATTENDANCE_REGISTRATION_STATUSES as ATTENDANCE_STATUSES } from "../common/constants/registration-active-statuses";
import { NotificationsService } from "../notifications/notifications.service";
import { FriendMatchService } from "../notifications/friend-match.service";
import { AnalyticsService } from "../analytics/analytics.service";
import { EventAccessService } from "../organizer/event-access.service";
import type { CreateRegistrationDto, RegistrationAnswerDto } from "./dto/create-registration.dto";
import type { ListRegistrationsDto } from "./dto/list-registrations.dto";
import type { MessageParticipantsDto } from "./dto/message-participants.dto";
import type { RejectRegistrationDto } from "./dto/reject-registration.dto";
import type { SubmitEventReportDto } from "./dto/submit-event-report.dto";
import type { SetRegistrationFieldsDto } from "./dto/set-registration-fields.dto";

/** RFC 4180: wrap in quotes (doubling any embedded quote) whenever the field contains a comma, quote, or newline. */
function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

const REGISTRATION_INCLUDE = {
  answers: { include: { field: true } },
  priceOption: { select: { id: true, name: true, price: true } },
} satisfies Prisma.RegistrationInclude;

@Injectable()
export class RegistrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly eventAccess: EventAccessService,
    private readonly analytics: AnalyticsService,
    private readonly friendMatch: FriendMatchService,
  ) {}

  /**
   * §26/§27 — creates or re-activates (after a prior cancel/reject) a
   * registration. Locked per-event (`pg_advisory_xact_lock`, same technique
   * as the credits ledger's per-user lock) so two concurrent registrations
   * can't both read "1 spot left" and both take it.
   */
  /** §39 — an age-restricted event needs a known birth date; minors are refused. */
  private async assertOldEnough(tx: Prisma.TransactionClient, userId: string, minAge: number | null): Promise<void> {
    if (!minAge) return;
    const user = await tx.user.findUnique({ where: { id: userId }, select: { birthDate: true } });
    if (!user?.birthDate) {
      throw new ApiException("BIRTHDATE_REQUIRED", "Add your date of birth to register for an age-restricted event", 403);
    }
    const now = new Date();
    let age = now.getUTCFullYear() - user.birthDate.getUTCFullYear();
    const beforeBirthday =
      now.getUTCMonth() < user.birthDate.getUTCMonth() ||
      (now.getUTCMonth() === user.birthDate.getUTCMonth() && now.getUTCDate() < user.birthDate.getUTCDate());
    if (beforeBirthday) age -= 1;
    if (age < minAge) throw new ApiException("AGE_RESTRICTED", `This event is only for ages ${minAge}+`, 403);
  }

  async register(eventId: string, userId: string, dto: CreateRegistrationDto) {
    const registration = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}))`;

      const event = await tx.event.findUnique({
        where: { id: eventId },
        include: { registrationFields: true },
      });
      if (!event) throw new ResourceNotFoundException("Event not found");
      this.assertRegistrationOpen(event);
      if (event.registrationMode === "EXTERNAL") {
        throw new ApiException("EXTERNAL_REGISTRATION", "Registration for this event happens on the organizer's site", 409);
      }
      await this.assertOldEnough(tx, userId, event.ageRestriction);

      const existing = await tx.registration.findUnique({
        where: { eventId_userId: { eventId, userId } },
      });
      if (existing && ACTIVE_STATUSES.includes(existing.status as (typeof ACTIVE_STATUSES)[number])) {
        throw new ApiException("ALREADY_REGISTERED", "Already registered for this event", 409);
      }
      if (existing?.status === "WAITLISTED") {
        throw new ApiException("ALREADY_REGISTERED", "Already on the waitlist for this event", 409);
      }

      this.validateAnswers(event.registrationFields, dto.answers ?? []);

      // §24 — when the event sells several ticket types, one must be picked and still have room.
      const tiers = await tx.eventPriceOption.findMany({ where: { eventId } });
      let priceOptionId: string | null = null;
      if (tiers.length > 0) {
        const tier = tiers.find((t) => t.id === dto.priceOptionId);
        if (!tier) throw new ApiException("VALIDATION_ERROR", "Choose a ticket type", 400, { priceOptionId: ["Required"] });
        if (tier.capacity != null) {
          const taken = await tx.registration.count({
            where: { priceOptionId: tier.id, status: { in: [...ACTIVE_STATUSES] }, ...(existing ? { id: { not: existing.id } } : {}) },
          });
          if (taken >= tier.capacity) throw new ApiException("EVENT_CAPACITY_REACHED", "This ticket type is sold out", 409);
        }
        priceOptionId = tier.id;
      }

      const activeCount = await tx.registration.count({
        where: { eventId, status: { in: [...ACTIVE_STATUSES] } },
      });
      const capacityReached = event.capacity != null && activeCount + event.presetParticipants >= event.capacity;

      let status: (typeof ACTIVE_STATUSES)[number] | "WAITLISTED";
      if (capacityReached) {
        if (!dto.joinWaitlist) {
          throw new ApiException("EVENT_CAPACITY_REACHED", "This event is fully booked", 409);
        }
        status = "WAITLISTED";
      } else {
        status = this.initialStatus(event.approvalMode);
      }

      const data: Prisma.RegistrationUncheckedCreateInput = {
        eventId,
        userId,
        status,
        showAsParticipant: dto.showAsParticipant ?? false,
        priceOptionId,
      };

      const registration = existing
        ? await tx.registration.update({
            where: { id: existing.id },
            data: { ...data, cancelledAt: null, rejectedAt: null, approvedAt: null },
          })
        : await tx.registration.create({ data });

      await tx.registrationAnswer.deleteMany({ where: { registrationId: registration.id } });
      if (dto.answers?.length) {
        await tx.registrationAnswer.createMany({
          data: dto.answers.map((a) => ({
            registrationId: registration.id,
            fieldId: a.fieldId,
            valueJson: a.value as Prisma.InputJsonValue,
          })),
        });
      }

      return tx.registration.findUniqueOrThrow({
        where: { id: registration.id },
        include: REGISTRATION_INCLUDE,
      });
    });

    // Fired after the transaction commits, not inside it — a mid-transaction
    // notification write uses a separate connection and wouldn't roll back
    // if the transaction later failed.
    this.analytics.record({ eventId, userId, action: "REGISTERED" });
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { ownerId: true, title: true } });
    if (event) {
      await this.notifications.create({
        userId: event.ownerId,
        type: "REGISTRATION_RECEIVED",
        title: "New registration",
        body: `Someone just registered for "${event.title}".`,
        payloadJson: { eventId, registrationId: registration.id },
      });
    }
    // The match first, so a friend who wants the same event hears "It's a match!" instead of also "friend is going".
    void this.friendMatch
      .onInterest(userId, eventId)
      .catch(() => undefined)
      .then(() => this.notifications.notifyFriendsOfRegistration(userId, eventId))
      .catch(() => undefined);

    return registration;
  }

  /** Attendee cancels their own registration; a freed active slot promotes the oldest waitlisted registrant. */
  async cancel(registrationId: string, userId: string) {
    const { updated, promoted, justCancelled } = await this.prisma.$transaction(async (tx) => {
      const registration = await tx.registration.findUnique({ where: { id: registrationId } });
      if (!registration) throw new ResourceNotFoundException("Registration not found");
      if (registration.userId !== userId) throw new ForbiddenActionException();
      if (registration.status === "CANCELLED") return { updated: registration, promoted: null, justCancelled: false };

      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${registration.eventId}))`;

      const wasActive = ACTIVE_STATUSES.includes(registration.status as (typeof ACTIVE_STATUSES)[number]);
      const updated = await tx.registration.update({
        where: { id: registrationId },
        data: { status: "CANCELLED", cancelledAt: new Date() },
      });

      const promoted = wasActive ? await this.promoteFromWaitlist(tx, registration.eventId) : null;
      return { updated, promoted, justCancelled: true };
    });

    // §16 — the organizer used to only find out from the participant list, never proactively;
    // `justCancelled` (not just `updated.status === "CANCELLED"`) keeps a repeat cancel() call on an
    // already-cancelled registration from re-notifying them and double-recording analytics.
    if (justCancelled) {
      this.analytics.record({ eventId: updated.eventId, userId, action: "CANCELLED" });
      await this.notifyOrganizerOfCancellation(updated.eventId, userId);
    }
    if (promoted) await this.notifyWaitlistPromoted(promoted);
    return updated;
  }

  /**
   * An admin removes someone's registration. For an upcoming event the freed seat goes to the waitlist, and both the
   * person and the organizer are told; tidying up a past event is silent.
   */
  async cancelByAdmin(registrationId: string) {
    const found = await this.prisma.registration.findUnique({ where: { id: registrationId }, select: { eventId: true } });
    if (!found) throw new ResourceNotFoundException("Registration not found");
    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: found.eventId }, select: { title: true, ownerId: true, startsAt: true } });
    const upcoming = !event.startsAt || event.startsAt.getTime() > Date.now();

    const { before, updated, promoted } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${found.eventId}))`;
      const registration = await tx.registration.findUniqueOrThrow({ where: { id: registrationId } });
      if (registration.status === "CANCELLED" || registration.status === "REJECTED") {
        throw new ApiException("VALIDATION_ERROR", "This registration is already cancelled", 400);
      }
      const updated = await tx.registration.update({ where: { id: registrationId }, data: { status: "CANCELLED", cancelledAt: new Date() } });
      const wasActive = ACTIVE_STATUSES.includes(registration.status as (typeof ACTIVE_STATUSES)[number]);
      const promoted = upcoming && wasActive ? await this.promoteFromWaitlist(tx, registration.eventId) : null;
      return { before: registration.status, updated, promoted };
    });

    this.analytics.record({ eventId: updated.eventId, userId: updated.userId, action: "CANCELLED" });
    if (upcoming) {
      await this.notifications.create({
        userId: updated.userId,
        type: "REGISTRATION_REJECTED",
        title: "Registration cancelled",
        body: `Your registration for "${event.title}" was cancelled by the Kiro team.`,
        payloadJson: { eventId: updated.eventId, registrationId },
      });
      if (event.ownerId !== updated.userId) {
        const attendee = await this.prisma.user.findUnique({ where: { id: updated.userId }, select: { name: true, nickname: true } });
        await this.notifications.create({
          userId: event.ownerId,
          type: "REGISTRATION_CANCELLED",
          title: "Registration cancelled",
          body: `The Kiro team cancelled the registration of ${attendee?.name ?? attendee?.nickname ?? "a participant"} for "${event.title}".`,
          payloadJson: { eventId: updated.eventId },
        });
      }
    }
    if (promoted) await this.notifyWaitlistPromoted(promoted);
    return { before, after: updated };
  }

  /**
   * Organizer approves a PENDING registration (§27 — free+approval or paid+approval flow).
   *
   * Locked/transactional the same way `reject()` is (§54): a plain read-then-write here would let
   * a concurrent `reject()` on the same registration race it — both read PENDING before either
   * writes, both pass the guard, both return 200, and `reject()`'s waitlist-promotion can then get
   * silently clobbered back to REGISTERED by this write, double-booking a freed seat past capacity.
   */
  async approve(eventId: string, registrationId: string, organizerId: string) {
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}))`;
      const registration = await this.getOwnedRegistration(eventId, registrationId, organizerId, tx);
      if (registration.status !== "PENDING") {
        throw new ApiException("VALIDATION_ERROR", "Only a pending registration can be approved", 400);
      }
      return tx.registration.update({
        where: { id: registrationId },
        data: { status: "REGISTERED", approvedAt: new Date() },
      });
    });
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { title: true } });
    await this.notifications.create({
      userId: updated.userId,
      type: "REGISTRATION_APPROVED",
      title: "You're in!",
      body: `Your registration for "${event?.title ?? ""}" was approved.`,
      payloadJson: { eventId, registrationId },
    });
    return updated;
  }

  /** Organizer rejects a PENDING registration; frees the capacity slot it reserved. */
  async reject(eventId: string, registrationId: string, organizerId: string, dto: RejectRegistrationDto) {
    const { updated, promoted } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}))`;
      const registration = await this.getOwnedRegistration(eventId, registrationId, organizerId, tx);
      if (registration.status !== "PENDING") {
        throw new ApiException("VALIDATION_ERROR", "Only a pending registration can be rejected", 400);
      }
      const updated = await tx.registration.update({
        where: { id: registrationId },
        data: { status: "REJECTED", rejectedAt: new Date(), organizerPrivateNote: dto.note },
      });
      const promoted = await this.promoteFromWaitlist(tx, eventId);
      return { updated, promoted };
    });

    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { title: true } });
    await this.notifications.create({
      userId: updated.userId,
      type: "REGISTRATION_REJECTED",
      title: "Registration update",
      body: `Your registration for "${event?.title ?? ""}" wasn't approved.`,
      payloadJson: { eventId, registrationId },
    });
    if (promoted) await this.notifyWaitlistPromoted(promoted);
    return updated;
  }

  /** Attendee says "yes, I'm still coming" before the event; the organizer sees it next to the registration. */
  async confirmAttendance(registrationId: string, userId: string) {
    const registration = await this.prisma.registration.findUnique({ where: { id: registrationId }, include: { event: { select: { status: true, startsAt: true } } } });
    if (!registration) throw new ResourceNotFoundException("Registration not found");
    if (registration.userId !== userId) throw new ForbiddenActionException();
    if (!["REGISTERED", "PAYMENT_PENDING", "CONFIRMED"].includes(registration.status)) {
      throw new ApiException("VALIDATION_ERROR", "Only someone who is in can confirm attendance", 400);
    }
    if (registration.event.status !== "PUBLISHED" || (registration.event.startsAt && registration.event.startsAt.getTime() < Date.now())) {
      throw new ApiException("REGISTRATION_CLOSED", "This event is no longer upcoming", 400);
    }
    return this.prisma.registration.update({ where: { id: registrationId }, data: { attendanceConfirmedAt: new Date() }, include: REGISTRATION_INCLUDE });
  }

  /** Attendee claims they've sent payment (UX §13's "Я оплатив"), for a paid event's REGISTERED registration. */
  async markPaid(registrationId: string, userId: string) {
    const registration = await this.prisma.registration.findUnique({
      where: { id: registrationId },
      include: { event: true },
    });
    if (!registration) throw new ResourceNotFoundException("Registration not found");
    if (registration.userId !== userId) throw new ForbiddenActionException();
    if (registration.event.priceType !== "PAID") {
      throw new ApiException("VALIDATION_ERROR", "This event is free — nothing to pay", 400);
    }
    if (registration.status !== "REGISTERED") {
      throw new ApiException("VALIDATION_ERROR", "Only a registered attendee can mark payment as sent", 400);
    }
    const updated = await this.prisma.registration.update({
      where: { id: registrationId },
      data: { status: "PAYMENT_PENDING", paymentClickedAt: new Date() },
    });
    this.analytics.record({ eventId: registration.eventId, userId, action: "PAYMENT_LINK_CLICK" });
    // Notifies the organizer a payment is awaiting their confirmation, not the payer.
    await this.notifications.create({
      userId: registration.event.ownerId,
      type: "PAYMENT_PENDING",
      title: "Payment sent",
      body: `A participant marked their payment as sent for "${registration.event.title}".`,
      payloadJson: { eventId: registration.eventId, registrationId },
    });
    return updated;
  }

  /** Organizer confirms they received payment (UX §13). */
  async confirmPayment(eventId: string, registrationId: string, organizerId: string) {
    const registration = await this.getOwnedRegistration(eventId, registrationId, organizerId);
    if (registration.status !== "PAYMENT_PENDING") {
      throw new ApiException("VALIDATION_ERROR", "Only a payment-pending registration can be confirmed", 400);
    }
    const updated = await this.prisma.registration.update({
      where: { id: registrationId },
      data: { status: "CONFIRMED", paymentConfirmedAt: new Date() },
    });
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { title: true } });
    await this.notifications.create({
      userId: updated.userId,
      type: "PAYMENT_CONFIRMED",
      title: "Payment confirmed",
      body: `Your payment for "${event?.title ?? ""}" was confirmed. See you there!`,
      payloadJson: { eventId, registrationId },
    });
    return updated;
  }

  /** §16 — tells the organizer a participant withdrew, so they find out immediately instead of only by noticing the count drop. */
  private async notifyOrganizerOfCancellation(eventId: string, attendeeId: string): Promise<void> {
    const [event, attendee] = await Promise.all([
      this.prisma.event.findUnique({ where: { id: eventId }, select: { title: true, ownerId: true } }),
      this.prisma.user.findUnique({ where: { id: attendeeId }, select: { name: true, nickname: true } }),
    ]);
    if (!event || event.ownerId === attendeeId) return; // an organizer cancelling their own registration doesn't need to notify themselves
    const attendeeName = attendee?.name ?? attendee?.nickname ?? "A participant";
    await this.notifications.create({
      userId: event.ownerId,
      type: "REGISTRATION_CANCELLED",
      title: "A participant cancelled",
      body: `${attendeeName} cancelled their registration for "${event.title}".`,
      payloadJson: { eventId },
    });
  }

  private async notifyWaitlistPromoted(promoted: { id: string; userId: string; eventId: string }): Promise<void> {
    const event = await this.prisma.event.findUnique({ where: { id: promoted.eventId }, select: { title: true } });
    await this.notifications.create({
      userId: promoted.userId,
      type: "WAITLIST_SPOT_OPENED",
      title: "A spot opened up!",
      body: `A spot opened up for "${event?.title ?? ""}" — you're in.`,
      payloadJson: { eventId: promoted.eventId, registrationId: promoted.id },
    });
  }

  /** The caller's own registration for one specific event, if any — lets the event page render the right CTA state. */
  async getMine(eventId: string, userId: string) {
    return this.prisma.registration.findUnique({
      where: { eventId_userId: { eventId, userId } },
      include: REGISTRATION_INCLUDE,
    });
  }

  /** Organizer/co-organizer view of everyone registered for their event (§83). */
  async listForEvent(
    eventId: string,
    organizerId: string,
    query: ListRegistrationsDto,
  ): Promise<CursorPage<unknown>> {
    await this.eventAccess.assertPermission(eventId, organizerId, "MANAGE_REGISTRATIONS");

    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);
    const registrations = await this.prisma.registration.findMany({
      where: { eventId, status: query.status },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        ...REGISTRATION_INCLUDE,
        user: { select: { id: true, name: true, nickname: true, email: true, phone: true, avatarUrl: true } },
      },
    });

    const hasMore = registrations.length > limit;
    const items = hasMore ? registrations.slice(0, limit) : registrations;
    return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null, hasMore };
  }

  /** "Мої" — the caller's own registrations across every event. */
  async listMine(userId: string, query: ListRegistrationsDto): Promise<CursorPage<unknown>> {
    const limit = Math.min(query.limit ?? PAGINATION.defaultLimit, PAGINATION.maxLimit);
    const registrations = await this.prisma.registration.findMany({
      where: { userId, status: query.status },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        ...REGISTRATION_INCLUDE,
        event: { include: { media: { orderBy: { sortOrder: "asc" }, take: 1 }, category: true, city: true, district: true } },
      },
    });

    const hasMore = registrations.length > limit;
    const items = hasMore ? registrations.slice(0, limit) : registrations;
    return { items, nextCursor: hasMore ? items[items.length - 1]!.id : null, hasMore };
  }

  /** §25 — organizer replaces the whole custom-question set in one call. */
  async setFields(eventId: string, organizerId: string, dto: SetRegistrationFieldsDto): Promise<RegistrationField[]> {
    await this.eventAccess.assertPermission(eventId, organizerId, "EDIT_EVENT");

    return this.prisma.$transaction(async (tx) => {
      const keepIds = dto.fields.filter((f) => f.id).map((f) => f.id!);
      await tx.registrationField.deleteMany({ where: { eventId, id: { notIn: keepIds } } });
      return Promise.all(
        dto.fields.map((f) =>
          f.id
            ? tx.registrationField.update({
                where: { id: f.id },
                data: {
                  label: f.label,
                  type: f.type,
                  required: f.required ?? false,
                  optionsJson: f.options as Prisma.InputJsonValue,
                  sortOrder: f.sortOrder,
                },
              })
            : tx.registrationField.create({
                data: {
                  eventId,
                  label: f.label,
                  type: f.type,
                  required: f.required ?? false,
                  optionsJson: f.options as Prisma.InputJsonValue,
                  sortOrder: f.sortOrder,
                },
              }),
        ),
      );
    });
  }

  /** Organizer's manual attendance toggle (no QR scanner) — flips `checkedInAt` independently of `status`. */
  async toggleCheckIn(eventId: string, registrationId: string, organizerId: string) {
    const registration = await this.getOwnedRegistration(eventId, registrationId, organizerId);
    return this.prisma.registration.update({
      where: { id: registrationId },
      data: { checkedInAt: registration.checkedInAt ? null : new Date() },
    });
  }

  /**
   * Post-event summary (organizer or a collaborator who manages registrations): who was registered, who is marked as having come,
   * and the feedback already sent. Until the organizer ticks anyone themselves, everybody defaults to "came" so they only
   * have to untick the no-shows.
   */
  async getEventReport(eventId: string, userId: string) {
    const event = await this.eventAccess.assertPermission(eventId, userId, "MANAGE_REGISTRATIONS");
    const [registrations, report] = await Promise.all([
      this.prisma.registration.findMany({
        where: { eventId, status: { in: [...ATTENDANCE_STATUSES] } },
        orderBy: { createdAt: "asc" },
        select: { id: true, checkedInAt: true, user: { select: { name: true, nickname: true, avatarUrl: true } } },
      }),
      this.prisma.eventOrganizerReport.findUnique({ where: { eventId } }),
    ]);
    const decided = report !== null || registrations.some((r) => r.checkedInAt);
    return {
      eventEnded: event.startsAt !== null && event.startsAt <= new Date(),
      report: report
        ? { comment: report.comment, submittedAt: report.submittedAt.toISOString(), attendedCount: report.attendedCount, registeredCount: report.registeredCount }
        : null,
      participants: registrations.map((r) => ({
        registrationId: r.id,
        name: r.user.name ?? r.user.nickname ?? null,
        nickname: r.user.nickname,
        avatarUrl: r.user.avatarUrl,
        attended: decided ? r.checkedInAt !== null : true,
      })),
    };
  }

  /** Saves the attendance marks (everyone not listed is a no-show) and the optional feedback; can be re-sent to correct it. */
  async submitEventReport(eventId: string, userId: string, dto: SubmitEventReportDto) {
    const event = await this.eventAccess.assertPermission(eventId, userId, "MANAGE_REGISTRATIONS");
    if (!event.startsAt || event.startsAt > new Date()) throw new ApiException("EVENT_NOT_STARTED", "The event has not started yet", 409);

    const registrations = await this.prisma.registration.findMany({
      where: { eventId, status: { in: [...ATTENDANCE_STATUSES] } },
      select: { id: true, checkedInAt: true },
    });
    const came = new Set(dto.attendedIds);
    const counts = { registeredCount: registrations.length, attendedCount: registrations.filter((r) => came.has(r.id)).length };
    const comment = dto.comment?.trim() || null;
    const now = new Date();
    await this.prisma.$transaction([
      ...registrations.map((r) =>
        this.prisma.registration.update({
          where: { id: r.id },
          // People who stay ticked keep their original check-in time.
          data: { checkedInAt: came.has(r.id) ? (r.checkedInAt ?? now) : null },
        }),
      ),
      this.prisma.eventOrganizerReport.upsert({
        where: { eventId },
        create: { eventId, authorId: userId, comment, ...counts },
        update: { authorId: userId, comment, ...counts },
      }),
    ]);
    return this.getEventReport(eventId, userId);
  }

  /** Organizer-only CSV export of everyone currently registered (active statuses only — not cancelled/rejected). */
  async exportCsv(eventId: string, organizerId: string): Promise<string> {
    await this.eventAccess.assertPermission(eventId, organizerId, "MANAGE_REGISTRATIONS");

    const registrations = await this.prisma.registration.findMany({
      where: { eventId, status: { in: [...ACTIVE_STATUSES] } },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { name: true, nickname: true, email: true, phone: true } } },
    });

    const header = ["Name", "Email", "Phone", "Status", "Registered at", "Checked in"];
    const rows = registrations.map((r) => [
      r.user.name ?? r.user.nickname ?? "",
      r.user.email ?? "",
      r.user.phone ?? "",
      r.status,
      r.registeredAt.toISOString(),
      r.checkedInAt ? r.checkedInAt.toISOString() : "",
    ]);
    return [header, ...rows].map((row) => row.map(csvEscape).join(",")).join("\r\n");
  }

  /**
   * Organizer broadcasts a free-text message to everyone with an active registration.
   * Reuses NotificationsService.create() per recipient — same shape as the admin broadcast,
   * but scoped to one event's registrants instead of every user.
   */
  async messageParticipants(eventId: string, organizerId: string, dto: MessageParticipantsDto): Promise<number> {
    await this.eventAccess.assertPermission(eventId, organizerId, "SEND_NOTIFICATIONS");

    const event = await this.prisma.event.findUniqueOrThrow({ where: { id: eventId }, select: { title: true } });
    const registrations = await this.prisma.registration.findMany({
      where: { eventId, status: { in: [...ACTIVE_STATUSES] } },
      select: { userId: true },
      distinct: ["userId"],
    });

    const PARALLEL = 10;
    for (let i = 0; i < registrations.length; i += PARALLEL) {
      await Promise.all(
        registrations.slice(i, i + PARALLEL).map((r) =>
          this.notifications.create({
            userId: r.userId,
            type: "ORGANIZER_MESSAGE",
            title: "Message from the organizer",
            body: `"${event.title}": ${dto.message}`,
            payloadJson: { eventId },
          }),
        ),
      );
    }
    return registrations.length;
  }

  private initialStatus(approvalMode: string): (typeof ACTIVE_STATUSES)[number] {
    return approvalMode === "ORGANIZER_APPROVAL" ? "PENDING" : "REGISTERED";
  }

  private assertRegistrationOpen(event: {
    status: string;
    registrationDeadline: Date | null;
  }): void {
    if (event.status === "CANCELLED") {
      throw new ApiException("REGISTRATION_CLOSED", "This event has been cancelled", 400);
    }
    if (event.status !== "PUBLISHED") {
      throw new ApiException("REGISTRATION_CLOSED", "This event isn't open for registration", 400);
    }
    if (event.registrationDeadline && event.registrationDeadline.getTime() < Date.now()) {
      throw new ApiException("REGISTRATION_CLOSED", "The registration deadline has passed", 400);
    }
  }

  /** §28 — required fields must be answered; SELECT/MULTISELECT values must be one of the configured options. */
  private validateAnswers(fields: RegistrationField[], answers: RegistrationAnswerDto[]): void {
    const answerByField = new Map(answers.map((a) => [a.fieldId, a.value]));
    const errors: Record<string, string[]> = {};

    for (const field of fields) {
      const value = answerByField.get(field.id);
      const isEmpty = value === undefined || value === null || value === "";
      if (field.required && isEmpty) {
        errors[field.id] = ["This field is required"];
        continue;
      }
      if (isEmpty) continue;

      const options = (field.optionsJson as string[] | null) ?? undefined;
      if (field.type === "SELECT" && options && !options.includes(String(value))) {
        errors[field.id] = ["Not a valid option"];
      }
      if (field.type === "MULTISELECT" && options) {
        const values = Array.isArray(value) ? value : [value];
        if (values.some((v) => !options.includes(String(v)))) {
          errors[field.id] = ["Not a valid option"];
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      throw new ApiException("VALIDATION_ERROR", "Invalid registration answers", 400, errors);
    }
  }

  /**
   * Promotes the longest-waiting WAITLISTED registration into the normal
   * flow after a slot frees up (UX §16). Returns who got promoted so the
   * caller can notify them once the transaction has actually committed.
   */
  private async promoteFromWaitlist(
    tx: Prisma.TransactionClient,
    eventId: string,
  ): Promise<{ id: string; userId: string; eventId: string } | null> {
    const event = await tx.event.findUnique({ where: { id: eventId }, select: { capacity: true, approvalMode: true, presetParticipants: true } });
    if (!event?.capacity) return null;

    const activeCount = await tx.registration.count({
      where: { eventId, status: { in: [...ACTIVE_STATUSES] } },
    });
    if (activeCount + event.presetParticipants >= event.capacity) return null;

    const next = await tx.registration.findFirst({
      where: { eventId, status: "WAITLISTED" },
      orderBy: { createdAt: "asc" },
    });
    if (!next) return null;

    await tx.registration.update({
      where: { id: next.id },
      data: { status: this.initialStatus(event.approvalMode) },
    });
    return { id: next.id, userId: next.userId, eventId };
  }

  private async getOwnedRegistration(
    eventId: string,
    registrationId: string,
    organizerId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const registration = await tx.registration.findUnique({ where: { id: registrationId } });
    if (!registration || registration.eventId !== eventId) {
      throw new ResourceNotFoundException("Registration not found");
    }
    // Permission check runs against the outer connection, not `tx` — fine
    // for a read-only authorization check even when called mid-transaction.
    await this.eventAccess.assertPermission(eventId, organizerId, "MANAGE_REGISTRATIONS");
    return registration;
  }
}
