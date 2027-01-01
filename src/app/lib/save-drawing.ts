import type { ApolloCache } from "@apollo/client";
import { exportToBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { DrawingFragment } from "../gql.gen";
import { actions } from "astro:actions";

async function dataURLToBlob(dataURL: string): Promise<Blob> {
  const res = await fetch(dataURL);
  return res.blob();
}

type SaveDrawingArgs = {
  api: ExcalidrawImperativeAPI;
  drawingId: string;
  cache: ApolloCache;
};

export default async function saveDrawing({
  api,
  drawingId,
  cache,
}: SaveDrawingArgs) {
  const elements = api.getSceneElements();
  const appState = api.getAppState();
  const files = api.getFiles();

  const contentJson = serializeAsJSON(elements, appState, files, "database");
  const content = new File([contentJson], `${drawingId}.json`, {
    type: "application/json",
  });

  const thumbnailBlob: Blob = await exportToBlob({ elements, appState, files });
  const thumbnail = new File([thumbnailBlob], `${drawingId}.png`, {
    type: "image/png",
  });

  const activeFileIds = elements.reduce((acc, el) => {
    if (!el.isDeleted && el.type === "image" && el.fileId) acc.add(el.fileId);
    return acc;
  }, new Set<string>());

  const uploadUrls = await actions.requestDrawingUpload.orThrow({
    drawingId,
    fileIds: Array.from(activeFileIds),
    fileSize: content.size,
  });

  const fileUploads: Promise<void>[] = Array.from(activeFileIds).map(
    (fileId) => {
      const file = files[fileId];
      const uploadUrl = uploadUrls.fileUrls[fileId];

      // TODO: Return list of already uploaded files from the server to avoid re-uploading them
      if (!file || !uploadUrl) return Promise.resolve();

      return (async () => {
        const blob = await dataURLToBlob(file.dataURL);
        await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Type": file.mimeType,
            "Cache-Control": "public, max-age=31536000, immutable",
          },
          body: blob,
        });
      })();
    },
  );

  await Promise.all([
    fetch(uploadUrls.jsonUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: content,
    }),
    fetch(uploadUrls.thumbnailUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
      body: thumbnail,
    }),
    ...fileUploads,
  ]);

  const response = await actions.registerDrawingUpload.orThrow({
    drawingId,
    fileSize: content.size,
  });

  cache.modify<DrawingFragment>({
    id: cache.identify({
      __typename: "DrawingObjectType",
      id: drawingId,
    }),
    fields: {
      savedAt: () => response.savedAt,
      updatedAt: () => response.updatedAt,
      fileSize: () => response.fileSize,
      thumbnailUrl: () => response.thumbnailUrl,
      content: () => contentJson,
    },
  });
}
