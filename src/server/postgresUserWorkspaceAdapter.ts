import type pg from 'pg';
import type {
  AiConversation,
  AiMessage,
  UserWorkspacePreferences,
} from '../types/enterprise.ts';
import { withTransaction } from './db/postgresPool.ts';

function toIso(v: Date | string | null | undefined): string {
  if (!v) return new Date().toISOString();
  return v instanceof Date ? v.toISOString() : String(v);
}

/**
 * PostgreSQL persistence adapter for per-user AI conversation history and
 * workspace preferences. Strictly owner-scoped (`WHERE owner_uid = $uid`).
 */
export class PostgresUserWorkspaceStore {
  private readonly pool: pg.Pool;

  constructor(pool: pg.Pool) {
    this.pool = pool;
  }

  async listConversations(ownerUid: string, limit = 25): Promise<AiConversation[]> {
    const res = await this.pool.query(
      `SELECT id, owner_uid, title, module_context, created_at, updated_at
       FROM amu_ai_conversations
       WHERE owner_uid = $1
       ORDER BY updated_at DESC
       LIMIT $2`,
      [ownerUid, Math.max(1, Math.min(100, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      ownerUid: String(r.owner_uid),
      title: String(r.title),
      moduleContext: String(r.module_context),
      createdAt: toIso(r.created_at as Date),
      updatedAt: toIso(r.updated_at as Date),
    }));
  }

  async listConversationMessages(
    ownerUid: string,
    conversationId: string,
    limit = 60,
  ): Promise<AiMessage[]> {
    const res = await this.pool.query(
      `SELECT id, owner_uid, role, content, tool_calls, citations, token_estimate, created_at
       FROM amu_ai_messages
       WHERE conversation_id = $1 AND owner_uid = $2
       ORDER BY created_at ASC
       LIMIT $3`,
      [conversationId, ownerUid, Math.max(1, Math.min(200, limit))],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      ownerUid: String(r.owner_uid),
      role: r.role as AiMessage['role'],
      content: String(r.content),
      toolCalls: Array.isArray(r.tool_calls) ? (r.tool_calls as string[]) : [],
      citations: Array.isArray(r.citations) ? (r.citations as string[]) : [],
      ...(r.token_estimate !== null && r.token_estimate !== undefined
        ? { tokenEstimate: Number(r.token_estimate) }
        : {}),
      createdAt: toIso(r.created_at as Date),
    }));
  }

  async appendMessage(params: {
    ownerUid: string;
    convId: string;
    title: string;
    moduleContext: string;
    messageId: string;
    message: Omit<AiMessage, 'id' | 'ownerUid'>;
  }): Promise<AiMessage> {
    return withTransaction(this.pool, async (client) => {
      const existing = await client.query<{ owner_uid: string }>(
        'SELECT owner_uid FROM amu_ai_conversations WHERE id = $1',
        [params.convId],
      );
      if (existing.rows[0] && existing.rows[0].owner_uid !== params.ownerUid) {
        throw new Error('Forbidden: Conversation belongs to a different user.');
      }

      const now = new Date().toISOString();
      await client.query(
        `INSERT INTO amu_ai_conversations (id, owner_uid, title, module_context, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $5)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           module_context = EXCLUDED.module_context,
           updated_at = EXCLUDED.updated_at`,
        [
          params.convId,
          params.ownerUid,
          params.title.slice(0, 150),
          params.moduleContext.slice(0, 120),
          now,
        ],
      );

      const content = params.message.content.slice(0, 11500);
      const toolCalls = (params.message.toolCalls ?? []).slice(0, 15);
      const citations = (params.message.citations ?? []).slice(0, 15);
      const tokenEstimate = params.message.tokenEstimate ?? Math.ceil(content.length / 4);

      await client.query(
        `INSERT INTO amu_ai_messages (
           id, conversation_id, owner_uid, role, content, tool_calls, citations, token_estimate, created_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          params.messageId,
          params.convId,
          params.ownerUid,
          params.message.role,
          content,
          toolCalls,
          citations,
          tokenEstimate,
          now,
        ],
      );

      return {
        id: params.messageId,
        ownerUid: params.ownerUid,
        role: params.message.role,
        content,
        toolCalls,
        citations,
        tokenEstimate,
        createdAt: now,
      };
    });
  }

  async getPreferences(ownerUid: string): Promise<UserWorkspacePreferences | null> {
    const res = await this.pool.query(
      'SELECT owner_uid, preferred_branch_id, theme, default_horizon_days, updated_at FROM amu_user_preferences WHERE owner_uid = $1',
      [ownerUid],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      ownerUid: String(r.owner_uid),
      ...(r.preferred_branch_id ? { preferredBranchId: String(r.preferred_branch_id) } : {}),
      ...(r.theme ? { theme: r.theme as UserWorkspacePreferences['theme'] } : {}),
      ...(r.default_horizon_days !== null && r.default_horizon_days !== undefined
        ? { defaultHorizonDays: Number(r.default_horizon_days) as UserWorkspacePreferences['defaultHorizonDays'] }
        : {}),
      updatedAt: toIso(r.updated_at as Date),
    };
  }

  async savePreferences(
    ownerUid: string,
    prefs: Omit<UserWorkspacePreferences, 'ownerUid' | 'updatedAt'>,
  ): Promise<UserWorkspacePreferences> {
    const branchId = prefs.preferredBranchId?.trim().slice(0, 64) || null;
    const theme = prefs.theme === 'light' || prefs.theme === 'dark' || prefs.theme === 'system' ? prefs.theme : null;
    const horizon =
      prefs.defaultHorizonDays !== undefined &&
      [7, 30, 60, 90, 180].includes(prefs.defaultHorizonDays)
        ? prefs.defaultHorizonDays
        : null;
    const now = new Date().toISOString();

    await this.pool.query(
      `INSERT INTO amu_user_preferences (owner_uid, preferred_branch_id, theme, default_horizon_days, updated_at)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (owner_uid) DO UPDATE SET
         preferred_branch_id = EXCLUDED.preferred_branch_id,
         theme = EXCLUDED.theme,
         default_horizon_days = EXCLUDED.default_horizon_days,
         updated_at = EXCLUDED.updated_at`,
      [ownerUid, branchId, theme, horizon, now],
    );

    return {
      ownerUid,
      ...(branchId ? { preferredBranchId: branchId } : {}),
      ...(theme ? { theme } : {}),
      ...(horizon !== null ? { defaultHorizonDays: horizon as UserWorkspacePreferences['defaultHorizonDays'] } : {}),
      updatedAt: now,
    };
  }
}
