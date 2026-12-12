import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Session, SessionMeta } from "../shared/types";

function sessionsDir(): string {
  const dir = path.join(app.getPath("userData"), "sessions");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function sessionFile(id: string): string {
  return path.join(sessionsDir(), `${id}.json`);
}

export function deriveTitle(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 57)}…` : line || "Новый чат";
}

export function listSessions(): SessionMeta[] {
  const dir = sessionsDir();
  const metas: SessionMeta[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as Session;
      metas.push({
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        folderId: s.folderId,
      });
    } catch {
      // Skip unreadable session files.
    }
  }
  return metas.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function createSession(): Session {
  const now = Date.now();
  const session: Session = {
    id: randomUUID(),
    title: "Новый чат",
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
  saveSession(session);
  return session;
}

export function loadSession(id: string): Session | null {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(id), "utf8")) as Session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session): void {
  session.updatedAt = Date.now();
  fs.writeFileSync(sessionFile(session.id), JSON.stringify(session, null, 2), "utf8");
}

export function deleteSession(id: string): void {
  try {
    fs.unlinkSync(sessionFile(id));
  } catch {
    // Already gone.
  }
}
