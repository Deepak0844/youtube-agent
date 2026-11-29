import React from "react";
import { Composition } from "remotion";
import { theme } from "./theme";
import { Thumbnail, type ThumbnailProps } from "./Thumbnail";
import { THUMBNAIL_FRAMES, THUMBNAIL_SIZE } from "./thumbnailLayout";

export const KitRoot: React.FC = () => (
  <Composition id="thumbnail" component={Thumbnail} defaultProps={{ title: "Why the sea is salty", seed: "demo" } as ThumbnailProps} width={THUMBNAIL_SIZE.width} height={THUMBNAIL_SIZE.height} fps={theme.fps} durationInFrames={THUMBNAIL_FRAMES} />
);
