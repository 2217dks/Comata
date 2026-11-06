import { clerkClient, getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";

export interface MemberIdentity { id: string; email: string; name: string; isAdmin: boolean }
const identityCache = new Map<string, { expires: number; value: MemberIdentity }>();
export function userId(req: Request): string {
  const id = getAuth(req).userId;
  if (!id) throw Object.assign(new Error("Sign in to use this feature."), { status: 401 });
  return id;
}
export const requireMember: RequestHandler = (req, res, next) => {
  if (!getAuth(req).userId) { res.status(401).json({ error: "Sign in to access your notebooks." }); return; }
  next();
};
export async function identity(req: Request): Promise<MemberIdentity> {
  const id = userId(req);
  const existing = identityCache.get(id);
  if (existing && existing.expires > Date.now()) return existing.value;
  const user = await clerkClient.users.getUser(id);
  const email = (user.emailAddresses.find(e => e.id === user.primaryEmailAddressId)?.emailAddress || "").toLowerCase();
  const admins = (process.env.ADMIN_EMAILS || "").split(",").map(e => e.trim().toLowerCase()).filter(Boolean);
  const value = {
    id, email, name: [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username || email.split("@")[0] || "Member",
    isAdmin: user.publicMetadata.role === "admin" || admins.includes(email),
  };
  identityCache.set(id, { expires: Date.now() + 60_000, value });
  if (identityCache.size > 1000) {
    for (const [key, record] of identityCache) if (record.expires < Date.now()) identityCache.delete(key);
  }
  return value;
}
