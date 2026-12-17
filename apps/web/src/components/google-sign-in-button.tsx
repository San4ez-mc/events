"use client";

import { useEffect, useRef, useState } from "react";
import { useAuth, ApiRequestError } from "@/lib/auth-context";
import { useTranslations } from "@/lib/locale-context";
import { readInviteCode } from "@/lib/invite-code";
import { attributionQuery, parseAttribution, ATTRIBUTION_COOKIE } from "@/lib/attribution";

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const GSI_SRC = "https://accounts.google.com/gsi/client";

interface GsiWindow {
  google?: {
    accounts: {
      id: {
        initialize: (config: {
          client_id: string;
          callback: (response: { credential: string }) => void;
        }) => void;
        renderButton: (
          parent: HTMLElement,
          options: Record<string, unknown>,
        ) => void;
      };
    };
  };
}

function loadGsi(): Promise<void> {
  return new Promise((resolve, reject) => {
    if ((window as unknown as GsiWindow).google) return resolve();
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${GSI_SRC}"]`,
    );
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener(
      "error",
      () => reject(new Error("gsi load failed")),
      { once: true },
    );
    if (!existing) {
      script.src = GSI_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

/**
 * Browsers built into other apps (Threads, Instagram, Facebook, TikTok...) — Google refuses to sign anyone in there, and the
 * button simply does nothing. On an iPhone they are web views without the "Safari/" part of the user agent.
 */
export function isInAppBrowser(userAgent: string): boolean {
  if (/Barcelona|Instagram|FBAN|FBAV|FB_IAB|Threads|musical_ly|BytedanceWebview|TikTok|Snapchat|Line\//i.test(userAgent)) return true;
  if (/iPhone|iPad|iPod/.test(userAgent)) return !/Safari\//.test(userAgent);
  return /; wv\)/.test(userAgent);
}

/** §9 — "Continue with Google". Hidden entirely when no client ID is configured. */
export function GoogleSignInButton({ onSuccess }: { onSuccess: () => void }) {
  const { loginWithGoogle } = useAuth();
  const { t, locale } = useTranslations();
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [inApp, setInApp] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setInApp(isInAppBrowser(navigator.userAgent));
  }, []);

  // §95 — the SOCIAL_LOGIN flag can switch Google sign-in off without a deploy.
  useEffect(() => {
    fetch("/api/v1/config/flags")
      .then((r) => (r.ok ? r.json() : null))
      .then((flags) => flags && setEnabled(flags.SOCIAL_LOGIN !== false))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!CLIENT_ID || !enabled || inApp) return;
    let cancelled = false;
    loadGsi()
      .then(() => {
        const gsi = (window as unknown as GsiWindow).google;
        if (cancelled || !gsi || !container.current) return;
        gsi.accounts.id.initialize({
          client_id: CLIENT_ID,
          callback: ({ credential }) => {
            setError(null);
            loginWithGoogle(credential)
              .then(onSuccess)
              .catch((err) =>
                setError(
                  err instanceof ApiRequestError
                    ? t(`errors.${err.code}`)
                    : t("common.somethingWentWrong"),
                ),
              );
          },
        });
        gsi.accounts.id.renderButton(container.current, {
          theme: "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          locale,
          width: container.current.offsetWidth || 320,
        });
      })
      .catch(() => setError(t("common.somethingWentWrong")));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initialise the Google button once per mount/locale
  }, [locale, inApp]);

  if (!CLIENT_ID) return null;

  /** The address to open in the real browser; the invitation code goes along because cookies are not shared with it. */
  async function copyLink() {
    const url = new URL(window.location.href);
    const ref = readInviteCode();
    if (ref && !url.searchParams.get("ref")) url.searchParams.set("ref", ref);
    // The ad tags go along too, for the same reason.
    try {
      const saved = parseAttribution(decodeURIComponent(window.localStorage.getItem(ATTRIBUTION_COOKIE) ?? ""));
      for (const [key, value] of new URLSearchParams(attributionQuery(saved))) if (!url.searchParams.get(key)) url.searchParams.set(key, value);
    } catch {
      // No saved tags: nothing to add.
    }
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
    } catch {
      window.prompt(t("auth.inApp.copyLink"), url.toString());
    }
  }

  if (inApp && enabled) {
    return (
      <div className="flex flex-col gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
        <p className="font-semibold">{t("auth.inApp.title")}</p>
        <p>{t("auth.inApp.text")}</p>
        <button type="button" onClick={() => void copyLink()} className="self-start rounded-md border border-amber-400 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:bg-transparent dark:text-amber-200">
          {copied ? t("auth.inApp.copied") : t("auth.inApp.copyLink")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 text-xs text-muted">
        <span className="h-px flex-1 bg-border" />
        {t("auth.orContinueWith")}
        <span className="h-px flex-1 bg-border" />
      </div>
      <div ref={container} className="flex min-h-11 justify-center" />
      {error && (
        <p role="alert" className="text-center text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
