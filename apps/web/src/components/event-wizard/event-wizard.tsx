"use client";

import { ScreenHeader } from "@/components/ui/screen-header";
import { IoAddCircle } from "react-icons/io5";
import { captureEvent } from "@/lib/product-analytics";
import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "@/lib/locale-context";
import { getAccessToken } from "@/lib/api-client";
import { ApiRequestError } from "@/lib/auth-context";
import { describeApiError } from "@/lib/api-error";
import type { EventDetail, EventMedia } from "@/lib/event-types";
import type { EventStatus } from "@kiro/types";
import { Button } from "@/components/ui/button";
import { StepBasics } from "./step-basics";
import { StepDatePlace } from "./step-date-place";
import { StepPrice } from "./step-price";
import { StepOptions } from "./step-options";
import { StepMedia } from "./step-media";
import { StepPreview } from "./step-preview";
import { EMPTY_WIZARD_DATA, type WizardData } from "./types";
import { checkPricing, checkTiers } from "@/lib/price-input";

function toWizardData(event: EventDetail): WizardData {
  return {
    title: event.title,
    description: event.description ?? "",
    categoryId: event.categoryId,
    format: event.format,
    startsAt: event.startsAt ? toLocalInputValue(event.startsAt) : "",
    endsAt: event.endsAt ? toLocalInputValue(event.endsAt) : "",
    cityId: event.cityId,
    districtId: event.districtId,
    addressText: event.addressText ?? "",
    googlePlaceId: event.googlePlaceId ?? null,
    latitude: event.latitude != null ? Number(event.latitude) : null,
    longitude: event.longitude != null ? Number(event.longitude) : null,
    onlineUrl: event.onlineUrl ?? "",
    priceType: event.priceType,
    price: event.price ?? "",
    priceMax: event.priceMax ?? "",
    capacity: event.capacity?.toString() ?? "",
    presetParticipants: event.presetParticipants ? String(event.presetParticipants) : "",
    minParticipants: event.minParticipants?.toString() ?? "",
    approvalMode: event.approvalMode,
    registrationMode: event.registrationMode ?? "INTERNAL",
    externalRegistrationUrl: event.externalRegistrationUrl ?? "",
    visibility: event.visibility,
    registrationDeadline: event.registrationDeadline
      ? toLocalInputValue(event.registrationDeadline)
      : "",
    adultsOnly: (event.ageRestriction ?? 0) >= 18,
    forKids: !!event.forKids,
    womenOnly: !!event.womenOnly,
    menOnly: !!event.menOnly,
    rules: event.rules ?? "",
    paymentUrl: event.paymentUrl ?? "",
    paymentDetails: event.paymentDetails ?? "",
    tiers: (event.priceOptions ?? []).map((o) => ({
      id: o.id,
      name: o.name,
      price: String(Number(o.price)),
      capacity: o.capacity?.toString() ?? "",
    })),
    faq: (event.faqItems ?? []).map((f) => ({
      question: f.question,
      answer: f.answer,
    })),
    fields: (event.registrationFields ?? []).map((f) => ({
      id: f.id,
      label: f.label,
      type: f.type,
      required: f.required,
      options: (f.optionsJson ?? []).join(", "),
    })),
    additionalCategoryIds: (event.additionalCategories ?? []).map((c) => c.category.id),
  };
}

