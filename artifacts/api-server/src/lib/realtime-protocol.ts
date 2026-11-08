import { randomUUID } from "node:crypto";
export const instanceId = randomUUID();
export type NotebookNotice =
  | { id: string; event: "presence"; userId: string; clientId: string }
  | { id: string; event: "update"; seq: number; origin: string; clientId: string }
  | { id: string; event: "metadata" | "removed"; origin: string };
export function noticeForUpdate(id: string, seq: number, clientId: string): NotebookNotice {
  return { id, event: "update", seq, clientId, origin: instanceId };
}
export function noticeForMetadata(
  id: string,
  event: "metadata" | "removed" = "metadata",
): Extract<NotebookNotice, { event: "metadata" | "removed" }> {
  return { id, event, origin: instanceId };
}
export function isLocalNotice(notice: NotebookNotice): boolean {
  return "origin" in notice && notice.origin === instanceId;
}
