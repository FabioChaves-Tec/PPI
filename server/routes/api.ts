import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { getDb } from '../db/database.ts';
import {
  hasAnyAdmin,
  hashPassword,
  mapUserRow,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../services/authService.ts';
import { listAuditLogs, recordAudit } from '../services/auditService.ts';
import {
  extractItemsWithMapping,
  generateExcelExport,
  parseSpreadsheetPreview,
} from '../services/spreadsheetService.ts';
import { PNCPService } from '../services/pncpService.ts';
import { WebMarketService } from '../services/webMarketService.ts';
import { extractDeterministicAttributes } from '../services/comparisonEngine.ts';
import { generateTechnicalPdfReport } from '../services/reportService.ts';
import {
  mapQuoteRow,
  recalculateAndPersistItemStats,
  runResearchJobAsync,
} from '../services/researchRunner.ts';
import type {
  ColumnMapping,
  DashboardMetrics,
  OrgSettings,
  Research,
  ResearchItem,
  SearchParameters,
  StatisticalMethodology,
  UserRole,
} from '../../src/shared/types.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.xlsx' || ext === '.csv') {
      cb(null, true);
    } else {
      cb(new Error('Formato não suportado. Envie apenas arquivos .xlsx ou .csv.'));
    }
  },
});

function defaultSearchParameters(ufPadrao = 'RR'): SearchParameters {
  const today = new Date();
  const sixMonthsAgo = new Date(today.getTime() - 180 * 24 * 3600 * 1000);
  return {
    ufList: [ufPadrao || 'RR'],
    priorizarNorte: true,
    permitirNacional: true,
    municipio: '',
    orgaoCnpj: '',
    dataInicial: sixMonthsAgo.toISOString().slice(0, 10),
    dataFinal: today.toISOString().slice(0, 10),
    modalidades: [6, 8], // 6=Pregão Eletrônico, 8=Dispensa
    categoria: 'todos',
    incluirAtas: true,
    incluirContratos: false,
    catmatCatser: '',
    maxResultadosPorItem: 25,
  };
}

