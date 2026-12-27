/** Each one says whether a history change belongs to a dialog (see use-back-closes.ts), not to a navigation. */
export const backClaims = new Set<() => boolean>();

// Listeners on window run in the order they were added, capture or not. instrumentation-client.ts loads this module before
// the router starts, which would otherwise treat the change as a navigation and drop one still in progress.
if (typeof window !== "undefined") {
  window.addEventListener("popstate", event => {
    if ([...backClaims].some(claim => claim())) event.stopImmediatePropagation();
  });
}
