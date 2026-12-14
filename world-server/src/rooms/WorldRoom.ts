import { Room, type Client } from "colyseus";
import { WorldPlayer, WorldState } from "../schema/WorldState.js";

type AuthResult = { name: string };
type MoveMessage = { x?: unknown; z?: unknown; yaw?: unknown };
type ChatMessage = { text?: unknown };

const MAX_COORDINATE = 38;
const MOVE_INTERVAL_MS = 40;
const CHAT_MAX_LENGTH = 120;
const CHAT_INTERVAL_MS = 900;

function clampNumber(value: unknown, min: number, max: number): number | null {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.min(max, Math.max(min, number));
}

function cleanName(value: unknown): string {
  const name = String(value || "KURO USER").replace(/[<>\u0000-\u001f]/g, "").trim();
  return (name || "KURO USER").slice(0, 18);
}

export class WorldRoom extends Room<{ state: WorldState }> {
  maxClients = 100;
  state = new WorldState();
  private lastMoveAt = new Map<string, number>();
  private lastChatAt = new Map<string, number>();

  async onAuth(_client: Client, options: { accessToken?: string }): Promise<AuthResult> {
    const token = String(options?.accessToken || "");
    const supabaseUrl = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;
    if (!token || !supabaseUrl || !anonKey) {
      throw new Error("KURO SNS authentication is not configured.");
    }

    const response = await fetch(new URL("/auth/v1/user", supabaseUrl), {
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) throw new Error("KURO SNS login is invalid or expired.");
    const user = await response.json() as { id?: string; user_metadata?: Record<string, unknown> };
    if (!user.id) throw new Error("KURO SNS user could not be verified.");

    let profileName = "";
    try {
      const profileUrl = new URL("/rest/v1/profiles", supabaseUrl);
      profileUrl.searchParams.set("id", "eq." + user.id);
      profileUrl.searchParams.set("select", "display_name,username");
      const profileResponse = await fetch(profileUrl, {
        headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
      });
      if (profileResponse.ok) {
        const rows = await profileResponse.json() as Array<{ display_name?: string; username?: string }>;
        profileName = String(rows[0]?.display_name || rows[0]?.username || "");
      }
    } catch (_) {}

    const metadataName = String(user.user_metadata?.display_name || user.user_metadata?.name || "");
    return { name: cleanName(profileName || metadataName || "KURO USER") };
  }

  onCreate() {
    this.onMessage("move", (client, message: MoveMessage) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;

      const now = Date.now();
      const previous = this.lastMoveAt.get(client.sessionId) || 0;
      if (now - previous < MOVE_INTERVAL_MS) return;
      this.lastMoveAt.set(client.sessionId, now);

      const x = clampNumber(message?.x, -MAX_COORDINATE, MAX_COORDINATE);
      const z = clampNumber(message?.z, -MAX_COORDINATE, MAX_COORDINATE);
      const yaw = clampNumber(message?.yaw, -Math.PI * 4, Math.PI * 4);
      if (x === null || z === null || yaw === null) return;

      player.x = x;
      player.z = z;
      player.yaw = yaw;
    });

    this.onMessage("chat", (client, message: ChatMessage) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const text = String(message?.text || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, CHAT_MAX_LENGTH);
      if (!text) return;
      const now = Date.now();
      const previous = this.lastChatAt.get(client.sessionId) || 0;
      if (now - previous < CHAT_INTERVAL_MS) return;
      this.lastChatAt.set(client.sessionId, now);
      this.broadcast("chat", {
        senderId: client.sessionId,
        name: player.name,
        text,
        sentAt: Date.now(),
      });
    });
  }

  onJoin(client: Client, _options: { name?: string }, auth: AuthResult) {
    const player = new WorldPlayer();
    player.name = auth.name;
    player.x = 0;
    player.z = 8;
    player.yaw = 0;
    this.state.players.set(client.sessionId, player);
    this.broadcast("system", { type: "join", name: player.name });
  }

  onLeave(client: Client) {
    const player = this.state.players.get(client.sessionId);
    if (player) this.broadcast("system", { type: "leave", name: player.name });
    this.state.players.delete(client.sessionId);
    this.lastMoveAt.delete(client.sessionId);
    this.lastChatAt.delete(client.sessionId);
  }
}
