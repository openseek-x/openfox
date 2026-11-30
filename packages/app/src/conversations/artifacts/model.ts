import type { RunArtifact } from "@openfox/api";

import { IMAGE_MAX_BYTES, LARGE_TEXT_BYTES } from "../../market/model";
import { artifactAvailable } from "../steps/cards";

// 会话产物与对话附件的统一预览规则。
// 仅对允许的只读类型进行本地解析渲染；HTML/SVG 不执行脚本。

export type ArtifactPreviewKind =
  | "office"
  | "xls"
  | "doc"
  | "html"
  | "markdown"
  | "table"
  | "code"
  | "image"
  | "pdf"
  | "binary";

/** 文本类产物（Markdown / CSV / TSV / 文本代码）预览时取回的字节上限；超过只能下载。 */
export const ARTIFACT_TEXT_MAX_BYTES = 5 * 1024 * 1024;
/** 图片 / PDF / Office 预览上限（10 MB），超过只能下载。 */
export const ARTIFACT_IMAGE_MAX_BYTES = IMAGE_MAX_BYTES;
/** 文本超过它时按大文件模式只显示前 500 行（与市场一致）。 */
export const ARTIFACT_LARGE_TEXT_BYTES = LARGE_TEXT_BYTES;

const OFFICE_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

export function artifactPreviewKind(
  artifact: Pick<RunArtifact, "mime_type" | "name">,
): ArtifactPreviewKind {
  const mime = artifact.mime_type.split(";")[0]!.trim().toLowerCase();
  const lowerName = artifact.name.toLowerCase();
  if (mime === "text/markdown") return "markdown";
  if (mime === "text/csv" || mime === "text/tab-separated-values")
    return "table";
  if (mime === "application/vnd.ms-excel") return "xls";
  if (mime === "application/msword") return "doc";
  if (mime === "text/plain") {
    if (/\.html?$/i.test(lowerName)) return "html";
    if (lowerName.endsWith(".tsv")) return "table";
    return "code";
  }
  if (OFFICE_TYPES.has(mime)) return "office";
  if (mime === "application/pdf") return "pdf";
  if (IMAGE_TYPES.has(mime)) return "image";
  if (mime === "application/octet-stream") {
    if (lowerName.endsWith(".xls")) return "xls";
    if (lowerName.endsWith(".doc")) return "doc";
  }
  return "binary";
}

/** 根据文件名与可选 MIME 推断对话附件或本地草稿文件的预览类型。 */
export function localFilePreviewKind(
  name: string,
  contentType = "",
): ArtifactPreviewKind | "docx" | "xlsx" | "pptx" {
  const lower = name.toLowerCase();
  const mime = contentType.split(";")[0]!.trim().toLowerCase();
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".xls") || mime === "application/vnd.ms-excel")
    return "xls";
  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) return "table";
  if (lower.endsWith(".docx")) return "docx";
  if (lower.endsWith(".doc") || mime === "application/msword") return "doc";
  if (lower.endsWith(".pptx")) return "pptx";
  if (lower.endsWith(".pdf") || mime === "application/pdf") return "pdf";
  if (IMAGE_TYPES.has(mime) || /\.(png|jpe?g|gif|webp)$/i.test(lower))
    return "image";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (/\.html?$/i.test(lower)) return "html";
  if (
    mime.startsWith("text/") ||
    /\.(txt|json|log|ya?ml|toml|ini|xml|svg|ts|tsx|js|jsx|go|py|rs|java|css|sh|sql)$/i.test(
      lower,
    )
  )
    return "code";
  return "binary";
}

/** 是否在面板里预览（类型可预览且不超过对应上限）。 */
export function artifactPreviewable(artifact: RunArtifact): boolean {
  const kind = artifactPreviewKind(artifact);
  if (kind === "binary") return false;
  const limit =
    kind === "image" ||
    kind === "pdf" ||
    kind === "office" ||
    kind === "xls" ||
    kind === "doc"
      ? ARTIFACT_IMAGE_MAX_BYTES
      : ARTIFACT_TEXT_MAX_BYTES;
  return artifact.size_bytes <= limit;
}

/** 已失效（过保留期、已删除或不可用）。 */
export function artifactExpired(artifact: RunArtifact, now = Date.now()) {
  return !artifactAvailable(artifact, now);
}
