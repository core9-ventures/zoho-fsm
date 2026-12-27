"use client";

import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/lib/app-name";

type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<unknown> };

const KEY = "dsAppOfferHidden";
const hiddenUntil = () => {
  try {
    return Number(localStorage.getItem(KEY) || 0);
  } catch {
    return 0;
  }
};
const hideFor14Days = () => {
  try {
    localStorage.setItem(KEY, String(Date.now() + 14 * 864e5));
  } catch {
    /* private window: the offer simply shows again next time */
  }
};

/**
 * Phone app (old portal: platform.js "phone app"): offers "Install" on phones
 * (Android/desktop Chrome prompt, or Safari's "Add to Home Screen" steps on iPhone). Hidden for 14 days on ✕.
 */
export function AppInstall() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [ios, setIos] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const standalone =
      matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
    if (standalone || hiddenUntil() > Date.now()) return;
    const isIos =
      /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPrompt);
      if (matchMedia("(max-width: 900px)").matches) setShow(true);
    };
    const onInstalled = () => setShow(false);
    addEventListener("beforeinstallprompt", onPrompt);
    addEventListener("appinstalled", onInstalled);
    let t: ReturnType<typeof setTimeout> | undefined;
    if (isIos) {
      setIos(true);
      t = setTimeout(() => setShow(true), 2500);
    }
    return () => {
      removeEventListener("beforeinstallprompt", onPrompt);
      removeEventListener("appinstalled", onInstalled);
      if (t) clearTimeout(t);
    };
  }, []);

  if (!show) return null;
  const close = () => {
    hideFor14Days();
    setShow(false);
  };
  return (
    <div className="bg-popover text-popover-foreground fixed inset-x-3 bottom-20 z-50 flex items-center gap-3 rounded-xl border p-3 shadow-lg md:inset-x-auto md:right-4 md:bottom-4 md:w-96">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" className="size-10 rounded-lg" />
      <div className="min-w-0 flex-1 text-sm">
        {ios && !prompt ? (
          <>
            <p className="font-medium">Add {APP_NAME} to your iPhone</p>
            <p className="text-muted-foreground text-xs">
              In Safari, tap the Share button at the bottom, then <b>Add to Home Screen</b>.
            </p>
          </>
        ) : (
          <>
            <p className="font-medium">Get the {APP_NAME} app</p>
            <p className="text-muted-foreground text-xs">
              Opens full screen from your home screen. Works on a weak signal.
            </p>
          </>
        )}
      </div>
      {prompt && (
        <Button
          size="sm"
          onClick={async () => {
            await prompt.prompt();
            try {
              await prompt.userChoice;
            } catch {
              /* dismissed */
            }
            setPrompt(null);
            setShow(false);
          }}
        >
          Install
        </Button>
      )}
      <Button variant="ghost" size="icon" aria-label="Not now" onClick={close}>
        <X className="size-4" />
      </Button>
    </div>
  );
}
