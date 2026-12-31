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

  const thumbnailBlobPromise = exportToBlob({
    elements,
    appState,
    files,
  }) as Promise<Blob>;
  const thumbnailBlob = await thumbnailBlobPromise;
  const thumbnail = new File([thumbnailBlob], `${drawingId}.png`, {
    type: "image/png",
  });

  const formData = new FormData();
  formData.append("drawingId", drawingId);
  formData.append("content", content);
  formData.append("thumbnail", thumbnail);

  const response = await actions.saveDrawing.orThrow(formData);

  cache.modify<DrawingFragment>({
    id: cache.identify({
      __typename: "DrawingObjectType",
      id: drawingId,
    }),
    fields: {
      savedAt: () => response.savedAt,
      updatedAt: () => response.updatedAt,
      fileSize: () => response.fileSize,
    },
  });
}
