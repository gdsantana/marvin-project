import { useEffect, type RefObject } from "react";
import { backClaims } from "@/lib/back-claims";

// Settles once the history entry left by a closed dialog is gone, so the next dialog adds its own after that.
let returned: Promise<void> = Promise.resolve();
const waiting: (() => void)[] = [];
const settle = () => { if (!backClaims.size) waiting.splice(0).forEach(run => run()); };

/**
 * Runs a navigation once the dialog that is closing has removed its history entry.
 * Before that, the navigation could be written over that entry and then be undone by its removal.
 */
export function afterDialogCloses(run: () => void) {
  waiting.push(run);
  settle();
}

/**
 * Makes the system Back action close an open dialog instead of leaving the screen.
 * The dialog adds a history entry for the same address and removes it when it closes.
 */
export function useBackCloses(popup: RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    let mounted = true, marker = 0, address = "", following = false;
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
    // A link closes the dialog while it navigates, so its entry stays: removing it could undo the navigation.
    const element = popup.current;
    const onClick = (event: MouseEvent) => {
      following = !event.metaKey && !event.ctrlKey && event.target instanceof Element && event.target.closest("a[href]") !== null;
    };
    element?.addEventListener("click", onClick);
    backClaims.add(onBack);
    void returned.then(mark);
    return () => {
      mounted = false;
      element?.removeEventListener("click", onClick);
      backClaims.delete(onBack);
      // Closing may also have changed the address, as on /new. That entry is no longer the dialog's to remove.
      if (!isMarked() || window.location.href !== address || following) return settle();
      returned = new Promise(resolve => {
        const onReturn = () => {
          backClaims.delete(onReturn);
          resolve();
          settle();
          return true;
        };
        backClaims.add(onReturn);
      });
      window.history.back();
    };
  }, [popup, close]);
}
