"use client";

import { useState } from "react";
import { IoImagesOutline } from "react-icons/io5";
import { getAccessToken } from "@/lib/api-client";

/**
 * "Поділитися планами": downloads the person's "Мої плани" story picture (their next events + their invitation link) and
 * opens the share sheet with it where the browser can share files (phones), otherwise saves it as a file.
 */
export function SharePlansButton({ t }: { t: (key: string) => string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  async function run() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch("/api/v1/plans/image", { headers: { Authorization: `Bearer ${getAccessToken() ?? ""}` } });
      if (!res.ok) {
        const code = ((await res.json().catch(() => null)) as { error?: { code?: string } } | null)?.error?.code;
        setNote({ text: code && t(`errors.${code}`) !== `errors.${code}` ? t(`errors.${code}`) : t("common.somethingWentWrong"), error: true });
        return;
      }
      const blob = await res.blob();
      const file = new File([blob], "kiro-plans.jpg", { type: "image/jpeg" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => undefined);
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kiro-plans.jpg";
      a.click();
      URL.revokeObjectURL(url);
      setNote({ text: t("plans.saved"), error: false });
    } catch {
      setNote({ text: t("common.somethingWentWrong"), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1 rounded-[14px] bg-surface p-3">
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        className="accent-gradient flex items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold text-white disabled:opacity-60"
      >
        <IoImagesOutline className="h-4 w-4" aria-hidden="true" />
        {t("plans.share")}
      </button>
      <p className="text-xs text-muted">{t("plans.hint")}</p>
      {note && <p className={`text-xs ${note.error ? "text-danger" : "text-foreground"}`}>{note.text}</p>}
    </div>
  );
}
