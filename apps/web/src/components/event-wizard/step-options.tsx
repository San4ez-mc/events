"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslations } from "@/lib/locale-context";
import { api } from "@/lib/api-client";
import type { Category } from "@/lib/geo-types";
import { TextField } from "@/components/ui/text-field";
import type { RegistrationFieldType } from "@kiro/types";
import { sanitizeAmount, sanitizeCount } from "@/lib/price-input";
import type { StepProps, WizardField } from "./types";

const MAX_ADDITIONAL_CATEGORIES = 5;

const FIELD_TYPES: RegistrationFieldType[] = [
  "TEXT",
  "TEXTAREA",
  "NUMBER",
  "PHONE",
  "EMAIL",
  "SELECT",
  "CHECKBOX",
];
const input = "rounded-md border border-border bg-background px-3 py-2 text-sm";

/** §25/§39/§68 — advanced organizer settings: visibility, deadline, 18+, rules, payment link, custom registration questions. */
export function StepOptions({ data, onChange }: StepProps) {
  const { t, locale } = useTranslations();
  const [categories, setCategories] = useState<Category[] | null>(null);

  useEffect(() => {
    (async () => {
      const res = await api.GET("/api/v1/categories");
      if (res.data) setCategories(res.data as Category[]);
    })();
  }, []);

  function updateField(index: number, patch: Partial<WizardField>) {
    onChange({
      fields: data.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    });
  }

  function toggleAdditionalCategory(id: string) {
    const selected = data.additionalCategoryIds.includes(id);
    if (selected) {
      onChange({ additionalCategoryIds: data.additionalCategoryIds.filter((x) => x !== id) });
    } else if (data.additionalCategoryIds.length < MAX_ADDITIONAL_CATEGORIES) {
      onChange({ additionalCategoryIds: [...data.additionalCategoryIds, id] });
    }
  }

  const flatCategories = (categories ?? []).flatMap((c) => (c.children.length > 0 ? c.children : [c])).filter((c) => c.id !== data.categoryId);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          {t("events.wizard.visibility")}
        </span>
        <div className="flex gap-2">
          {(["PUBLIC", "PRIVATE"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => onChange({ visibility: v })}
              className={`rounded-md border px-4 py-2 text-sm font-medium ${data.visibility === v ? "accent-gradient border-transparent text-white" : "border-border hover:bg-surface"}`}
            >
              {v === "PUBLIC"
                ? t("events.wizard.visibilityPublic")
                : t("events.wizard.visibilityLink")}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted">
          {t("events.wizard.visibilityHint")}
        </p>
      </div>

      <TextField
        label={t("events.wizard.registrationDeadline")}
        type="datetime-local"
        value={data.registrationDeadline}
        onChange={(v) => onChange({ registrationDeadline: v })}
      />

      <label className="flex items-center justify-between gap-4 text-sm">
        <span>
          <span className="font-medium">{t("events.wizard.adultsOnly")}</span>
          <span className="block text-xs text-muted">
            {t("events.wizard.adultsOnlyHint")}
          </span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--accent-from)]"
          checked={data.adultsOnly}
          onChange={(e) => onChange(e.target.checked ? { adultsOnly: true, forKids: false } : { adultsOnly: false })}
        />
      </label>

      <label className="flex items-center justify-between gap-4 text-sm">
        <span>
          <span className="font-medium">{t("events.wizard.forKids")}</span>
          <span className="block text-xs text-muted">{t("events.wizard.forKidsHint")}</span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--accent-from)]"
          checked={data.forKids}
          onChange={(e) => onChange(e.target.checked ? { forKids: true, adultsOnly: false } : { forKids: false })}
        />
      </label>

      <label className="flex items-center justify-between gap-4 text-sm">
        <span>
          <span className="font-medium">{t("events.wizard.womenOnly")}</span>
          <span className="block text-xs text-muted">{t("events.wizard.womenOnlyHint")}</span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--accent-from)]"
          checked={data.womenOnly}
          onChange={(e) => onChange(e.target.checked ? { womenOnly: true, menOnly: false } : { womenOnly: false })}
        />
      </label>

      <label className="flex items-center justify-between gap-4 text-sm">
        <span>
          <span className="font-medium">{t("events.wizard.menOnly")}</span>
          <span className="block text-xs text-muted">{t("events.wizard.menOnlyHint")}</span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--accent-from)]"
          checked={data.menOnly}
          onChange={(e) => onChange(e.target.checked ? { menOnly: true, womenOnly: false } : { menOnly: false })}
        />
      </label>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="rules" className="text-sm font-medium">
          {t("events.wizard.rules")}
        </label>
        <textarea
          id="rules"
          rows={4}
          maxLength={10000}
          value={data.rules}
          onChange={(e) => onChange({ rules: e.target.value })}
          className={input}
        />
      </div>

      {data.priceType !== "FREE" && (
        <>
          <div>
            <TextField
              label={t("events.wizard.paymentUrl")}
              type="url"
              value={data.paymentUrl}
              onChange={(v) => onChange({ paymentUrl: v })}
              placeholder="https://"
            />
            <p className="mt-1 text-xs text-muted">{t("events.wizard.paymentUrlHint")}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="paymentDetails" className="text-sm font-medium">
              {t("events.wizard.paymentDetails")}
            </label>
            <textarea
              id="paymentDetails"
              rows={4}
              maxLength={2000}
              value={data.paymentDetails}
              onChange={(e) => onChange({ paymentDetails: e.target.value })}
              className={input}
            />
            <p className="text-xs text-muted">{t("events.wizard.paymentDetailsHint")}</p>
          </div>
        </>
      )}

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">{t("events.wizard.additionalCategories")}</h3>
        <p className="text-xs text-muted">{t("events.wizard.additionalCategoriesHint")}</p>
        {categories === null && <p className="text-xs text-muted">{t("common.loading")}</p>}
        <div className="flex flex-wrap gap-2">
          {flatCategories.map((c) => {
            const on = data.additionalCategoryIds.includes(c.id);
            const disabled = !on && data.additionalCategoryIds.length >= MAX_ADDITIONAL_CATEGORIES;
            return (
              <button
                key={c.id}
                type="button"
                disabled={disabled}
                onClick={() => toggleAdditionalCategory(c.id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${on ? "accent-gradient border-transparent text-white" : "border-border hover:bg-surface"}`}
              >
                {locale === "uk" ? c.nameUk : c.nameEn}
              </button>
            );
          })}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">
          {t("events.wizard.questions")}
        </h3>
        <p className="text-xs text-muted">{t("events.wizard.questionsHint")}</p>
        {data.fields.map((field, i) => (
          <div
            key={field.id ?? `new-${i}`}
            className="flex flex-col gap-2 rounded-2xl border border-border p-3"
          >
            <div className="flex gap-2">
              <input
                value={field.label}
                onChange={(e) => updateField(i, { label: e.target.value })}
                maxLength={200}
                placeholder={t("events.wizard.questionLabel")}
                aria-label={t("events.wizard.questionLabel")}
                className={`${input} flex-1`}
              />
              <button
                type="button"
                onClick={() =>
                  onChange({
                    fields: data.fields.filter((_, idx) => idx !== i),
                  })
                }
                aria-label={t("common.delete")}
                className="flex h-10 w-10 items-center justify-center rounded-md border border-border hover:bg-surface"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={field.type}
                onChange={(e) =>
                  updateField(i, {
                    type: e.target.value as RegistrationFieldType,
                  })
                }
                className={input}
                aria-label={t("events.wizard.questionType")}
              >
                {FIELD_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`events.wizard.fieldTypes.${type}`)}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--accent-from)]"
                  checked={field.required}
                  onChange={(e) =>
                    updateField(i, { required: e.target.checked })
                  }
                />
                {t("events.wizard.questionRequired")}
              </label>
            </div>
            {field.type === "SELECT" && (
              <input
                value={field.options}
                onChange={(e) => updateField(i, { options: e.target.value })}
                placeholder={t("events.wizard.questionOptions")}
                aria-label={t("events.wizard.questionOptions")}
                className={input}
              />
            )}
          </div>
        ))}
        {data.fields.length < 30 && (
          <button
            type="button"
            onClick={() =>
              onChange({
                fields: [
                  ...data.fields,
                  { label: "", type: "TEXT", required: false, options: "" },
                ],
              })
            }
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-dashed border-border text-sm font-medium hover:bg-surface"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("events.wizard.addQuestion")}
          </button>
        )}
      </section>
      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">{t("events.wizard.tiers")}</h3>
        <p className="text-xs text-muted">{t("events.wizard.tiersHint")}</p>
        {data.tiers.map((tier, i) => (
          <div
            key={tier.id ?? `t-${i}`}
            className="flex flex-wrap gap-2 rounded-2xl border border-border p-3"
          >
            <input
              value={tier.name}
              maxLength={80}
              onChange={(e) =>
                onChange({
                  tiers: data.tiers.map((x, idx) =>
                    idx === i ? { ...x, name: e.target.value } : x,
                  ),
                })
              }
              placeholder={t("events.wizard.tierName")}
              aria-label={t("events.wizard.tierName")}
              className={`${input} min-w-0 flex-1`}
            />
            <input
              type="text"
              inputMode="decimal"
              value={tier.price}
              onChange={(e) =>
                onChange({
                  tiers: data.tiers.map((x, idx) =>
                    idx === i ? { ...x, price: sanitizeAmount(e.target.value) } : x,
                  ),
                })
              }
              placeholder={t("events.wizard.tierPrice")}
              aria-label={t("events.wizard.tierPrice")}
              className={`${input} w-28`}
            />
            <input
              type="text"
              inputMode="numeric"
              value={tier.capacity}
              onChange={(e) =>
                onChange({
                  tiers: data.tiers.map((x, idx) =>
                    idx === i ? { ...x, capacity: sanitizeCount(e.target.value) } : x,
                  ),
                })
              }
              placeholder={t("events.wizard.tierCapacity")}
              aria-label={t("events.wizard.tierCapacity")}
              className={`${input} w-28`}
            />
            <button
              type="button"
              onClick={() =>
                onChange({ tiers: data.tiers.filter((_, idx) => idx !== i) })
              }
              aria-label={t("common.delete")}
              className="flex h-10 w-10 items-center justify-center rounded-md border border-border hover:bg-surface"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        {data.tiers.length < 10 && (
          <button
            type="button"
            onClick={() =>
              onChange({
                tiers: [...data.tiers, { name: "", price: "", capacity: "" }],
              })
            }
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-dashed border-border text-sm font-medium hover:bg-surface"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("events.wizard.addTier")}
          </button>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">{t("events.wizard.faq")}</h3>
        <p className="text-xs text-muted">{t("events.wizard.faqHint")}</p>
        {data.faq.map((item, i) => (
          <div
            key={i}
            className="flex flex-col gap-2 rounded-2xl border border-border p-3"
          >
            <div className="flex gap-2">
              <input
                value={item.question}
                maxLength={200}
                onChange={(e) =>
                  onChange({
                    faq: data.faq.map((f, idx) =>
                      idx === i ? { ...f, question: e.target.value } : f,
                    ),
                  })
                }
                placeholder={t("events.wizard.faqQuestion")}
                aria-label={t("events.wizard.faqQuestion")}
                className={`${input} flex-1`}
              />
              <button
                type="button"
                onClick={() =>
                  onChange({ faq: data.faq.filter((_, idx) => idx !== i) })
                }
                aria-label={t("common.delete")}
                className="flex h-10 w-10 items-center justify-center rounded-md border border-border hover:bg-surface"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <textarea
              value={item.answer}
              rows={2}
              maxLength={2000}
              onChange={(e) =>
                onChange({
                  faq: data.faq.map((f, idx) =>
                    idx === i ? { ...f, answer: e.target.value } : f,
                  ),
                })
              }
              placeholder={t("events.wizard.faqAnswer")}
              aria-label={t("events.wizard.faqAnswer")}
              className={input}
            />
          </div>
        ))}
        {data.faq.length < 20 && (
          <button
            type="button"
            onClick={() =>
              onChange({ faq: [...data.faq, { question: "", answer: "" }] })
            }
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md border border-dashed border-border text-sm font-medium hover:bg-surface"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("events.wizard.addFaq")}
          </button>
        )}
      </section>
    </div>
  );
}
