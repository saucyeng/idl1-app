import { useEffect, type RefObject } from "react";

/** Shows `layer`, which covers the window so its charts can be placed in
 *  window coordinates, only inside `panel`: unclipped, a chart scrolled out of
 *  the panel would paint over the toolbar. With no panel it isn't clipped. */
export function useClipToPanel(layer: RefObject<HTMLElement | null>, panel: HTMLElement | null): void {
  useEffect(() => {
    const element = layer.current;
    if (element === null || panel === null) return;
    const clip = () => {
      const { top, right, bottom, left } = panel.getBoundingClientRect();
      element.style.clipPath = `inset(${top}px ${window.innerWidth - right}px ${window.innerHeight - bottom}px ${left}px)`;
    };
    clip();
    const observer = new ResizeObserver(clip);
    observer.observe(panel);
    window.addEventListener("resize", clip);
    document.addEventListener("scroll", clip, { capture: true, passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", clip);
      document.removeEventListener("scroll", clip, { capture: true });
      element.style.clipPath = "";
    };
  }, [layer, panel]);
}