function getOrgSettings(): OrgSettings {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM org_settings WHERE id = 1`).get() as Record<string, unknown>;
  return {
    id: Number(row.id),
    nomeOrgao: String(row.nome_orgao),
    cnpjOrgao: String(row.cnpj_orgao ?? ''),
    ufPadrao: String(row.uf_padrao ?? 'RR'),
    municipioPadrao: String(row.municipio_padrao ?? 'Boa Vista'),
    logoBase64: row.logo_base64 ? String(row.logo_base64) : null,
    normativoPadrao: String(row.normativo_padrao ?? 'IN SEGES/ME nº 65/2021'),
    metodologiaPadrao: (row.metodologia_padrao as StatisticalMethodology) ?? 'mediana',
    atualizadoEm: String(row.atualizado_em),
  };
}

function mapResearchRow(row: Record<string, unknown>): Research {
  const db = getDb();
  const counts = db
    .prepare(
      `SELECT COUNT(ri.id) as total_itens,
              (SELECT COUNT(pq.id) FROM price_quotes pq
               INNER JOIN research_items ri2 ON pq.item_id = ri2.id
               WHERE ri2.research_id = ?) as total_cotacoes
       FROM research_items ri WHERE ri.research_id = ?`
    )
    .get(row.id as number, row.id as number) as { total_itens: number; total_cotacoes: number };

  return {
    id: Number(row.id),
    codigo: String(row.codigo),
    titulo: String(row.titulo),
    objeto: String(row.objeto),
    responsavelNome: String(row.responsavel_nome),
    responsavelEmail: String(row.responsavel_email),
    status: row.status as Research['status'],
    parametros: JSON.parse(String(row.parametros_json)),
    arquivoOriginalNome: row.arquivo_original_nome ? String(row.arquivo_original_nome) : null,
    mapeamentoColunas: row.mapeamento_colunas_json
      ? JSON.parse(String(row.mapeamento_colunas_json))
      : null,
    totalItens: Number(counts.total_itens ?? 0),
    totalCotacoes: Number(counts.total_cotacoes ?? 0),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em),
  };
}

function mapItemRow(row: Record<string, unknown>): ResearchItem {
  const db = getDb();
  const qCount = db
    .prepare(`SELECT COUNT(*) as total FROM price_quotes WHERE item_id = ?`)
    .get(row.id as number) as { total: number };

  return {
    id: Number(row.id),
    researchId: Number(row.research_id),
    abaOrigem: String(row.aba_origem ?? ''),
    numeroItem: String(row.numero_item),
    descricaoOriginal: String(row.descricao_original),
    especificacaoTecnica: String(row.especificacao_tecnica ?? ''),
    unidade: String(row.unidade ?? 'UN'),
    quantidade: Number(row.quantidade),
    valorReferenciaPrevio:
      row.valor_referencia_previo !== null && row.valor_referencia_previo !== undefined
        ? Number(row.valor_referencia_previo)
        : null,
    catmatCatser: String(row.catmat_catser ?? ''),
    atributosExtraidos: row.atributos_extraidos_json
      ? JSON.parse(String(row.atributos_extraidos_json))
      : null,
    statusPesquisa: row.status_pesquisa as ResearchItem['statusPesquisa'],
    metodologiaSelecionada:
      (row.metodologia_selecionada as StatisticalMethodology) ?? 'mediana',
    estatisticas: row.estatisticas_json ? JSON.parse(String(row.estatisticas_json)) : null,
    valorReferenciaFinal:
      row.valor_referencia_final !== null && row.valor_referencia_final !== undefined
        ? Number(row.valor_referencia_final)
        : null,
    totalCotacoes: Number(qCount.total ?? 0),
    observacaoErro: row.observacao_erro ? String(row.observacao_erro) : null,
  };
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '5mb' }));

  // ------------------------------------------------------------------
  // 1. Autenticação & Primeiro Acesso
  // ------------------------------------------------------------------
  router.get('/auth/status', (req: AuthenticatedRequest, res) => {
    const adminExists = hasAnyAdmin();
    const envPasscode = Boolean(process.env.PPI_ADMIN_PASSCODE?.trim());
    res.json({
      needsAdminSetup: !adminExists && !envPasscode,
      envPasscodeConfigured: envPasscode,
    });
  });

  router.post('/auth/bootstrap-admin', (req, res) => {
    const envPasscode = process.env.PPI_ADMIN_PASSCODE?.trim();
    if (envPasscode || hasAnyAdmin()) {
      res.status(409).json({
        error: 'O administrador inicial já foi configurado neste servidor.',
      });
      return;
    }

    const { email, nome, cargo, password } = req.body as {
      email?: string;
      nome?: string;
      cargo?: string;
      password?: string;
    };

    if (!email || !email.includes('@') || !nome || !password || password.length < 8) {
      res.status(400).json({
        error: 'Informe e-mail válido, nome completo e senha com no mínimo 8 caracteres.',
      });
      return;
    }

    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    const hash = hashPassword(password);

    try {
      const result = db
        .prepare(
          `INSERT INTO users (email, nome, cargo, role, password_hash, ativo)
           VALUES (?, ?, ?, 'administrador', ?, 1)`
        )
        .run(cleanEmail, nome.trim(), (cargo || 'Administrador do Sistema').trim(), hash);

      const userRow = db
        .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users WHERE id = ?`)
        .get(result.lastInsertRowid) as Record<string, unknown>;
      const user = mapUserRow(userRow);
      const token = signSessionToken(user);

      recordAudit({
        userId: user.id,
        userEmail: user.email,
        acao: 'ADMIN_BOOTSTRAP',
        entidade: 'users',
        entidadeId: user.id,
        depois: { email: user.email, role: user.role },
      });

      res.status(201).json({ token, user });
    } catch {
      res.status(409).json({ error: 'Já existe um usuário cadastrado com este e-mail.' });
    }
  });

  router.post('/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email || !password) {
      res.status(400).json({ error: 'Informe e-mail e senha para entrar.' });
      return;
    }

    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    const envPasscode = process.env.PPI_ADMIN_PASSCODE?.trim();

    let row = db
      .prepare(`SELECT * FROM users WHERE email = ?`)
      .get(cleanEmail) as Record<string, unknown> | undefined;

    // Se PPI_ADMIN_PASSCODE estiver definido no ambiente e corresponder, permite acesso/provisionamento do admin
    if (envPasscode && password === envPasscode) {
      if (!row) {
        const resIns = db
          .prepare(
            `INSERT INTO users (email, nome, cargo, role, password_hash, ativo)
             VALUES (?, ?, 'Administrador', 'administrador', ?, 1)`
          )
          .run(cleanEmail, cleanEmail.split('@')[0], hashPassword(password));
        row = db
          .prepare(`SELECT * FROM users WHERE id = ?`)
          .get(resIns.lastInsertRowid) as Record<string, unknown>;
      } else if (row.role === 'administrador') {
        // Override autorizado pelo segredo de ambiente
        const user = mapUserRow(row);
        const token = signSessionToken(user);
        recordAudit({
          userId: user.id,
          userEmail: user.email,
          acao: 'LOGIN',
          entidade: 'users',
          entidadeId: user.id,
        });
        res.json({ token, user });
        return;
      }
    }

    if (!row || !row.ativo) {
      res.status(401).json({ error: 'Credenciais inválidas ou usuário desativado.' });
      return;
    }

    if (!verifyPassword(password, String(row.password_hash))) {
      res.status(401).json({ error: 'Credenciais inválidas.' });
      return;
    }

    const user = mapUserRow(row);
    const token = signSessionToken(user);

    recordAudit({
      userId: user.id,
      userEmail: user.email,
      acao: 'LOGIN',
      entidade: 'users',
      entidadeId: user.id,
    });

    res.json({ token, user });
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.authUser });
  });

  // ------------------------------------------------------------------
  // 2. Usuários e Controle de Permissões (RBAC)
  // ------------------------------------------------------------------
  router.get('/users', requireAuth, requireRole('administrador'), (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users ORDER BY id ASC`)
      .all() as Record<string, unknown>[];
    res.json({ users: rows.map(mapUserRow) });
  });

  router.post('/users', requireAuth, requireRole('administrador'), (req: AuthenticatedRequest, res) => {
    const { email, nome, cargo, role, password } = req.body as {
      email?: string;
      nome?: string;
      cargo?: string;
      role?: UserRole;
      password?: string;
    };

    const validRoles: UserRole[] = ['administrador', 'pesquisador', 'revisor'];
    if (
      !email ||
      !email.includes('@') ||
      !nome ||
      !password ||
      password.length < 8 ||
      !role ||
      !validRoles.includes(role)
    ) {
      res.status(400).json({
        error: 'Dados inválidos. Informe e-mail, nome, perfil válido e senha com mínimo de 8 caracteres.',
      });
      return;
    }

    const db = getDb();
    const cleanEmail = email.trim().toLowerCase();
    try {
      const ins = db
        .prepare(
          `INSERT INTO users (email, nome, cargo, role, password_hash, ativo)
           VALUES (?, ?, ?, ?, ?, 1)`
        )
        .run(cleanEmail, nome.trim(), (cargo || 'Servidor Público').trim(), role, hashPassword(password));

      const created = mapUserRow(
        db
          .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users WHERE id = ?`)
          .get(ins.lastInsertRowid) as Record<string, unknown>
      );

      recordAudit({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        acao: 'USER_CREATED',
        entidade: 'users',
        entidadeId: created.id,
        depois: { email: created.email, role: created.role },
      });

      res.status(201).json({ user: created });
    } catch {
      res.status(409).json({ error: 'Já existe um usuário com esse e-mail.' });
    }
  });

  router.patch('/users/:id', requireAuth, requireRole('administrador'), (req: AuthenticatedRequest, res) => {
    const targetId = Number(req.params.id);
    const { nome, cargo, role, ativo } = req.body as {
      nome?: string;
      cargo?: string;
      role?: UserRole;
      ativo?: boolean;
    };

    const db = getDb();
    const existing = db
      .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users WHERE id = ?`)
      .get(targetId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Usuário não encontrado.' });
      return;
    }

    const before = mapUserRow(existing);
    if (before.role === 'administrador' && (ativo === false || (role && role !== 'administrador'))) {
      const admins = db
        .prepare(`SELECT COUNT(*) as total FROM users WHERE role = 'administrador' AND ativo = 1`)
        .get() as { total: number };
      if (admins.total <= 1) {
        res.status(400).json({
          error: 'Não é possível remover ou desativar o único administrador ativo do sistema.',
        });
        return;
      }
    }

    db.prepare(`
      UPDATE users
      SET nome = ?, cargo = ?, role = ?, ativo = ?
      WHERE id = ?
    `).run(
      nome?.trim() || before.nome,
      cargo?.trim() ?? before.cargo,
      role || before.role,
      ativo !== undefined ? (ativo ? 1 : 0) : before.ativo ? 1 : 0,
      targetId
    );

    const updated = mapUserRow(
      db
        .prepare(`SELECT id, email, nome, cargo, role, ativo, criado_em FROM users WHERE id = ?`)
        .get(targetId) as Record<string, unknown>
    );

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'USER_UPDATED',
      entidade: 'users',
      entidadeId: targetId,
      antes: before,
      depois: updated,
    });

    res.json({ user: updated });
  });

  // ------------------------------------------------------------------
  // 3. Configurações do Órgão
  // ------------------------------------------------------------------
  router.get('/settings', requireAuth, (_req, res) => {
    res.json({ settings: getOrgSettings() });
  });

  router.put('/settings', requireAuth, requireRole('administrador'), (req: AuthenticatedRequest, res) => {
    const before = getOrgSettings();
    const {
      nomeOrgao,
      cnpjOrgao,
      ufPadrao,
      municipioPadrao,
      logoBase64,
      normativoPadrao,
      metodologiaPadrao,
    } = req.body as Partial<OrgSettings>;

    if (logoBase64 && !logoBase64.startsWith('data:image/')) {
      res.status(400).json({ error: 'Logotipo deve ser uma imagem PNG ou JPEG válida.' });
      return;
    }

    const db = getDb();
    db.prepare(`
      UPDATE org_settings
      SET nome_orgao = ?,
          cnpj_orgao = ?,
          uf_padrao = ?,
          municipio_padrao = ?,
          logo_base64 = ?,
          normativo_padrao = ?,
          metodologia_padrao = ?,
          atualizado_em = datetime('now')
      WHERE id = 1
    `).run(
      nomeOrgao?.trim() || before.nomeOrgao,
      cnpjOrgao?.trim() ?? before.cnpjOrgao,
      (ufPadrao?.trim() || before.ufPadrao).toUpperCase().slice(0, 2),
      municipioPadrao?.trim() || before.municipioPadrao,
      logoBase64 !== undefined ? logoBase64 : before.logoBase64,
      normativoPadrao?.trim() || before.normativoPadrao,
      metodologiaPadrao || before.metodologiaPadrao
    );

    const after = getOrgSettings();
    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'SETTINGS_UPDATED',
      entidade: 'org_settings',
      entidadeId: 1,
      antes: { nomeOrgao: before.nomeOrgao, ufPadrao: before.ufPadrao },
      depois: { nomeOrgao: after.nomeOrgao, ufPadrao: after.ufPadrao },
    });

    res.json({ settings: after });
  });

  // ------------------------------------------------------------------
  // 4. Dashboard & Banco de Preços
  // ------------------------------------------------------------------
  router.get('/dashboard', requireAuth, (_req, res) => {
    const db = getDb();
    const totalPesquisas = (
      db.prepare(`SELECT COUNT(*) as c FROM researches`).get() as { c: number }
    ).c;
    const totalItensPesquisados = (
      db.prepare(`SELECT COUNT(*) as c FROM research_items`).get() as { c: number }
    ).c;
    const itensPendentes = (
      db
        .prepare(`SELECT COUNT(*) as c FROM research_items WHERE status_pesquisa IN ('pendente', 'pesquisando')`)
        .get() as { c: number }
    ).c;
    const pesquisasConcluidas = (
      db.prepare(`SELECT COUNT(*) as c FROM researches WHERE status = 'concluida'`).get() as { c: number }
    ).c;
    const quantidadePrecosEncontrados = (
      db.prepare(`SELECT COUNT(*) as c FROM price_quotes`).get() as { c: number }
    ).c;
    const precosAprovados = (
      db.prepare(`SELECT COUNT(*) as c FROM price_quotes WHERE status_validacao = 'aprovado'`).get() as { c: number }
    ).c;

    const recentRows = db
      .prepare(`SELECT * FROM researches ORDER BY id DESC LIMIT 6`)
      .all() as Record<string, unknown>[];

    const byMonth = db
      .prepare(`
        SELECT strftime('%m/%Y', criado_em) as mes,
               COUNT(*) as pesquisas
        FROM researches
        GROUP BY strftime('%Y-%m', criado_em)
        ORDER BY strftime('%Y-%m', criado_em) ASC
        LIMIT 6
      `)
      .all() as { mes: string; pesquisas: number }[];

    const quotesByMonth = db
      .prepare(`
        SELECT strftime('%m/%Y', r.criado_em) as mes,
               COUNT(pq.id) as precos
        FROM price_quotes pq
        INNER JOIN research_items ri ON pq.item_id = ri.id
        INNER JOIN researches r ON ri.research_id = r.id
        GROUP BY strftime('%Y-%m', r.criado_em)
      `)
      .all() as { mes: string; precos: number }[];
    const qMonthMap = new Map(quotesByMonth.map((m) => [m.mes, Number(m.precos)]));

    const byPriceType = db
      .prepare(`
        SELECT tipo_preco as tipo, COUNT(*) as total
        FROM price_quotes
        GROUP BY tipo_preco
      `)
      .all() as { tipo: string; total: number }[];

    const metrics: DashboardMetrics = {
      totalPesquisas,
      totalItensPesquisados,
      itensPendentes,
      pesquisasConcluidas,
      quantidadePrecosEncontrados,
      precosAprovados,
      ultimasPesquisas: recentRows.map(mapResearchRow),
      serieMensal: byMonth.map((m) => ({
        mes: m.mes,
        pesquisas: Number(m.pesquisas),
        precos: qMonthMap.get(m.mes) ?? 0,
      })),
      distribuicaoTiposPreco: byPriceType.map((t) => ({
        tipo: t.tipo,
        total: Number(t.total),
      })),
    };

    res.json({ metrics });
  });

  router.get('/price-bank', requireAuth, (req, res) => {
    const db = getDb();
    const q = String(req.query.q ?? '').trim();
    const uf = String(req.query.uf ?? '').trim().toUpperCase();
    const tipoPreco = String(req.query.tipoPreco ?? '').trim();
    const statusValidacao = String(req.query.statusValidacao ?? '').trim();

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (q) {
      conditions.push(`(pq.descricao_pncp LIKE ? OR pq.orgao_nome LIKE ? OR pq.municipio LIKE ?)`);
      const pattern = `%${q}%`;
      params.push(pattern, pattern, pattern);
    }
    if (uf) {
      conditions.push(`pq.uf = ?`);
      params.push(uf);
    }
    if (tipoPreco) {
      conditions.push(`pq.tipo_preco = ?`);
      params.push(tipoPreco);
    }
    if (statusValidacao) {
      conditions.push(`pq.status_validacao = ?`);
      params.push(statusValidacao);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT pq.*, ri.research_id, r.codigo as research_codigo
         FROM price_quotes pq
         INNER JOIN research_items ri ON pq.item_id = ri.id
         INNER JOIN researches r ON ri.research_id = r.id
         ${whereClause}
         ORDER BY pq.id DESC LIMIT 200`
      )
      .all(...(params as string[])) as Record<string, unknown>[];

    res.json({
      quotes: rows.map((r) => ({
        ...mapQuoteRow(r),
        researchId: Number(r.research_id),
        researchCodigo: String(r.research_codigo),
      })),
    });
  });

  // Consulta direta ao PNCP para testes/exploração no Banco de Preços
  router.post('/pncp/direct-search', requireAuth, async (req, res) => {
    const { termo, uf, dataInicial, dataFinal, modalidade } = req.body as {
      termo?: string;
      uf?: string;
      dataInicial?: string;
      dataFinal?: string;
      modalidade?: number;
    };

    if (!termo || termo.trim().length < 3) {
      res.status(400).json({ error: 'Informe um termo de busca com pelo menos 3 caracteres.' });
      return;
    }

    const pncp = new PNCPService();
    const today = new Date();
    const start = new Date(today.getTime() - 90 * 24 * 3600 * 1000);
    const params: SearchParameters = {
      ...defaultSearchParameters(uf || 'RR'),
      ufList: uf ? [uf.toUpperCase()] : [],
      priorizarNorte: !uf,
      permitirNacional: true,
      dataInicial: dataInicial || start.toISOString().slice(0, 10),
      dataFinal: dataFinal || today.toISOString().slice(0, 10),
      modalidades: modalidade ? [modalidade] : [6, 8],
      maxResultadosPorItem: 20,
    };

    const keywords = termo
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    const outcome = await pncp.searchPricesForItem({
      keywords,
      descricao: termo.trim(),
      searchParams: params,
    });

    if (outcome.candidates.length === 0) {
      const webMarket = new WebMarketService();
      const specs = extractDeterministicAttributes(termo.trim(), '', 'UN');
      const webOutcome = await webMarket.searchRetailPrices({
        descricao: termo.trim(),
        especificacao: '',
        specs,
        maxResultados: 15,
      });
      if (webOutcome.candidates.length > 0) {
        res.json({
          candidates: webOutcome.candidates,
          avisos: [
            ...outcome.avisos,
            'Nenhum registro compatível no PNCP; exibindo ofertas encontradas automaticamente em sítios eletrônicos de venda (IN SEGES/ME nº 65/2021, Art. 5º, III).',
          ],
          consultedFromCache: webOutcome.consultedFromCache,
        });
        return;
      }
      res.json({
        candidates: [],
        avisos: [...outcome.avisos, ...webOutcome.avisos],
        consultedFromCache: outcome.consultedFromCache,
      });
      return;
    }

    res.json(outcome);
  });

  // ------------------------------------------------------------------
  // 5. Pesquisas de Preços (Fluxo em 7 Etapas)
  // ------------------------------------------------------------------
  router.get('/researches', requireAuth, (_req, res) => {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM researches ORDER BY id DESC`)
      .all() as Record<string, unknown>[];
    res.json({ researches: rows.map(mapResearchRow) });
  });

  router.post('/researches', requireAuth, (req: AuthenticatedRequest, res) => {
    const { titulo, objeto } = req.body as { titulo?: string; objeto?: string };
    if (!titulo || !objeto) {
      res.status(400).json({ error: 'Informe o título e o objeto da pesquisa de preços.' });
      return;
    }

    const db = getDb();
    const org = getOrgSettings();
    const year = new Date().getFullYear();
    const countRow = db
      .prepare(`SELECT COUNT(*) as total FROM researches`)
      .get() as { total: number };
    const seq = String(countRow.total + 1).padStart(4, '0');
    const codigo = `PPI-${year}-${seq}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const ins = db
      .prepare(`
        INSERT INTO researches (
          codigo, titulo, objeto, user_id, responsavel_nome, responsavel_email, status, parametros_json
        ) VALUES (?, ?, ?, ?, ?, ?, 'rascunho', ?)
      `)
      .run(
        codigo,
        titulo.trim(),
        objeto.trim(),
        req.authUser!.id,
        req.authUser!.nome,
        req.authUser!.email,
        JSON.stringify(defaultSearchParameters(org.ufPadrao))
      );

    const research = mapResearchRow(
      db
        .prepare(`SELECT * FROM researches WHERE id = ?`)
        .get(ins.lastInsertRowid) as Record<string, unknown>
    );

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'RESEARCH_CREATED',
      entidade: 'researches',
      entidadeId: research.id,
      depois: { codigo: research.codigo, titulo: research.titulo },
    });

    res.status(201).json({ research });
  });

  router.get('/researches/:id', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({ error: 'Pesquisa não encontrada.' });
      return;
    }

    const itemRows = db
      .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
      .all(id) as Record<string, unknown>[];

    const jobRow = db
      .prepare(`SELECT * FROM research_jobs WHERE research_id = ? ORDER BY id DESC LIMIT 1`)
      .get(id) as Record<string, unknown> | undefined;

    res.json({
      research: mapResearchRow(row),
      items: itemRows.map(mapItemRow),
      latestJob: jobRow
        ? {
            id: Number(jobRow.id),
            researchId: Number(jobRow.research_id),
            status: jobRow.status,
            totalItens: Number(jobRow.total_itens),
            itensProcessados: Number(jobRow.itens_processados),
            mensagemAtual: String(jobRow.mensagem_atual),
            erroDetalhe: jobRow.erro_detalhe ? String(jobRow.erro_detalhe) : null,
            iniciadoEm: String(jobRow.iniciado_em),
            concluidoEm: jobRow.concluido_em ? String(jobRow.concluido_em) : null,
          }
        : null,
    });
  });

  router.post(
    '/researches/:id/upload-preview',
    requireAuth,
    upload.single('file'),
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      const db = getDb();
      const row = db.prepare(`SELECT id FROM researches WHERE id = ?`).get(id);
      if (!row) {
        res.status(404).json({ error: 'Pesquisa não encontrada.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'Nenhum arquivo XLSX ou CSV foi enviado.' });
        return;
      }

      try {
        const preview = await parseSpreadsheetPreview(
          req.file.buffer,
          req.file.originalname
        );

        db.prepare(`
          UPDATE researches
          SET arquivo_original_nome = ?,
              arquivo_original_mime = ?,
              arquivo_original_base64 = ?,
              atualizado_em = datetime('now')
          WHERE id = ?
        `).run(
          req.file.originalname,
          req.file.mimetype,
          req.file.buffer.toString('base64'),
          id
        );

        res.json({ preview });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'Não foi possível ler a planilha enviada.',
        });
      }
    }
  );

  router.post('/researches/:id/preview-sheet', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    const { sheetName, headerRowIndex } = req.body as {
      sheetName?: string;
      headerRowIndex?: number;
    };
    const db = getDb();
    const row = db
      .prepare(`SELECT arquivo_original_nome, arquivo_original_base64 FROM researches WHERE id = ?`)
      .get(id) as { arquivo_original_nome: string | null; arquivo_original_base64: string | null } | undefined;

    if (!row || !row.arquivo_original_base64 || !row.arquivo_original_nome) {
      res.status(400).json({ error: 'Nenhuma planilha original foi enviada para esta pesquisa.' });
      return;
    }

    try {
      const buffer = Buffer.from(row.arquivo_original_base64, 'base64');
      const preview = await parseSpreadsheetPreview(
        buffer,
        row.arquivo_original_nome,
        sheetName,
        headerRowIndex ? Number(headerRowIndex) : undefined
      );
      res.json({ preview });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Erro ao reprocessar aba da planilha.',
      });
    }
  });

  router.post(
    '/researches/:id/confirm-mapping',
    requireAuth,
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      const { mapping } = req.body as { mapping?: ColumnMapping };
      if (!mapping || (!mapping.descricao && !mapping.especificacao)) {
        res.status(400).json({
          error: 'Selecione ao menos a coluna de Descrição ou Especificação Técnica dos itens.',
        });
        return;
      }

      const db = getDb();
      const row = db
        .prepare(`SELECT arquivo_original_nome, arquivo_original_base64 FROM researches WHERE id = ?`)
        .get(id) as
        | { arquivo_original_nome: string | null; arquivo_original_base64: string | null }
        | undefined;

      if (!row || !row.arquivo_original_base64 || !row.arquivo_original_nome) {
        res.status(400).json({ error: 'Envie uma planilha antes de confirmar o mapeamento.' });
        return;
      }

      try {
        const org = getOrgSettings();
        const buffer = Buffer.from(row.arquivo_original_base64, 'base64');
        const extracted = await extractItemsWithMapping(
          buffer,
          row.arquivo_original_nome,
          mapping
        );

        db.exec('BEGIN');
        try {
          db.prepare(`DELETE FROM research_items WHERE research_id = ?`).run(id);
          const insertItem = db.prepare(`
            INSERT INTO research_items (
              research_id, aba_origem, numero_item, descricao_original, especificacao_tecnica,
              unidade, quantidade, valor_referencia_previo, catmat_catser,
              linha_original_json, metodologia_selecionada
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const it of extracted) {
            insertItem.run(
              id,
              it.abaOrigem,
              it.numeroItem,
              it.descricaoOriginal,
              it.especificacaoTecnica,
              it.unidade,
              it.quantidade,
              it.valorReferenciaPrevio,
              it.catmatCatser,
              JSON.stringify(it.linhaOriginal),
              org.metodologiaPadrao
            );
          }

          db.prepare(`
            UPDATE researches
            SET mapeamento_colunas_json = ?, status = 'mapeada', atualizado_em = datetime('now')
            WHERE id = ?
          `).run(JSON.stringify(mapping), id);
          db.exec('COMMIT');
        } catch (txErr) {
          db.exec('ROLLBACK');
          throw txErr;
        }

        const itemRows = db
          .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
          .all(id) as Record<string, unknown>[];

        recordAudit({
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          acao: 'SHEET_MAPPED',
          entidade: 'researches',
          entidadeId: id,
          depois: {
            totalItens: itemRows.length,
            sheets: mapping.selectedSheets ?? [mapping.sheetName],
          },
        });

        res.json({ items: itemRows.map(mapItemRow) });
      } catch (err) {
        res.status(400).json({
          error:
            err instanceof Error ? err.message : 'Erro ao extrair itens da planilha.',
        });
      }
    }
  );

  // Inclusão / edição manual de item (útil na Etapa 2 para revisar especificações)
  router.post('/researches/:id/items', requireAuth, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const {
      itemId,
      numeroItem,
      descricaoOriginal,
      especificacaoTecnica,
      unidade,
      quantidade,
      catmatCatser,
    } = req.body as {
      itemId?: number;
      numeroItem?: string;
      descricaoOriginal?: string;
      especificacaoTecnica?: string;
      unidade?: string;
      quantidade?: number;
      catmatCatser?: string;
    };

    if (!descricaoOriginal?.trim()) {
      res.status(400).json({ error: 'Descrição do item é obrigatória.' });
      return;
    }

    const db = getDb();
    const org = getOrgSettings();

    if (itemId) {
      db.prepare(`
        UPDATE research_items
        SET numero_item = ?, descricao_original = ?, especificacao_tecnica = ?,
            unidade = ?, quantidade = ?, catmat_catser = ?
        WHERE id = ? AND research_id = ?
      `).run(
        numeroItem?.trim() || '1',
        descricaoOriginal.trim(),
        especificacaoTecnica?.trim() || '',
        (unidade?.trim() || 'UN').toUpperCase(),
        Number(quantidade) > 0 ? Number(quantidade) : 1,
        catmatCatser?.trim() || '',
        itemId,
        id
      );
    } else {
      const count = (
        db.prepare(`SELECT COUNT(*) as c FROM research_items WHERE research_id = ?`).get(id) as { c: number }
      ).c;
      db.prepare(`
        INSERT INTO research_items (
          research_id, numero_item, descricao_original, especificacao_tecnica,
          unidade, quantidade, catmat_catser, linha_original_json, metodologia_selecionada
        ) VALUES (?, ?, ?, ?, ?, ?, ?, '{}', ?)
      `).run(
        id,
        numeroItem?.trim() || String(count + 1),
        descricaoOriginal.trim(),
        especificacaoTecnica?.trim() || '',
        (unidade?.trim() || 'UN').toUpperCase(),
        Number(quantidade) > 0 ? Number(quantidade) : 1,
        catmatCatser?.trim() || '',
        org.metodologiaPadrao
      );
      db.prepare(`UPDATE researches SET status = 'mapeada' WHERE id = ? AND status = 'rascunho'`).run(id);
    }

    const itemRows = db
      .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
      .all(id) as Record<string, unknown>[];
    res.json({ items: itemRows.map(mapItemRow) });
  });

  router.put('/researches/:id/parameters', requireAuth, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const { parametros } = req.body as { parametros?: SearchParameters };
    if (!parametros) {
      res.status(400).json({ error: 'Parâmetros de pesquisa não informados.' });
      return;
    }

    const db = getDb();
    db.prepare(`
      UPDATE researches
      SET parametros_json = ?, atualizado_em = datetime('now')
      WHERE id = ?
    `).run(JSON.stringify(parametros), id);

    const row = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ research: mapResearchRow(row) });
  });

  router.post('/researches/:id/start', requireAuth, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();

    const itemCount = (
      db.prepare(`SELECT COUNT(*) as c FROM research_items WHERE research_id = ?`).get(id) as { c: number }
    ).c;

    if (itemCount === 0) {
      res.status(400).json({ error: 'Cadastre ou importe ao menos um item antes de iniciar a pesquisa no PNCP.' });
      return;
    }

    const insJob = db
      .prepare(`
        INSERT INTO research_jobs (research_id, status, total_itens, itens_processados, mensagem_atual)
        VALUES (?, 'aguardando', ?, 0, 'Na fila de consulta ao PNCP...')
      `)
      .run(id, itemCount);

    const jobId = Number(insJob.lastInsertRowid);

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'PNCP_SEARCH_STARTED',
      entidade: 'researches',
      entidadeId: id,
      depois: { jobId, totalItens: itemCount },
    });

    // Dispara processamento assíncrono em background
    setImmediate(() => {
      void runResearchJobAsync(jobId, id, req.authUser!.id, req.authUser!.email);
    });

    res.status(202).json({ jobId });
  });

  router.get('/researches/:id/job', requireAuth, (req, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const jobRow = db
      .prepare(`SELECT * FROM research_jobs WHERE research_id = ? ORDER BY id DESC LIMIT 1`)
      .get(id) as Record<string, unknown> | undefined;

    if (!jobRow) {
      res.json({ job: null });
      return;
    }

    res.json({
      job: {
        id: Number(jobRow.id),
        researchId: Number(jobRow.research_id),
        status: jobRow.status,
        totalItens: Number(jobRow.total_itens),
        itensProcessados: Number(jobRow.itens_processados),
        mensagemAtual: String(jobRow.mensagem_atual),
        erroDetalhe: jobRow.erro_detalhe ? String(jobRow.erro_detalhe) : null,
        iniciadoEm: String(jobRow.iniciado_em),
        concluidoEm: jobRow.concluido_em ? String(jobRow.concluido_em) : null,
      },
    });
  });

  router.post('/researches/:id/complete', requireAuth, (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    db.prepare(`UPDATE researches SET status = 'concluida', atualizado_em = datetime('now') WHERE id = ?`).run(id);
    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'RESEARCH_COMPLETED',
      entidade: 'researches',
      entidadeId: id,
    });
    const row = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(id) as Record<string, unknown>;
    res.json({ research: mapResearchRow(row) });
  });

  // ------------------------------------------------------------------
  // 6. Detalhe do Item, Validação Manual e Recálculo Estatístico
  // ------------------------------------------------------------------
  router.get('/researches/:id/items/:itemId/quotes', requireAuth, (req, res) => {
    const researchId = Number(req.params.id);
    const itemId = Number(req.params.itemId);
    const db = getDb();

    const itemRow = db
      .prepare(`SELECT * FROM research_items WHERE id = ? AND research_id = ?`)
      .get(itemId, researchId) as Record<string, unknown> | undefined;

    if (!itemRow) {
      res.status(404).json({ error: 'Item não encontrado.' });
      return;
    }

    const quoteRows = db
      .prepare(
        `SELECT * FROM price_quotes WHERE item_id = ? ORDER BY similaridade_score DESC, valor_unitario ASC`
      )
      .all(itemId) as Record<string, unknown>[];

    res.json({
      item: mapItemRow(itemRow),
      quotes: quoteRows.map(mapQuoteRow),
    });
  });

  router.patch(
    '/researches/:id/items/:itemId/methodology',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const itemId = Number(req.params.itemId);
      const { methodology } = req.body as { methodology?: StatisticalMethodology };
      const valid: StatisticalMethodology[] = ['mediana', 'media', 'menor_preco', 'media_saneada'];
      if (!methodology || !valid.includes(methodology)) {
        res.status(400).json({ error: 'Metodologia estatística inválida.' });
        return;
      }

      const db = getDb();
      const beforeRow = db
        .prepare(`SELECT metodologia_selecionada FROM research_items WHERE id = ?`)
        .get(itemId) as { metodologia_selecionada: string } | undefined;

      recalculateAndPersistItemStats(itemId, methodology);

      const updatedRow = db
        .prepare(`SELECT * FROM research_items WHERE id = ?`)
        .get(itemId) as Record<string, unknown>;

      recordAudit({
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        acao: 'METHODOLOGY_CHANGED',
        entidade: 'research_items',
        entidadeId: itemId,
        antes: { methodology: beforeRow?.metodologia_selecionada },
        depois: { methodology },
      });

      res.json({ item: mapItemRow(updatedRow) });
    }
  );

  router.patch('/quotes/:quoteId/validate', requireAuth, (req: AuthenticatedRequest, res) => {
    const quoteId = Number(req.params.quoteId);
    const { statusValidacao, justificativa } = req.body as {
      statusValidacao?: 'aprovado' | 'rejeitado' | 'pendente';
      justificativa?: string;
    };

    if (!statusValidacao || !['aprovado', 'rejeitado', 'pendente'].includes(statusValidacao)) {
      res.status(400).json({ error: 'Status de validação inválido.' });
      return;
    }

    if (statusValidacao === 'rejeitado' && (!justificativa || justificativa.trim().length < 5)) {
      res.status(400).json({
        error: 'É obrigatório informar uma justificativa técnica (mínimo 5 caracteres) ao rejeitar um preço.',
      });
      return;
    }

    const db = getDb();
    const existing = db
      .prepare(`SELECT * FROM price_quotes WHERE id = ?`)
      .get(quoteId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Cotação não encontrada.' });
      return;
    }

    const beforeQuote = mapQuoteRow(existing);
    if (
      statusValidacao === 'aprovado' &&
      beforeQuote.compatibilidadeClasse === 'D' &&
      (!justificativa || justificativa.trim().length < 5)
    ) {
      res.status(400).json({
        error:
          'Este registro foi marcado como Incompatível (Classe D). Para aprová-lo manualmente, registre justificativa técnica.',
      });
      return;
    }

    db.prepare(`
      UPDATE price_quotes
      SET status_validacao = ?,
          justificativa_revisao = ?,
          revisado_por_uid = ?,
          revisado_por_email = ?,
          revisado_em = datetime('now')
      WHERE id = ?
    `).run(
      statusValidacao,
      justificativa?.trim() || null,
      req.authUser!.id,
      req.authUser!.email,
      quoteId
    );

    recalculateAndPersistItemStats(beforeQuote.itemId);

    const updatedQuote = mapQuoteRow(
      db.prepare(`SELECT * FROM price_quotes WHERE id = ?`).get(quoteId) as Record<string, unknown>
    );
    const updatedItem = mapItemRow(
      db
        .prepare(`SELECT * FROM research_items WHERE id = ?`)
        .get(beforeQuote.itemId) as Record<string, unknown>
    );

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: statusValidacao === 'aprovado' ? 'QUOTE_APPROVED' : statusValidacao === 'rejeitado' ? 'QUOTE_REJECTED' : 'QUOTE_RESET',
      entidade: 'price_quotes',
      entidadeId: quoteId,
      antes: { statusValidacao: beforeQuote.statusValidacao },
      depois: { statusValidacao: updatedQuote.statusValidacao },
      justificativa: justificativa?.trim() || null,
    });

    res.json({ quote: updatedQuote, item: updatedItem });
  });

  // ------------------------------------------------------------------
  // 7. Exportação Excel e Relatório PDF
  // ------------------------------------------------------------------
  router.get('/researches/:id/export-excel', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const mode = (String(req.query.mode || 'consolidada') as
      | 'original_preenchida'
      | 'precos_encontrados'
      | 'memoria_calculo'
      | 'consolidada');

    const db = getDb();
    const researchRow = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;
    if (!researchRow) {
      res.status(404).json({ error: 'Pesquisa não encontrada.' });
      return;
    }

    const research = mapResearchRow(researchRow);
    const itemRows = db
      .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
      .all(id) as Record<string, unknown>[];
    const items = itemRows.map(mapItemRow);

    const quotesByItem = new Map<number, ReturnType<typeof mapQuoteRow>[]>();
    for (const item of items) {
      const qRows = db
        .prepare(`SELECT * FROM price_quotes WHERE item_id = ? ORDER BY id ASC`)
        .all(item.id) as Record<string, unknown>[];
      quotesByItem.set(item.id, qRows.map(mapQuoteRow));
    }

    const originalBuffer = researchRow.arquivo_original_base64
      ? Buffer.from(String(researchRow.arquivo_original_base64), 'base64')
      : null;

    const xlsxBuffer = await generateExcelExport({
      mode,
      research,
      items,
      quotesByItem,
      originalBuffer,
      originalFileName: research.arquivoOriginalNome,
    });

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'EXCEL_EXPORTED',
      entidade: 'researches',
      entidadeId: id,
      depois: { mode },
    });

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${research.codigo}_${mode}.xlsx"`
    );
    res.send(xlsxBuffer);
  });

  router.get('/researches/:id/report.pdf', requireAuth, async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    const db = getDb();
    const researchRow = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined;

    if (!researchRow) {
      res.status(404).json({ error: 'Pesquisa não encontrada.' });
      return;
    }

    const org = getOrgSettings();
    const research = mapResearchRow(researchRow);
    const itemRows = db
      .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
      .all(id) as Record<string, unknown>[];
    const items = itemRows.map(mapItemRow);

    const quotesByItem = new Map<number, ReturnType<typeof mapQuoteRow>[]>();
    for (const item of items) {
      const qRows = db
        .prepare(`SELECT * FROM price_quotes WHERE item_id = ? ORDER BY similaridade_score DESC`)
        .all(item.id) as Record<string, unknown>[];
      quotesByItem.set(item.id, qRows.map(mapQuoteRow));
    }

    const pdfBuffer = await generateTechnicalPdfReport({
      org,
      research,
      items,
      quotesByItem,
    });

    recordAudit({
      userId: req.authUser!.id,
      userEmail: req.authUser!.email,
      acao: 'PDF_REPORT_EXPORTED',
      entidade: 'researches',
      entidadeId: id,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="Relatorio_Tecnico_${research.codigo}.pdf"`
    );
    res.send(pdfBuffer);
  });

  router.get('/template-xlsx', requireAuth, async (_req, res) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Itens da Pesquisa');
    ws.columns = [
      { header: 'Item', key: 'item', width: 10 },
      { header: 'Descrição do Material ou Serviço', key: 'descricao', width: 42 },
      { header: 'Especificação Técnica', key: 'especificacao', width: 52 },
      { header: 'Unidade', key: 'unidade', width: 14 },
      { header: 'Quantidade', key: 'quantidade', width: 14 },
      { header: 'Código CATMAT/CATSER', key: 'catmat', width: 20 },
      { header: 'Valor Referência Prévio (R$)', key: 'valorPrevio', width: 24 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.addRow({
      item: '1',
      descricao: 'Computador desktop corporativo',
      especificacao: 'Processador Intel Core i5, memória RAM 16 GB, SSD 512 GB, monitor 21.5 polegadas',
      unidade: 'UN',
      quantidade: 10,
      catmat: '',
      valorPrevio: null,
    });
    ws.addRow({
      item: '2',
      descricao: 'Papel sulfite A4',
      especificacao: 'Formato A4, 75 g/m2, branco, pacote com 500 folhas',
      unidade: 'PCT',
      quantidade: 200,
      catmat: '',
      valorPrevio: null,
    });
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="Modelo_Planilha_PPI.xlsx"');
    res.send(buf);
  });

  // ------------------------------------------------------------------
  // 8. Auditoria & Backup
  // ------------------------------------------------------------------
  router.get('/audit', requireAuth, (req, res) => {
    const entidade = req.query.entidade ? String(req.query.entidade) : undefined;
    res.json({ logs: listAuditLogs(200, entidade) });
  });

  router.get(
    '/backup/download',
    requireAuth,
    requireRole('administrador'),
    (req: AuthenticatedRequest, res) => {
      const db = getDb();
      const tmpFile = path.join(os.tmpdir(), `ppi-backup-${Date.now()}.sqlite`);
      try {
        // Cria snapshot consistente sem travar leituras
        db.exec(`VACUUM INTO '${tmpFile.replace(/'/g, "''")}'`);
        const data = fs.readFileSync(tmpFile);
        recordAudit({
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          acao: 'BACKUP_GENERATED',
          entidade: 'database',
          entidadeId: 'sqlite',
        });
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="ppi-backup-${new Date().toISOString().slice(0, 10)}.sqlite"`
        );
        res.send(data);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Erro ao gerar backup do banco.',
        });
      } finally {
        if (fs.existsSync(tmpFile)) {
          fs.unlinkSync(tmpFile);
        }
      }
    }
  );

  // Tratamento de erros de upload/Multer
  router.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      res.status(400).json({ error: err.message || 'Erro ao processar requisição.' });
    }
  );

  return router;
}
