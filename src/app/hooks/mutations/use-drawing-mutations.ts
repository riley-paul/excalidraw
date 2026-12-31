import {
  CreateDrawingDocument,
  DeleteDrawingDocument,
  DuplicateDrawingDocument,
  GetDrawingsAndFoldersDocument,
  GetDrawingsDocument,
  GetMeDocument,
  UpdateDrawingDocument,
} from "@/app/gql.gen";
import { useMutation } from "@apollo/client/react";
import { useParams, useRouter } from "@tanstack/react-router";

export default function useDrawingMutations() {
  const router = useRouter();
  const currentDrawingId = useParams({
    strict: false,
    select: (s) => s.drawingId,
  });

  const createDrawingMutation = useMutation(CreateDrawingDocument, {
    refetchQueries: [
      GetDrawingsDocument,
      GetDrawingsAndFoldersDocument,
      GetMeDocument,
    ],
    onCompleted: (data) => {
      const newDrawingId = data.createDrawing?.id;
      if (!newDrawingId) return;
      router.invalidate();
      router.navigate({
        to: "/drawing/$drawingId",
        params: { drawingId: newDrawingId },
      });
    },
  });

  const updateDrawingMutation = useMutation(UpdateDrawingDocument, {
    refetchQueries: [GetDrawingsDocument, GetDrawingsAndFoldersDocument],
  });

  const deleteDrawingMutation = useMutation(DeleteDrawingDocument, {
    refetchQueries: [GetMeDocument],
    update: (cache, { data }) => {
      const deletedDrawing = data?.deleteDrawing;
      if (!deletedDrawing) return;

      cache.evict({ id: cache.identify(deletedDrawing) });
    },
    onCompleted: (data) => {
      const deletedDrawingId = data.deleteDrawing?.id;
      if (!deletedDrawingId) return;

      if (currentDrawingId === deletedDrawingId) {
        router.invalidate();
        router.navigate({ to: "/" });
      }
    },
  });

  const duplicateDrawingMutation = useMutation(DuplicateDrawingDocument, {
    refetchQueries: [
      GetDrawingsDocument,
      GetDrawingsAndFoldersDocument,
      GetMeDocument,
    ],
    onCompleted: (data) => {
      const newDrawingId = data.duplicateDrawing?.id;
      if (!newDrawingId) return;
      router.invalidate();
      router.navigate({
        to: "/drawing/$drawingId",
        params: { drawingId: newDrawingId },
      });
    },
  });

  return {
    createDrawingMutation,
    updateDrawingMutation,
    deleteDrawingMutation,
    duplicateDrawingMutation,
  };
}