function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Only sends fields that are meaningfully set — avoids clobbering unrelated fields with empty strings. */
function toUpdatePayload(data: WizardData): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    title: data.title || undefined,
    description: data.description || undefined,
    categoryId: data.categoryId ?? undefined,
    format: data.format,
    startsAt: data.startsAt ? new Date(data.startsAt).toISOString() : undefined,
    endsAt: data.endsAt ? new Date(data.endsAt).toISOString() : undefined,
    priceType: data.priceType,
    approvalMode: data.approvalMode,
    registrationMode: data.registrationMode,
    externalRegistrationUrl:
      data.registrationMode === "EXTERNAL"
        ? data.externalRegistrationUrl.trim() || undefined
        : undefined,
    visibility: data.visibility,
    registrationDeadline: data.registrationDeadline
      ? new Date(data.registrationDeadline).toISOString()
      : undefined,
    ageRestriction: data.adultsOnly ? 18 : 0,
    forKids: data.forKids && !data.adultsOnly,
    womenOnly: data.womenOnly && !data.menOnly,
    menOnly: data.menOnly && !data.womenOnly,
    rules: data.rules || undefined,
    paymentUrl:
      data.priceType !== "FREE" && data.paymentUrl
        ? data.paymentUrl
        : undefined,
    // Sent even when empty, so clearing the field (or making the event free) removes the details.
    paymentDetails: data.priceType !== "FREE" ? data.paymentDetails.trim() : "",
  };
  if (data.format === "OFFLINE") {
    payload.cityId = data.cityId ?? undefined;
    payload.districtId = data.districtId ?? undefined;
    payload.addressText = data.addressText || undefined;
    payload.googlePlaceId = data.googlePlaceId ?? undefined;
    if (data.latitude !== null && data.longitude !== null) {
      payload.latitude = data.latitude;
      payload.longitude = data.longitude;
    }
  } else {
    payload.onlineUrl = data.onlineUrl || undefined;
  }
  if (data.priceType === "PAID" && data.price) {
    payload.price = Number(data.price);
    payload.priceMax =
      data.priceMax && Number(data.priceMax) > Number(data.price)
        ? Number(data.priceMax)
        : 0;
  }
  if (data.registrationMode === "INTERNAL") {
    if (data.capacity) payload.capacity = Number(data.capacity);
    payload.presetParticipants = Number(data.presetParticipants || 0);
  }
  if (data.minParticipants)
    payload.minParticipants = Number(data.minParticipants);
  return payload;
}

/** Fields whose change on a published event must be confirmed: registered people get notified (mirrors the API). */
const SIGNIFICANT_FIELDS = ["startsAt", "addressText", "cityId", "districtId", "onlineUrl"] as const;

function changedSignificantFields(next: Record<string, unknown>, saved: Record<string, unknown> | null): boolean {
  return SIGNIFICANT_FIELDS.some((field) => {
    const sent = next[field];
    if (sent === undefined) return false;
    const before = saved?.[field];
    return field === "startsAt" && before ? new Date(sent as string).getTime() !== new Date(before as string).getTime() : sent !== before;
  });
}

type Step = "basics" | "media" | "datePlace" | "price" | "options" | "preview";
const STEPS: Step[] = [
  "basics",
  "media",
  "datePlace",
  "price",
  "options",
  "preview",
];
const STEP_LABEL_KEYS: Record<Step, string> = {
  basics: "events.wizard.stepBasics",
  media: "events.wizard.stepMedia",
  datePlace: "events.wizard.stepDatePlace",
  price: "events.wizard.stepPrice",
  options: "events.wizard.stepOptions",
  preview: "events.wizard.stepPreview",
};

