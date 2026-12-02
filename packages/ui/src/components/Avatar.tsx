import type { ReactNode } from "react";

import { cn } from "../cn";

export type AvatarSize = 16 | 20 | 24 | 28 | 32 | 40 | 64;

export interface AvatarProps {
  /** 显示名，用于首字母和无障碍名称 */
  name: string;
  /** 头像图片地址；加载失败或缺省时显示首字母 */
  src?: string | null;
  /** user：圆形；agent：圆角方形（Figma Avatar 的 Kind） */
  kind?: "user" | "agent";
  size?: AvatarSize;
  /** 首字母背景色，未提供时按名字生成稳定颜色 */
  color?: string;
  /** Agent 头像里的图形（图标或表情），优先于首字母 */
  glyph?: ReactNode;
  /** 离线时降低透明度（成员页离线 Agent） */
  offline?: boolean;
  /** 密集动态流用的低饱和中性头像样式，避免连续系统日志产生彩点噪音 */
  subtle?: boolean;
  className?: string;
}

const palette = [
  "#d98a2b",
  "#4b7ec9",
  "#2f9e62",
  "#7c6cc4",
  "#c95472",
  "#2a8f9e",
  "#d46a3b",
  "#5b6bc0",
];

/** 按名字取稳定颜色，同一个人每次显示同一种颜色。 */
export function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return palette[Math.abs(hash) % palette.length]!;
}

/** 取首字母：中文取第一个字，英文取首字母大写。 */
export function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "?";
  return Array.from(trimmed)[0]!.toUpperCase();
}

const agentRadius: Partial<Record<AvatarSize, string>> = {
  16: "rounded-[4px]",
  20: "rounded-[5px]",
  24: "rounded-sm",
  28: "rounded-[7px]",
  32: "rounded-md",
  40: "rounded-lg",
  64: "rounded-xl",
};

/** 头像，对应 Figma Avatar / Avatar/Member。 */
export function Avatar({
  name,
  src,
  kind = "user",
  size = 32,
  color,
  glyph,
  offline = false,
  subtle = false,
  className,
}: AvatarProps) {
  const fontSize = size <= 20 ? 10 : size <= 24 ? 12 : size >= 64 ? 24 : 14;
  return (
    <span
      role="img"
      aria-label={name}
      style={{
        width: size,
        height: size,
        fontSize,
        background:
          src || subtle
            ? undefined
            : kind === "agent" && glyph
              ? undefined
              : (color ?? avatarColor(name)),
      }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden font-medium select-none",
        subtle
          ? "bg-surface-muted text-fg-secondary ring-1 ring-inset ring-line-subtle"
          : "text-fg-inverse",
        kind === "user" ? "rounded-full" : agentRadius[size],
        kind === "agent" &&
          Boolean(glyph) &&
          !src &&
          !subtle &&
          "bg-accent-soft text-accent",
        offline && "opacity-50 grayscale",
        className,
      )}
    >
      {src ? (
        <img
          src={src}
          alt=""
          className="size-full object-cover"
          draggable={false}
        />
      ) : (
        (glyph ?? initialOf(name))
      )}
    </span>
  );
}
