import { getDb } from '../db/database.ts';
import type { AuditLog } from '../../src/shared/types.ts';

export interface AuditEntryInput {
  userId?: number | null;
  userEmail: string;
  acao: string;
  entidade: string;
  entidadeId: string | number;
  antes?: unknown;
  depois?: unknown;
  justificativa?: string | null;
}

export function recordAudit(entry: AuditEntryInput): void {
  try {
    const db = getDb();
    db.prepare(`
      INSERT INTO audit_logs (
        user_id, user_email, acao, entidade, entidade_id, antes_json, depois_json, justificativa
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.userId ?? null,
      entry.userEmail,
      entry.acao,
      entry.entidade,
      String(entry.entidadeId),
      entry.antes !== undefined ? JSON.stringify(entry.antes) : null,
      entry.depois !== undefined ? JSON.stringify(entry.depois) : null,
      entry.justificativa ?? null
    );
  } catch (err) {
    console.error('Falha ao registrar trilha de auditoria:', err);
  }
}

export function listAuditLogs(limit = 150, entidade?: string): AuditLog[] {
  const db = getDb();
  const rows = entidade
    ? (db
        .prepare(`SELECT * FROM audit_logs WHERE entidade = ? ORDER BY id DESC LIMIT ?`)
        .all(entidade, limit) as Record<string, unknown>[])
    : (db
        .prepare(`SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?`)
        .all(limit) as Record<string, unknown>[]);

  return rows.map((r) => ({
    id: Number(r.id),
    userId: r.user_id !== null ? Number(r.user_id) : null,
    userEmail: String(r.user_email),
    acao: String(r.acao),
    entidade: String(r.entidade),
    entidadeId: String(r.entidade_id),
    antesJson: r.antes_json ? String(r.antes_json) : null,
    depoisJson: r.depois_json ? String(r.depois_json) : null,
    justificativa: r.justificativa ? String(r.justificativa) : null,
    criadoEm: String(r.criado_em),
  }));
}
