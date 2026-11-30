import { useSyncExternalStore } from "react";
import type { Attachment } from "@openfox/api";
import type { IconName } from "@openfox/ui";
import { attachmentKind, type AttachmentKind } from "../../attachments/model";

// 会话内对话附件元数据与输入框待发送本地文件的轻量内存注册表，供右侧侧边栏与卡片缩略图实时联动。

export interface DraftLocalFile {
  id: string;
  draftKey: string;
  file: File;
  displayPath: string;
}

const attachmentRegistry = new Map<string, Attachment>();
const draftFileRegistry = new Map<string, DraftLocalFile>();
const fileIdWeakMap = new WeakMap<File, string>();
const listeners = new Set<() => void>();
let snapshotVersion = 0;

function emit() {
  snapshotVersion += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 为同一个 File 对象分配稳定的预览 ID，便于侧边栏标签页与输入框卡片一一对应。 */
export function draftLocalFileId(file: File): string {
  const existing = fileIdWeakMap.get(file);
  if (existing) return existing;
  const id = `${file.name}:${file.size}:${file.lastModified}:${Math.random().toString(36).slice(2, 8)}`;
  fileIdWeakMap.set(file, id);
  return id;
}

export function registerConversationAttachments(
  items: readonly Attachment[],
): void {
  let changed = false;
  for (const item of items) {
    const prev = attachmentRegistry.get(item.id);
    if (
      !prev ||
      prev.name !== item.name ||
      prev.size_bytes !== item.size_bytes
    ) {
      attachmentRegistry.set(item.id, item);
      changed = true;
    }
  }
  if (changed) emit();
}

export function syncDraftLocalFiles(
  draftKey: string,
  files: readonly File[],
): void {
  const nextIds = new Set<string>();
  let changed = false;
  for (const file of files) {
    const id = draftLocalFileId(file);
    nextIds.add(id);
    if (!draftFileRegistry.has(id)) {
      const relative =
        "webkitRelativePath" in file &&
        typeof file.webkitRelativePath === "string" &&
        file.webkitRelativePath.trim()
          ? file.webkitRelativePath.trim()
          : "";
      draftFileRegistry.set(id, {
        id,
        draftKey,
        file,
        displayPath: relative || file.name,
      });
      changed = true;
    }
  }
  for (const [id, entry] of draftFileRegistry.entries()) {
    if (entry.draftKey === draftKey && !nextIds.has(id)) {
      draftFileRegistry.delete(id);
      changed = true;
    }
  }
  if (changed) emit();
}

export function getRegisteredAttachment(id: string): Attachment | undefined {
  return attachmentRegistry.get(id);
}

export function getDraftLocalFile(id: string): DraftLocalFile | undefined {
  return draftFileRegistry.get(id);
}

export function useRegisteredAttachment(
  id: string | null,
): Attachment | undefined {
  useSyncExternalStore(
    subscribe,
    () => snapshotVersion,
    () => 0,
  );
  return id ? attachmentRegistry.get(id) : undefined;
}

export function useDraftLocalFile(
  id: string | null,
): DraftLocalFile | undefined {
  useSyncExternalStore(
    subscribe,
    () => snapshotVersion,
    () => 0,
  );
  return id ? draftFileRegistry.get(id) : undefined;
}

export function resetLocalFileRegistry(): void {
  attachmentRegistry.clear();
  draftFileRegistry.clear();
  emit();
}

export interface FileTypeVisual {
  kind: AttachmentKind;
  icon: IconName;
  iconClassName: string;
  badgeText: string;
  badgeClassName: string;
}

/** 按文件扩展名返回统一的侧边栏标签/面包屑/卡片图标与品牌色。 */
export function fileTypeVisual(name: string): FileTypeVisual {
  const kind = attachmentKind(name);
  switch (kind) {
    case "excel":
      return {
        kind,
        icon: "file-spreadsheet",
        iconClassName: "text-[#1d6f42]",
        badgeText: "X",
        badgeClassName: "bg-[#217346] text-white",
      };
    case "word":
      return {
        kind,
        icon: "file-text",
        iconClassName: "text-[#2b579a]",
        badgeText: "W",
        badgeClassName: "bg-[#2b579a] text-white",
      };
    case "powerpoint":
      return {
        kind,
        icon: "file-text",
        iconClassName: "text-[#c43e1c]",
        badgeText: "P",
        badgeClassName: "bg-[#c43e1c] text-white",
      };
    case "pdf":
      return {
        kind,
        icon: "file-text",
        iconClassName: "text-[#d93025]",
        badgeText: "PDF",
        badgeClassName: "bg-[#d93025] text-white",
      };
    case "image":
      return {
        kind,
        icon: "image",
        iconClassName: "text-info",
        badgeText: "IMG",
        badgeClassName: "bg-info text-white",
      };
    default:
      return {
        kind,
        icon: "file-text",
        iconClassName: "text-fg-muted",
        badgeText: "",
        badgeClassName: "bg-surface-muted text-fg-muted",
      };
  }
}
