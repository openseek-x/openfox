import type { RunArtifact } from "@openfox/api";
import { useT } from "@openfox/i18n";

import { useApi } from "../../context";
import { formatBytes } from "../steps/cards";
import { useRunArtifacts } from "../steps/queries";
import { useArtifactOpener } from "./context";
import { CompactThumbnailFileCard } from "./FilePreviewCard";
import { artifactExpired, artifactPreviewKind } from "./model";

// 对话区 Run 产物带缩略图预览卡片：点击后在右侧侧边栏直接打开。

export function ArtifactButtons({
  artifacts,
  onOpen,
  orgId,
}: {
  artifacts: readonly RunArtifact[];
  onOpen: (id: string) => void;
  orgId?: string;
}) {
  const t = useT();
  const api = useApi();
  if (artifacts.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={t("artifacts.buttonsLabel")}
      className="flex flex-wrap gap-2"
    >
      {artifacts.map((artifact) => {
        const expired = artifactExpired(artifact);
        const imageSrc =
          !expired && orgId && artifactPreviewKind(artifact) === "image"
            ? api.runs.artifactUrl(orgId, artifact.run_id, artifact.id)
            : null;
        return (
          <CompactThumbnailFileCard
            key={artifact.id}
            name={artifact.name}
            subtitle={
              expired
                ? t("artifacts.preview.expired")
                : formatBytes(artifact.size_bytes)
            }
            ariaLabel={t("artifacts.button", { name: artifact.name })}
            imageSrc={imageSrc}
            expired={expired}
            onOpen={() => onOpen(artifact.id)}
          />
        );
      })}
    </div>
  );
}

/** 某次 Run 的产物卡片（回复里使用）；没有产物面板（无提供者）或没有产物时不显示。 */
export function RunArtifactButtons({
  orgId,
  runId,
}: {
  orgId: string;
  runId: string;
}) {
  const open = useArtifactOpener();
  const artifacts = useRunArtifacts(orgId, runId, Boolean(open));
  if (!open || !artifacts.data?.length) return null;
  return (
    <ArtifactButtons orgId={orgId} artifacts={artifacts.data} onOpen={open} />
  );
}
