import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/database.ts';
import type { UserProfile, UserRole } from '../../src/shared/types.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSessionSecret(): string {
  return process.env.PPI_SESSION_SECRET?.trim() || EPHEMERAL_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

interface TokenPayload {
  uid: number;
  email: string;
  role: UserRole;
  exp: number;
}

export function signSessionToken(user: Pick<UserProfile, 'id' | 'email' | 'role'>): string {
  const payload: TokenPayload = {
    uid: user.id,
    email: user.email,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 12, // 12h
  };
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  return `${data}.${sig}`;
}

export function verifySessionToken(token: string): TokenPayload | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto
    .createHmac('sha256', getSessionSecret())
    .update(data)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as TokenPayload;
    if (!parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function hasAnyAdmin(): boolean {
  const db = getDb();
  const row = db
    .prepare(`SELECT COUNT(*) as total FROM users WHERE role = 'administrador' AND ativo = 1`)
    .get() as { total: number };
  return row.total > 0;
}

export function mapUserRow(row: Record<string, unknown>): UserProfile {
  return {
    id: Number(row.id),
    email: String(row.email),
    nome: String(row.nome),
    cargo: String(row.cargo ?? ''),
    role: row.role as UserRole,
    ativo: Boolean(row.ativo),
    criadoEm: String(row.criado_em),
  };
}

export interface AuthenticatedRequest extends Request {
  authUser?: UserProfile;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sessão não autenticada. Faça login para continuar.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Token de sessão inválido ou expirado.' });
    return;
  }

  const db = getDb();
  const row = db
    .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users WHERE id = ?`)
    .get(payload.uid) as Record<string, unknown> | undefined;

  if (!row || !row.ativo) {
    res.status(401).json({ error: 'Usuário inativo ou não encontrado.' });
    return;
  }

  req.authUser = mapUserRow(row);
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Sessão não autenticada.' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      res.status(403).json({
        error: `Acesso negado. Esta operação exige perfil: ${allowedRoles.join(' ou ')}.`,
      });
      return;
    }
    next();
  };
}
