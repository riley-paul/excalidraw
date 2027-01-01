import type { ApolloClient } from "@apollo/client";
import { GetDrawingDocument } from "../gql.gen";
import { restore } from "@excalidraw/excalidraw";
import type { RestoredDataState } from "@excalidraw/excalidraw/data/restore";

type LoadDrawingArgs = {
  drawingId: string;
  client: ApolloClient;
};

export default async function loadDrawing({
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
