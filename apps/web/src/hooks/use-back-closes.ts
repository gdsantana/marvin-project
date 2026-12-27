import { useEffect, type RefObject } from "react";

// Each one says whether a history change belongs to a dialog, not to a navigation.
const claims = new Set<() => boolean>();

// Listeners on window run in the order they were added, capture or not. Added while the module loads, this one runs before
// the router's, which would otherwise treat the change as a navigation and drop one still in progress.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", event => {
    if ([...claims].some(claim => claim())) event.stopImmediatePropagation();
  });
}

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
    claims.add(onBack);
    void returned.then(mark);
    return () => {
      mounted = false;
      claims.delete(onBack);
      // Closing may also have changed the address, as on /new. That entry is no longer the dialog's to remove.
      if (!isMarked() || window.location.href !== address) return;
      returned = new Promise(resolve => {
        const onReturn = () => {
          claims.delete(onReturn);
          resolve();
          return true;
        };
        claims.add(onReturn);
      });
      window.history.back();
    };
  }, [popup, close]);
}
