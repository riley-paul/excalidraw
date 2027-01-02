import type { ApolloClient } from "@apollo/client";
import { exportToBlob, serializeAsJSON } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { GetDrawingDocument, GetMeDocument } from "../gql.gen";
import { actions } from "astro:actions";

async function dataURLToBlob(dataURL: string): Promise<Blob> {
  const res = await fetch(dataURL);
  return res.blob();
}

type SaveDrawingArgs = {
  api: ExcalidrawImperativeAPI;
  drawingId: string;
  client: ApolloClient;
};

export default async function saveDrawing({
  api,
  drawingId,
  client,
}: SaveDrawingArgs) {
  const { data: { drawing } = {} } = await client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
  });

  if (!drawing) throw new Error("Drawing not found");
  const uploadedFilesIds = new Set(drawing.uploadedAssets.map(({ id }) => id));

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

  const fileUploads: Promise<void>[] = Array.from(activeFileIds).map(
    (fileId) => {
      const file = files[fileId];

      if (!file || uploadedFilesIds.has(fileId)) return Promise.resolve();

      return (async () => {
        const blob = await dataURLToBlob(file.dataURL);
        const formData = new FormData();
        formData.append("drawingId", drawingId);
        formData.append("fileId", fileId);
        formData.append("file", blob, fileId);

        await actions.uploadDrawingAsset.orThrow(formData);
      })();
    },
  );

  await Promise.all(fileUploads);

  const formData = new FormData();
  formData.set("drawingId", drawingId);
  formData.set("content", content);
  formData.set("thumbnail", thumbnail);

  await actions.uploadDrawing.orThrow(formData);

  client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
    fetchPolicy: "network-only",
  });
  client.refetchQueries({ include: [GetMeDocument] });
}
