import { useRef, useState, type PointerEvent } from "react";
import type { ArtifactReviewAnchor } from "@openfox/api";
import { displayedRegion, regionFromPoints, type Point } from "../regions";
import type { SelectionRect } from "../selection";

export function DocxPageRegions({
  page,
  active,
  anchors,
  onSelect,
}: {
  page: number;
  active: boolean;
  anchors: ArtifactReviewAnchor[];
  onSelect?: (anchor: ArtifactReviewAnchor, rect: SelectionRect) => void;
}) {
  const start = useRef<Point | null>(null);
  const [draft, setDraft] = useState<ArtifactReviewAnchor | null>(null);
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: (event.clientY - box.top) / box.height,
    };
  };
  return (
    <div
      aria-hidden="true"
      className={
        active
          ? "absolute inset-0 z-10 cursor-crosshair touch-none"
          : "pointer-events-none absolute inset-0 z-10"
      }
      onPointerDown={(event) => {
        if (!active || event.button !== 0) return;
        event.preventDefault();
        start.current = point(event);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (start.current)
          setDraft(regionFromPoints(start.current, point(event), page, 0));
      }}
      onPointerCancel={() => {
        start.current = null;
        setDraft(null);
      }}
      onPointerUp={(event) => {
        if (!start.current) return;
        const anchor = regionFromPoints(start.current, point(event), page, 0);
        start.current = null;
        setDraft(null);
        if (!anchor || !active) return;
        const box = event.currentTarget.getBoundingClientRect();
        onSelect?.(anchor, {
          left: box.left + anchor.x! * box.width,
          top: box.top + anchor.y! * box.height,
          width: anchor.width! * box.width,
          height: anchor.height! * box.height,
        });
      }}
    >
      {[...anchors, ...(draft ? [draft] : [])].map((anchor, i) => (
        <span
          key={i}
          className="pointer-events-none absolute border-2 border-accent bg-accent/10"
          style={displayedRegion(anchor, 0)}
        />
      ))}
    </div>
  );
}
