import { createClient } from "@liveblocks/client";
import { getYjsProviderForRoom } from "@liveblocks/yjs";
import type { PeerSelection } from "./notebook";

const api = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/api`;
export type NotebookPresence = {
  clientId: string;
  x: number | null;
  y: number | null;
  pageId: string | null;
  selection: PeerSelection | null;
};
type UserMeta = { id: string; info: { name: string; color: string } };
type NotebookEvent = { type: "metadata" | "removed" };

export function createNotebookConnection(id: string, clientId: string) {
  // Separate clients prevent cached room grants leaking across notebook/auth
  // lifecycles. The private key is never sent to the browser.
  const client = createClient<UserMeta>({
    throttle: 16,
    lostConnectionTimeout: 5000,
    preventUnsavedChanges: true,
    authEndpoint: async () => {
      const response = await fetch(`${api}/notebooks/${encodeURIComponent(id)}/collaboration/auth`, {
        method: "POST", credentials: "include",
      });
      const body = await response.json();
      if ([401, 403, 404].includes(response.status)) {
        return { error: "forbidden" as const, reason: body.error || "Notebook access was removed." };
      }
      if (!response.ok) throw new Error(body.error || "Unable to connect to live collaboration.");
      return body as { token: string };
    },
  });
  const namespace = import.meta.env.PROD ? "production" : "development";
  const { room, leave } = client.enterRoom<NotebookPresence, never, NotebookEvent>(`comata:${namespace}:${id}`, {
    autoConnect: false,
    initialPresence: { clientId, x: null, y: null, pageId: null, selection: null },
  });
  const provider = getYjsProviderForRoom(room, { offlineSupport_experimental: true });
  return { room, provider, doc: provider.getYDoc(), leave };
}
