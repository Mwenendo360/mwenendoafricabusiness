import { useEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  CONSENT_EVENT,
  OPEN_SETTINGS_EVENT,
  advertisingAllowed,
  loadPixel,
  lookupRegion,
  readConsent,
  requiresConsent,
  revokePixel,
  saveConsent,
  trackPageView,
} from "@/lib/ad-consent";

/** Meta Pixel on public news pages, with a cookie banner only where consent is required. */
export function AdConsent() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isPublic = pathname.startsWith("/news");
  const [region, setRegion] = useState<string | null>(null);
  const [showBanner, setShowBanner] = useState(false);
  const lastTracked = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    lookupRegion().then((r) => {
      if (!alive) return;
      setRegion(r);
      setShowBanner(requiresConsent(r) && !readConsent());
    });
    const onOpen = () => setShowBanner(true);
    const onChange = () => setRegion((r) => (r === null ? r : `${r}`));
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    window.addEventListener(CONSENT_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      alive = false;
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpen);
      window.removeEventListener(CONSENT_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);

  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(CONSENT_EVENT, bump);
    window.addEventListener("storage", bump);
    return () => {
      window.removeEventListener(CONSENT_EVENT, bump);
      window.removeEventListener("storage", bump);
    };
  }, []);

  useEffect(() => {
    if (region === null || !isPublic) return;
    if (!advertisingAllowed(region)) {
      revokePixel();
      return;
    }
    loadPixel();
    if (lastTracked.current !== pathname) {
      lastTracked.current = pathname;
      trackPageView();
    }
  }, [region, pathname, isPublic, tick]);

  if (!showBanner || !isPublic || region === null) return null;
  const choose = (c: "granted" | "denied") => {
    saveConsent(c, region);
    setShowBanner(false);
  };
  return (
    <div
      role="dialog"
      aria-label="Cookie settings"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-lg border bg-background p-4 shadow-lg"
    >
      <p className="text-sm text-foreground">
        With your permission, Mwenendo uses the Meta Pixel to measure visits from our Facebook and
        Instagram ads. Meta receives your page visits, device details and Meta cookie identifiers
        for ad measurement and optimisation. We keep your choices, their dates and the notice shown
        on this device, including when you withdraw. You can change this anytime under Cookie
        settings in our{" "}
        <a href="/privacy#cookies" className="underline">
          privacy policy
        </a>
        .
      </p>
      <div className="mt-3 flex gap-2">
        <Button size="sm" onClick={() => choose("granted")}>
          Accept
        </Button>
        <Button size="sm" variant="outline" onClick={() => choose("denied")}>
          Reject
        </Button>
      </div>
    </div>
  );
}
