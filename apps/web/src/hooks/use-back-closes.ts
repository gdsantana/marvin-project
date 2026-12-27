import { useEffect, type RefObject } from "react";
import { backClaims } from "@/lib/back-claims";

// Settles once the history entry left by a closed dialog is gone, so the next dialog adds its own after that.
let returned: Promise<void> = Promise.resolve();

/**
 * Makes the system Back action close an open dialog instead of leaving the screen.
 * The dialog adds a history entry for the same address and removes it when it closes.
 */
export function useBackCloses(popup: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    let mounted = true, marker = 0, address = "";
    const isMarked = () => marker !== 0 && window.history.state?.dialog === marker;
    const mark = () => {
      if (!mounted) return;
      marker = Math.random();
      address = window.location.href;
      window.history.pushState({ ...window.history.state, dialog: marker }, "");
    };
    const onBack = () => {
      if (!marker || isMarked() || window.location.href !== address) return false;
      marker = 0;
      close();
      // Still open when the form is being saved or asks before discarding: the next Back must work too.
      setTimeout(() => { if (popup.current?.hasAttribute("data-open")) mark(); });
      return true;
    };
    backClaims.add(onBack);
    void returned.then(mark);
    return () => {
      mounted = false;
      backClaims.delete(onBack);
      // Closing may also have changed the address, as on /new. That entry is no longer the dialog's to remove.
      if (!isMarked() || window.location.href !== address) return;
      returned = new Promise(resolve => {
        const onReturn = () => {
          backClaims.delete(onReturn);
          resolve();
          return true;
        };
        backClaims.add(onReturn);
      });
      window.history.back();
    };
  }, [popup, close]);
}
