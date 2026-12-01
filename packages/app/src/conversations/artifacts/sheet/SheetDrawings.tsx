import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, RefObject } from "react";
import type { ArtifactReviewAnchor, OfficeView } from "@openfox/api";
import { useT } from "@openfox/i18n";
import { regionFromPoints } from "../regions";
import type { SelectionRect } from "../selection";
import type { SheetFrame, SheetReply } from "./protocol";

type Sheet = NonNullable<OfficeView["spreadsheet"]>["sheets"][number];
type Drawing = Sheet["drawings"][number];
export type DrawingViewport = {
  rect: (drawing: Drawing, sheet: Sheet, zoom: number) => CSSProperties;
  subscribe: (update: () => void) => () => void;
};

function DrawingPixels({ frame, index }: { frame: SheetFrame; index: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const { x, y, w, h } = frame.objects[index]!;
    const ratio = frame.bitmap.width / frame.width;
    const target = canvas.current!;
    target.width = Math.max(1, Math.ceil(w * ratio));
    target.height = Math.max(1, Math.ceil(h * ratio));
    target
      .getContext("2d")
      ?.drawImage(
        frame.bitmap,
        x * ratio,
        y * ratio,
        w * ratio,
        h * ratio,
        0,
        0,
        target.width,
        target.height,
      );
  }, [frame, index]);
  return <canvas ref={canvas} className="block h-full w-full" />;
}

export function SheetDrawings({
  view,
  blob,
  loadWorkbook,
  index,
  viewport,
  zoom,
  editable,
  onSelect,
}: {
  view: OfficeView;
  blob: Blob;
  loadWorkbook?: (signal: AbortSignal) => Promise<Blob>;
  index: number;
  viewport: RefObject<DrawingViewport | null>;
  zoom: number;
  editable: boolean;
  onSelect?: (anchor: ArtifactReviewAnchor, rect: SelectionRect) => void;
}) {
  const t = useT();
  const [frame, setFrame] = useState<SheetFrame>();
  const [failed, setFailed] = useState(false);
  const [, setPosition] = useState(0);
  const loader = useRef(loadWorkbook);
  loader.current = loadWorkbook;
  const sheet = view.spreadsheet!.sheets[index]!;
  useEffect(() => {
    const controller = new AbortController();
    const worker = new Worker(new URL("./sheet.worker.ts", import.meta.url), {
      type: "module",
    });
    let bitmap: ImageBitmap | undefined;
    worker.onmessage = ({ data }: MessageEvent<SheetReply>) => {
      if (data.kind === "ready") worker.postMessage({ kind: "sheet", index });
      if (data.kind === "error") setFailed(true);
      if (data.kind === "sheet") {
        bitmap = data.bitmap;
        setFrame(data);
      }
    };
    worker.onerror = () => setFailed(true);
    void (async () => {
      const source =
        loader.current && view.sha256 !== view.spreadsheet!.sha256
          ? await loader.current(controller.signal)
          : blob;
      const bytes = await source.arrayBuffer();
      if (!controller.signal.aborted)
        worker.postMessage({ kind: "open", view, bytes }, [bytes]);
    })().catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      worker.terminate();
      bitmap?.close();
    };
  }, [view, blob, index]);
  useEffect(
    () => viewport.current?.subscribe(() => setPosition((value) => value + 1)),
    [viewport],
  );
  if (failed)
    return (
      <span
        role="status"
        className="pointer-events-none absolute bottom-3 right-3 rounded bg-surface-card px-2 text-caption text-fg-muted"
      >
        {t("artifacts.review.sheetDrawingsFailed")}
      </span>
    );
  if (!frame || !viewport.current) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-clip">
      {frame.objects.map((object, i) => {
        const drawing = sheet.drawings[i]!;
        const style = viewport.current!.rect(drawing, sheet, zoom);
        const pixels = <DrawingPixels frame={frame} index={i} />;
        if (!editable || !onSelect)
          return (
            <div
              key={i}
              role="img"
              aria-label={object.name}
              className="absolute"
              style={style}
            >
              {pixels}
            </div>
          );
        return (
          <button
            key={i}
            type="button"
            aria-label={object.name}
            className="pointer-events-auto absolute cursor-pointer focus-visible:ring-2 focus-visible:ring-accent"
            style={style}
            onClick={(event) => {
              const anchor = regionFromPoints(
                { x: object.x / frame.width, y: object.y / frame.height },
                {
                  x: (object.x + object.w) / frame.width,
                  y: (object.y + object.h) / frame.height,
                },
                index + 1,
                0,
              );
              if (anchor)
                onSelect(anchor, event.currentTarget.getBoundingClientRect());
            }}
          >
            {pixels}
          </button>
        );
      })}
    </div>
  );
}
