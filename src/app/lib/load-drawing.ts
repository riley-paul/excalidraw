import type { ApolloClient } from "@apollo/client";
import { GetDrawingDocument } from "../gql.gen";
import { restore } from "@excalidraw/excalidraw";
import type { RestoredDataState } from "@excalidraw/excalidraw/data/restore";
import type { FileId } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, DataURL } from "@excalidraw/excalidraw/types";

type LoadDrawingArgs = {
  drawingId: string;
  client: ApolloClient;
};

export async function loadDrawing({
  drawingId,
  client,
}: LoadDrawingArgs): Promise<RestoredDataState> {
  const { data: { drawing } = {} } = await client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
  });

  if (!drawing) throw new Error("Drawing not found");
  return restore(JSON.parse(drawing.content ?? "{}"), null, null);
}

const blobToDataURL = (blob: Blob) =>
  new Promise<DataURL>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as DataURL);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

type LoadDrawingFilesArgs = {
  drawingId: string;
  client: ApolloClient;
  onFile: (file: BinaryFileData) => void;
};

export async function loadDrawingFiles({
  drawingId,
  client,
  onFile,
}: LoadDrawingFilesArgs) {
  const { data: { drawing } = {} } = await client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
  });

  if (!drawing) throw new Error("Drawing not found");
  if (drawing.uploadedAssets.length === 0) return;

  const results = await Promise.allSettled(
    drawing.uploadedAssets.map(async ({ id, url }) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch file ${id}: ${res.status}`);

      const blob = await res.blob();
      onFile({
        id: id as FileId,
        mimeType: blob.type as BinaryFileData["mimeType"],
        dataURL: await blobToDataURL(blob),
        created: Date.now(),
      });
    }),
  );

  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((f) => f.reason),
      `Failed to load ${failures.length} of ${drawing.uploadedAssets.length} images`,
    );
  }
}
