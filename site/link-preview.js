/** @typedef {{href: string, imageSrc: string, caption: string, variant?: 'project', children: import('react').ReactNode}} LinkPreviewProps */

// Aceternity's static Link Preview adapted for the portfolio's existing React runtime.
// https://ui.aceternity.com/components/link-preview
/** @param {typeof import('react')} React */
export function createLinkPreview(React) {
  const { createElement: h, useEffect, useRef, useState } = React;

  /** @param {LinkPreviewProps} props */
  return function LinkPreview({ href, imageSrc, caption, variant, children }) {
    const project = variant === "project";
    const link = useRef(/** @type {HTMLAnchorElement | null} */ (null));
    const panel = useRef(/** @type {HTMLSpanElement | null} */ (null));
    const [hovered, setHovered] = useState(false);
    const [focused, setFocused] = useState(false);
    const [dismissed, setDismissed] = useState(false);
    const [requested, setRequested] = useState(!project);
    const [imageStatus, setImageStatus] = useState(/** @type {'pending' | 'ready' | 'unavailable'} */ ("pending"));
    const open = !dismissed && (hovered || focused);
    const visible = open && (!project || imageStatus !== "pending");

    function positionPreview() {
      if (!link.current || !panel.current) return;
      const anchor = link.current.getBoundingClientRect();
      const preview = panel.current.getBoundingClientRect();
      const gutter = 12;
      if (project && window.innerWidth - anchor.right >= preview.width + gutter * 2) {
        const center = anchor.top + (anchor.height - preview.height) / 2;
        const top = Math.max(gutter, Math.min(center, window.innerHeight - preview.height - gutter));
        link.current.dataset.previewSide = "right";
        link.current.style.setProperty("--preview-top", `${top - anchor.top}px`);
        return;
      }
      const left = Math.max(gutter, Math.min(anchor.left, window.innerWidth - preview.width - gutter));
      const roomBelow = window.innerHeight - anchor.bottom;
      link.current.dataset.previewSide = anchor.top < preview.height + gutter && roomBelow > anchor.top
        ? "bottom" : "top";
      link.current.style.setProperty("--preview-offset", `${left - anchor.left}px`);
    }

    useEffect(() => {
      if (!open || requested) return;
      const delay = window.setTimeout(() => setRequested(true), 90);
      return () => window.clearTimeout(delay);
    }, [open, requested]);

    useEffect(() => {
      if (visible) positionPreview();
    }, [visible]);

    useEffect(() => {
      if (!open) return;

      function dismissOnEscape(/** @type {KeyboardEvent} */ event) {
        if (event.key === "Escape") setDismissed(true);
      }

      window.addEventListener("resize", positionPreview);
      window.addEventListener("scroll", positionPreview, { passive: true });
      document.addEventListener("keydown", dismissOnEscape);
      return () => {
        window.removeEventListener("resize", positionPreview);
        window.removeEventListener("scroll", positionPreview);
        document.removeEventListener("keydown", dismissOnEscape);
      };
    }, [open]);

    return h("a", {
      ref: link,
      className: project ? "link-preview project-preview work-row" : "link-preview",
      href,
      ...(project ? { target: "_blank", rel: "noreferrer" } : {}),
      "data-preview-open": visible,
      onPointerEnter: (event) => {
        if (event.pointerType === "touch") return;
        positionPreview();
        setDismissed(false);
        setHovered(true);
      },
      onPointerLeave: () => {
        link.current?.style.removeProperty("--preview-shift");
        setHovered(false);
      },
      onFocus: (event) => {
        if (!event.currentTarget.matches(":focus-visible")) return;
        positionPreview();
        setDismissed(false);
        setFocused(true);
      },
      onBlur: () => setFocused(false),
      onPointerMove: (event) => {
        if (event.pointerType !== "mouse") return;
        if (panel.current?.contains(/** @type {Node} */ (event.target))) return;
        const label = event.currentTarget.getBoundingClientRect();
        const offset = (event.clientX - label.left - label.width / 2) * 0.24;
        const shift = Math.max(-5, Math.min(5, offset));
        link.current?.style.setProperty("--preview-shift", `${shift}px`);
      },
    }, project ? children : h("span", { className: "link-preview-label" }, children),
    h("span", { ref: panel, className: "link-preview-panel", "aria-hidden": true },
      h("span", { className: "link-preview-card" },
        requested && imageStatus !== "unavailable" ? h("img", {
          src: imageSrc, alt: "", width: project ? 560 : 200, height: project ? 350 : 200, decoding: "async",
          onLoad: () => setImageStatus("ready"),
          onError: () => setImageStatus("unavailable"),
        }) : null,
        h("span", { className: "link-preview-caption" }, caption))));
  };
}
