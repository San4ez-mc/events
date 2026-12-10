import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { ApiException } from "../common/exceptions/api.exception";
import { ResourceNotFoundException } from "../common/exceptions/common-exceptions";
import { slugifyUnique } from "../common/utils/slugify";
import { MAX_CATEGORY_DEPTH } from "@kiro/config";
import { AuditLogService } from "../audit/audit-log.service";
import { NotificationsService } from "../notifications/notifications.service";
import type { CreateCategoryDto } from "./dto/create-category.dto";
import { categoryKey } from "./category-name";
import type { UpdateCategoryDto } from "../admin/dto/update-category.dto";

@Injectable()
export class CategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Public tree: top-level categories with their children nested (§16). */
  async listTree() {
    const categories = await this.prisma.category.findMany({
      where: { status: "ACTIVE" },
      orderBy: { sortOrder: "asc" },
    });

    const byParent = new Map<string | null, typeof categories>();
    for (const category of categories) {
      const key = category.parentId;
      byParent.set(key, [...(byParent.get(key) ?? []), category]);
    }

    const attachChildren = (parentId: string | null): unknown[] =>
      (byParent.get(parentId) ?? []).map((category) => ({
        ...category,
        children: attachChildren(category.id),
      }));

    return attachChildren(null);
  }

  /**
   * User-created categories (§16, §38) start PENDING — an admin approves,
   * renames, reparents, merges, or hides them (Phase 10 admin endpoints).
   */
  /** Admin view: every category regardless of status, with who suggested it. */
  listAllForAdmin() {
    return this.prisma.category.findMany({
      orderBy: [{ status: "asc" }, { sortOrder: "asc" }, { nameUk: "asc" }],
      select: {
        id: true,
        parentId: true,
        slug: true,
        nameUk: true,
        nameEn: true,
        status: true,
        source: true,
        createdAt: true,
        createdByUser: { select: { id: true, name: true, nickname: true, email: true } },
      },
    });
  }

  async adminUpdate(adminId: string, id: string, dto: UpdateCategoryDto) {
    const before = await this.prisma.category.findUnique({ where: { id } });
    if (!before) throw new ResourceNotFoundException("Category not found");
    if (before.status === "MERGED") {
      throw new ApiException("VALIDATION_ERROR", "A merged category can't be edited", 400);
    }
    const updated = await this.prisma.category.update({ where: { id }, data: dto });
    // Whoever suggested it hears the outcome (the suggestion sat PENDING and invisible until now).
    if (before.status === "PENDING" && before.createdByUserId && (dto.status === "ACTIVE" || dto.status === "ARCHIVED")) {
      await this.notifications
        .create({
          userId: before.createdByUserId,
          type: "MODERATION_UPDATE",
          title: dto.status === "ACTIVE" ? "Category approved" : "Category not approved",
          body: dto.status === "ACTIVE" ? `Your suggested category "${before.nameUk}" was approved and is now available.` : `Your suggested category "${before.nameUk}" wasn't approved.`,
        })
        .catch(() => undefined);
    }
    await this.auditLog.record({
      actorUserId: adminId,
      action: dto.status && dto.status !== before.status ? `CATEGORY_${dto.status}` : "CATEGORY_UPDATE",
      entityType: "Category",
      entityId: id,
      before: { nameUk: before.nameUk, nameEn: before.nameEn, status: before.status },
      after: dto,
    });
    return updated;
  }

  async create(userId: string, dto: CreateCategoryDto) {
    if (dto.parentId) {
      const parent = await this.prisma.category.findUnique({ where: { id: dto.parentId } });
      if (!parent || parent.status !== "ACTIVE") {
        throw new ApiException("NOT_FOUND", "Parent category not found", 404);
      }
      // Max tree depth is 2 (§16): a category with its own parent is already
      // depth 1, so it can't itself be used as a parent (that would be depth 2
      // children, i.e. 3 levels).
      if (parent.parentId) {
        throw new ApiException(
          "VALIDATION_ERROR",
          `Category tree depth cannot exceed ${MAX_CATEGORY_DEPTH}`,
          400,
        );
      }
    }

    await this.assertNameIsNew([dto.nameUk, dto.nameEn]);

    let slug = slugifyUnique(dto.nameUk);
    // Vanishingly unlikely, but a slug collision is a real constraint we must
    // not 500 on — regenerate once rather than trusting randomness blindly.
    if (await this.prisma.category.findUnique({ where: { slug } })) {
      slug = slugifyUnique(dto.nameUk);
    }

    const created = await this.prisma.category.create({
      data: {
        slug,
        nameUk: dto.nameUk,
        nameEn: dto.nameEn ?? dto.nameUk,
        parentId: dto.parentId,
        status: "PENDING",
        source: "USER_CREATED",
        createdByUserId: userId,
      },
    });
    await this.notifications
      .notifyStaff({ roles: ["ADMIN", "SUPER_ADMIN"], title: "New category to approve", body: `"${dto.nameUk}" is waiting for approval.`, adminTab: "categories", excludeUserId: userId })
      .catch(() => undefined);
    return created;
  }

  /**
   * Refuses a suggestion that is already there, in either language: live, waiting for approval, or merged into another one
   * (then the answer names that one). Rejected (archived) names may be suggested again. `details` tells the client which
   * category to offer instead.
   */
  private async assertNameIsNew(names: (string | undefined)[]): Promise<void> {
    const wanted = new Set(names.filter((n): n is string => !!n).map(categoryKey).filter(Boolean));
    if (wanted.size === 0) throw new ApiException("VALIDATION_ERROR", "Category name must contain letters or digits", 400);
    const all = await this.prisma.category.findMany({
      where: { status: { in: ["ACTIVE", "PENDING", "MERGED"] } },
      select: { id: true, nameUk: true, nameEn: true, status: true, mergedIntoCategoryId: true },
    });
    const same = all.filter((c) => wanted.has(categoryKey(c.nameUk)) || wanted.has(categoryKey(c.nameEn)));
    const rank = { ACTIVE: 0, PENDING: 1, MERGED: 2, HIDDEN: 3, ARCHIVED: 3 };
    let existing = same.sort((a, b) => rank[a.status] - rank[b.status])[0];
    if (!existing) return;
    if (existing.status === "MERGED") existing = all.find((c) => c.id === existing!.mergedIntoCategoryId) ?? existing;
    throw new ApiException("CATEGORY_ALREADY_EXISTS", `Category "${existing.nameUk}" already exists`, 409, {
      categoryId: [existing.id],
      nameUk: [existing.nameUk],
      nameEn: [existing.nameEn],
      status: [existing.status],
    });
  }

  /**
   * §76 — merges `sourceId` into `targetCategoryId`: every event (main and
   * additional category), subscription, saved interest and subcategory
   * pointing at the source is repointed to the target, the source row is
   * kept (never hard-deleted — it may still be referenced historically) and
   * marked MERGED with `mergedIntoCategoryId` set, and affected event owners
   * are notified.
   */
  async merge(adminId: string, sourceId: string, targetCategoryId: string) {
    if (sourceId === targetCategoryId) {
      throw new ApiException("VALIDATION_ERROR", "A category can't be merged into itself", 400);
    }

    const [source, target] = await Promise.all([
      this.prisma.category.findUnique({ where: { id: sourceId } }),
      this.prisma.category.findUnique({ where: { id: targetCategoryId } }),
    ]);
    if (!source) throw new ResourceNotFoundException("Category not found");
    if (!target || target.status === "MERGED") {
      throw new ApiException("VALIDATION_ERROR", "Target category not found or itself merged", 400);
    }

    const affectedEvents = await this.prisma.event.findMany({
      where: { categoryId: sourceId },
      select: { id: true, ownerId: true, title: true },
      distinct: ["ownerId"],
    });

    const merged = await this.prisma.$transaction(async (tx) => {
      await tx.event.updateMany({ where: { categoryId: sourceId }, data: { categoryId: targetCategoryId } });

      // Additional categories: move them over, without listing the target twice on one event (or next to itself as main).
      const extra = await tx.eventCategory.findMany({ where: { categoryId: sourceId }, select: { eventId: true, createdAt: true } });
      if (extra.length > 0) {
        await tx.eventCategory.createMany({ data: extra.map((x) => ({ ...x, categoryId: targetCategoryId })), skipDuplicates: true });
        await tx.eventCategory.deleteMany({ where: { categoryId: sourceId } });
      }
      await tx.eventCategory.deleteMany({ where: { categoryId: targetCategoryId, event: { categoryId: targetCategoryId } } });

      // Someone following both keeps one subscription.
      const already = await tx.subscription.findMany({ where: { categoryId: targetCategoryId }, select: { userId: true, scope: true, organizerId: true } });
      for (const s of already) {
        await tx.subscription.deleteMany({ where: { categoryId: sourceId, userId: s.userId, scope: s.scope, organizerId: s.organizerId } });
      }
      await tx.subscription.updateMany({
        where: { categoryId: sourceId },
        data: { categoryId: targetCategoryId },
      });

      const interested = await tx.userPreferences.findMany({ where: { preferredCategoryIds: { has: sourceId } }, select: { userId: true, preferredCategoryIds: true } });
      for (const p of interested) {
        const ids = [...new Set(p.preferredCategoryIds.map((id) => (id === sourceId ? targetCategoryId : id)))];
        await tx.userPreferences.update({ where: { userId: p.userId }, data: { preferredCategoryIds: ids } });
      }

      await tx.category.updateMany({ where: { parentId: sourceId, id: { not: targetCategoryId } }, data: { parentId: targetCategoryId } });
      return tx.category.update({
        where: { id: sourceId },
        data: { status: "MERGED", mergedIntoCategoryId: targetCategoryId },
      });
    });

    await this.auditLog.record({
      actorUserId: adminId,
      action: "CATEGORY_MERGE",
      entityType: "Category",
      entityId: sourceId,
      before: { status: source.status, mergedIntoCategoryId: source.mergedIntoCategoryId },
      after: { status: "MERGED", mergedIntoCategoryId: targetCategoryId },
    });

    await Promise.all(
      affectedEvents.map((event) =>
        this.notifications.create({
          userId: event.ownerId,
          type: "CATEGORY_MERGED",
          title: "A category you used was merged",
          body: `"${source.nameUk}" was merged into "${target.nameUk}". Your event "${event.title}" now uses the new category.`,
          payloadJson: { sourceCategoryId: sourceId, targetCategoryId },
        }),
      ),
    );

    return merged;
  }
}