export function EventWizard({ initialEvent }: { initialEvent?: EventDetail }) {
  const { t } = useTranslations();
  const router = useRouter();

  const [eventId, setEventId] = useState<string | null>(
    initialEvent?.id ?? null,
  );
  const [slug, setSlug] = useState<string | null>(initialEvent?.slug ?? null);
  const [status, setStatus] = useState<EventStatus>(
    initialEvent?.status ?? "DRAFT",
  );
  const [data, setData] = useState<WizardData>(
    initialEvent ? toWizardData(initialEvent) : EMPTY_WIZARD_DATA,
  );
  const [media, setMedia] = useState<EventMedia[]>(initialEvent?.media ?? []);
  // What the server holds right now, to tell a real date/place change from a form that resends the same values.
  const savedPayload = useRef<Record<string, unknown> | null>(initialEvent ? toUpdatePayload(toWizardData(initialEvent)) : null);
  const [stepIndex, setStepIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const step = STEPS[stepIndex]!;

  const handleChange = useCallback((patch: Partial<WizardData>) => {
    setData((prev) => ({ ...prev, ...patch }));
  }, []);

  async function persist(): Promise<boolean> {
    // Which block was being saved when a request failed, to name list-type fields the API reports by index.
    let section: string | null = null;
    setError(null);
    // Wrong or missing values on the step being left are explained here instead of being dropped from the request.
    const problem = step === "price" ? checkPricing(data) : step === "options" ? checkTiers(data.tiers) : null;
    if (problem) {
      setError(t(problem));
      return false;
    }
    setSaving(true);
    try {
      // Use a local variable, not the `eventId` state, for the rest of this
      // call — setEventId() below won't have flushed yet within the same
      // async function, so reading the state var here would still see null.
      let id = eventId;

      if (!id) {
        if (!data.title.trim()) {
          setError(t("events.wizard.title"));
          return false;
        }
        const res = await fetch("/api/v1/events", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Client-Platform": "web",
            Authorization: `Bearer ${getAccessToken() ?? ""}`,
          },
          credentials: "include",
          body: JSON.stringify({ title: data.title }),
        });
        const body = await res.json();
        if (!res.ok) throw new ApiRequestError(body);
        id = body.id;
        setEventId(body.id);
        setSlug(body.slug);
        router.replace(`/organizer/events/${body.id}/edit`);
      }

      const payload = toUpdatePayload(data);
      if (status === "PUBLISHED" && changedSignificantFields(payload, savedPayload.current)) {
        if (!window.confirm(t("events.wizard.confirmNotify"))) return false;
        payload.notifyParticipants = true;
      }

      const patchRes = await fetch(`/api/v1/events/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          Authorization: `Bearer ${getAccessToken() ?? ""}`,
        },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const patchBody = await patchRes.json();
      if (!patchRes.ok) throw new ApiRequestError(patchBody);
      savedPayload.current = payload;
      setSlug((patchBody as EventDetail).slug);

      // Custom registration questions are replaced as a whole set (§25).
      const fields = data.fields
        .filter((f) => f.label.trim())
        .map((f, sortOrder) => ({
          ...(f.id ? { id: f.id } : {}),
          label: f.label.trim(),
          type: f.type,
          required: f.required,
          options:
            f.type === "SELECT"
              ? f.options
                  .split(",")
                  .map((o) => o.trim())
                  .filter(Boolean)
              : undefined,
          sortOrder,
        }));
      section = t("events.wizard.questions");
      const fieldsRes = await fetch(
        `/api/v1/events/${id}/registrations/fields`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "X-Client-Platform": "web",
            Authorization: `Bearer ${getAccessToken() ?? ""}`,
          },
          credentials: "include",
          body: JSON.stringify({ fields }),
        },
      );
      if (!fieldsRes.ok) throw new ApiRequestError(await fieldsRes.json());

      section = t("events.wizard.tiers");
      const tiersRes = await fetch(`/api/v1/events/${id}/price-options`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          Authorization: `Bearer ${getAccessToken() ?? ""}`,
        },
        credentials: "include",
        body: JSON.stringify({
          items: data.tiers
            .filter((tier) => tier.name.trim() && tier.price !== "")
            .map((tier) => ({
              ...(tier.id ? { id: tier.id } : {}),
              name: tier.name.trim(),
              price: Number(tier.price),
              capacity: tier.capacity ? Number(tier.capacity) : undefined,
            })),
        }),
      });
      if (!tiersRes.ok) throw new ApiRequestError(await tiersRes.json());

      section = t("events.wizard.faq");
      const faqRes = await fetch(`/api/v1/events/${id}/faq`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          Authorization: `Bearer ${getAccessToken() ?? ""}`,
        },
        credentials: "include",
        body: JSON.stringify({
          items: data.faq.filter((f) => f.question.trim() && f.answer.trim()),
        }),
      });
      if (!faqRes.ok) throw new ApiRequestError(await faqRes.json());

      section = t("events.wizard.additionalCategories");
      const categoriesRes = await fetch(`/api/v1/events/${id}/categories`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "X-Client-Platform": "web",
          Authorization: `Bearer ${getAccessToken() ?? ""}`,
        },
        credentials: "include",
        body: JSON.stringify({ categoryIds: data.additionalCategoryIds }),
      });
      if (!categoriesRes.ok) throw new ApiRequestError(await categoriesRes.json());
      return true;
    } catch (err) {
      setError(
        err instanceof ApiRequestError
          ? describeApiError(err, t, section ?? undefined)
          : t("common.somethingWentWrong"),
      );
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function goNext() {
    const ok = await persist();
    if (ok) captureEvent("create_step", { step: stepIndex + 1 });
    if (ok && stepIndex < STEPS.length - 1) setStepIndex((i) => i + 1);
  }

  /** Tabs jump straight to a step (once the event exists), saving what's on the current one first. */
  async function goTo(index: number) {
    if (index === stepIndex || !eventId) return;
    if (await persist()) setStepIndex(index);
  }

  function goBack() {
    setStepIndex((i) => Math.max(0, i - 1));
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      {!initialEvent && (
        <div className="mb-6">
          <ScreenHeader title={t("nav.create")} subtitle={t("create.subtitle")} Icon={IoAddCircle} />
        </div>
      )}
      <ol className="mb-8 flex flex-wrap gap-2 text-xs font-medium">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => void goTo(i)}
              disabled={saving || !eventId}
              aria-current={i === stepIndex ? "step" : undefined}
              className={`rounded-full px-3 py-1 ${
                i === stepIndex
                  ? "accent-gradient text-white"
                  : i < stepIndex
                    ? "bg-surface text-muted"
                    : "text-muted"
              }`}
            >
              {t(STEP_LABEL_KEYS[s])}
            </button>
          </li>
        ))}
      </ol>

      {/* Abandoned drafts most often lack a cover: remind gently, and offer a shortcut once the draft exists. */}
      {step !== "media" && media.length === 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-surface p-3 text-sm">
          <span>{step === "basics" ? t("events.wizard.coverNudgeNext") : t("events.wizard.coverNudge")}</span>
          {step !== "basics" && eventId && (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                captureEvent("cover_nudge_click", { from: step });
                void goTo(STEPS.indexOf("media"));
              }}
              className="accent-gradient rounded-[10px] px-3 py-1.5 text-xs font-semibold text-white"
            >
              {t("events.wizard.coverAdd")}
            </button>
          )}
        </div>
      )}

      {eventId && step !== "price" && data.priceType === "PAID" && !(Number(data.price) > 0) && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-danger/50 bg-surface p-3 text-sm">
          <span className="text-danger">{t("events.wizard.noPriceWarning")}</span>
          <button type="button" disabled={saving} onClick={() => void goTo(STEPS.indexOf("price"))} className="accent-gradient rounded-[10px] px-3 py-1.5 text-xs font-semibold text-white">
            {t("events.wizard.setPrice")}
          </button>
        </div>
      )}

      <div className="mb-8">
        {step === "basics" && (
          <StepBasics data={data} onChange={handleChange} />
        )}
        {step === "media" &&
          (eventId ? (
            <StepMedia
              eventId={eventId}
              media={media}
              onMediaChange={setMedia}
            />
          ) : (
            <p className="text-sm text-muted">{t("common.loading")}</p>
          ))}
        {step === "datePlace" && (
          <StepDatePlace data={data} onChange={handleChange} />
        )}
        {step === "price" && <StepPrice data={data} onChange={handleChange} />}
        {step === "options" && (
          <StepOptions data={data} onChange={handleChange} />
        )}
        {step === "preview" && slug && eventId && (
          <StepPreview
            eventId={eventId}
            slug={slug}
            status={status}
            onStatusChange={setStatus}
          />
        )}
      </div>

      {error && (
        <p role="alert" className="mb-4 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex items-center justify-between">
        <Button variant="secondary" onClick={goBack} disabled={stepIndex === 0}>
          {t("common.back")}
        </Button>
        {stepIndex < STEPS.length - 1 ? (
          <Button onClick={goNext} loading={saving}>
            {t("common.next")}
          </Button>
        ) : (
          <Button onClick={() => router.push("/organizer/events")}>
            {t("common.done")}
          </Button>
        )}
      </div>
    </div>
  );
}
