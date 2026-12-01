import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ComponentPropsWithoutRef,
} from "react";

import { cn } from "@openfox/ui";

/** 判断当前运行环境是否原生支持 CSS field-sizing: content。 */
function supportsFieldSizingContent(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("field-sizing", "content")
  );
}

/** 找到最近的可滚动祖先容器，回退测量高度时用于保持滚动位置不跳动。 */
function findScrollParent(node: HTMLElement | null): HTMLElement | null {
  let parent = node?.parentElement ?? null;
  while (parent) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === "auto" || overflowY === "scroll") return parent;
    parent = parent.parentElement;
  }
  return null;
}

/** 在不支持 field-sizing: content 的浏览器下按内容高度同步 textarea，避免出现内部滚动条。 */
function syncTextareaHeight(element: HTMLTextAreaElement) {
  const scroller = findScrollParent(element);
  const savedScrollTop = scroller?.scrollTop ?? 0;
  element.style.height = "auto";
  if (element.scrollHeight > 0) {
    const cs = getComputedStyle(element);
    const borderY =
      (parseFloat(cs.borderTopWidth) || 0) +
      (parseFloat(cs.borderBottomWidth) || 0);
    element.style.height = `${Math.ceil(element.scrollHeight + borderY)}px`;
  } else {
    element.style.height = "";
  }
  if (scroller && scroller.scrollTop !== savedScrollTop) {
    scroller.scrollTop = savedScrollTop;
  }
}

/** 标题和描述都随内容增高。标题只允许视觉折行，值始终为一行。 */
export function TaskTextArea({
  value,
  onValueChange,
  singleLine = false,
  onKeyDown,
  className,
  ...props
}: Omit<ComponentPropsWithoutRef<"textarea">, "value" | "onChange" | "rows"> & {
  value: string;
  onValueChange: (value: string) => void;
  singleLine?: boolean;
}) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = fieldRef.current;
    if (!element || supportsFieldSizingContent()) return;
    syncTextareaHeight(element);
  }, [value]);
  useEffect(() => {
    const element = fieldRef.current;
    if (
      !element ||
      supportsFieldSizingContent() ||
      typeof ResizeObserver === "undefined"
    )
      return;
    let lastWidth = element.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      if (width === lastWidth) return;
      lastWidth = width;
      syncTextareaHeight(element);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <textarea
      {...props}
      ref={fieldRef}
      rows={1}
      value={value}
      onChange={(event) => {
        const text = event.currentTarget.value;
        onValueChange(singleLine ? text.replace(/[\r\n]+/g, " ") : text);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (singleLine) {
          // 标题是一个逻辑行。接管无修饰键的 End，避免浏览器把外层正文滚到底部。
          if (
            event.key === "End" &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            event.preventDefault();
            const field = event.currentTarget;
            field.setSelectionRange(field.value.length, field.value.length);
            return;
          }
          if (event.key === "Enter") event.preventDefault();
        }
        onKeyDown?.(event);
      }}
      className={cn(
        "block w-full min-w-0 resize-none overflow-hidden field-sizing-content bg-transparent outline-none placeholder:text-fg-subtle focus-visible:shadow-none",
        className,
      )}
    />
  );
}
