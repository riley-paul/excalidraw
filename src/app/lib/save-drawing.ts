import type { ApolloCache } from "@apollo/client";
import { exportToBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import type { DrawingFragment } from "../gql.gen";
import { actions } from "astro:actions";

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

  const contentJson = serializeAsJSON(elements, appState, files, "local");
  const content = new File([contentJson], `${drawingId}.json`, {
    type: "application/json",
  });

  const thumbnailBlob: Blob = await exportToBlob({ elements, appState, files });
  const thumbnail = new File([thumbnailBlob], `${drawingId}.png`, {
    type: "image/png",
  });

  const uploadUrls = await actions.requestDrawingUpload.orThrow({
    drawingId,
    fileSize: content.size,
  });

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
    },
  });
}
