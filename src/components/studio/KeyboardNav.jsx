import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

// Focus the page's main content: its first heading if there is one, else the main landmark.
// tabIndex -1 makes them focusable by script without adding a Tab stop.
function focusMain() {
  const main = document.querySelector("main");
  if (!main) return false;
  const target = main.querySelector("h1") ?? main;
  target.setAttribute("tabindex", "-1");
  target.classList.add("outline-none");
  target.focus({ preventScroll: false });
  return true;
}

/** First Tab stop on every page: jumps past the header and sidebar. Hidden until focused. */
export function SkipLink() {
  return (
    <a
      href="#main"
      onClick={(e) => { if (focusMain()) e.preventDefault(); }}
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
    >
      Skip to main content
    </a>
  );
}

/**
 * After moving to another page (not the first load, and not a change of tab or filter in the address),
 * put focus on the new page's heading so keyboard and screen-reader users start there and hear the page name.
 * Leaves focus alone if something inside the page already took it (a dialog, an autofocus field).
 */
export function RouteFocus() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    let tries = 0;
    const tick = () => {
      const active = document.activeElement;
      const main = document.querySelector("main");
      if (main && active && active !== document.body && main.contains(active)) return;
      if (main?.querySelector("h1") || tries > 20) { focusMain(); return; }
      tries += 1;
      timer = setTimeout(tick, 100); // the heading can arrive after data loads
    };
    let timer = setTimeout(tick, 50);
    return () => clearTimeout(timer);
  }, [pathname]);
  return null;
}
