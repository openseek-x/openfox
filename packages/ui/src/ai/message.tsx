import type { ComponentProps } from "react";
import { cn } from "../cn";

export function Message({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      data-slot="message"
      className={cn("group/message flex min-w-0 flex-col gap-1.5", className)}
    />
  );
}

export function MessageContent({
  variant = "user",
  className,
  ...props
}: ComponentProps<"div"> & { variant?: "user" | "assistant" }) {
  return (
    <div
      {...props}
      data-slot="message-content"
      className={cn(
        "min-w-0 text-body leading-6 [overflow-wrap:anywhere]",
        variant === "user"
          ? "max-w-[85%] rounded-2xl rounded-br-md bg-surface-muted/85 px-3.5 py-2 whitespace-pre-wrap"
          : "w-full",
        className,
      )}
    />
  );
}

export function MessageActions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      {...props}
      data-slot="message-actions"
      className={cn(
        "flex min-h-6 flex-wrap items-center gap-1 text-caption text-fg-muted [&>span]:ml-1.5",
        className,
      )}
    />
  );
}
