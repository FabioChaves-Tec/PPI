import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;
let resolvedDbPath = '';

export function getDbPath(): string {
  if (!resolvedDbPath) {
    const configured = process.env.PPI_DB_PATH?.trim();
    resolvedDbPath = configured
      ? path.resolve(process.cwd(), configured)
      : path.resolve(process.cwd(), 'data', 'ppi.sqlite');
  }
  return resolvedDbPath;
}

export function getDb(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = getDbPath();
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      nome TEXT NOT NULL,
      cargo TEXT NOT NULL DEFAULT 'Servidor Público',
      role TEXT NOT NULL CHECK(role IN ('administrador', 'pesquisador', 'revisor')),
      password_hash TEXT NOT NULL,
      ativo INTEGER NOT NULL DEFAULT 1,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS org_settings (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      nome_orgao TEXT NOT NULL,
      cnpj_orgao TEXT NOT NULL DEFAULT '',
      uf_padrao TEXT NOT NULL DEFAULT 'RR',
      municipio_padrao TEXT NOT NULL DEFAULT 'Boa Vista',
      logo_base64 TEXT,
      normativo_padrao TEXT NOT NULL DEFAULT 'IN SEGES/ME nº 65/2021',
      metodologia_padrao TEXT NOT NULL DEFAULT 'mediana',
      atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );

    INSERT OR IGNORE INTO org_settings (
      id, nome_orgao, cnpj_orgao, uf_padrao, municipio_padrao, normativo_padrao, metodologia_padrao
    ) VALUES (
      1,
      'Secretaria de Estado de Roraima',
      '',
      'RR',
      'Boa Vista',
      'IN SEGES/ME nº 65/2021',
      'mediana'
    );

    CREATE TABLE IF NOT EXISTS researches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      codigo TEXT NOT NULL UNIQUE,
      titulo TEXT NOT NULL,
      objeto TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id),
      responsavel_nome TEXT NOT NULL,
      responsavel_email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'rascunho',
      parametros_json TEXT NOT NULL,
      arquivo_original_nome TEXT,
      arquivo_original_mime TEXT,
      arquivo_original_base64 TEXT,
      mapeamento_colunas_json TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now')),
      atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS research_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      research_id INTEGER NOT NULL REFERENCES researches(id) ON DELETE CASCADE,
      aba_origem TEXT NOT NULL DEFAULT '',
      numero_item TEXT NOT NULL,
      descricao_original TEXT NOT NULL,
      especificacao_tecnica TEXT NOT NULL DEFAULT '',
      unidade TEXT NOT NULL DEFAULT 'UN',
      quantidade REAL NOT NULL DEFAULT 1,
      valor_referencia_previo REAL,
      catmat_catser TEXT NOT NULL DEFAULT '',
      linha_original_json TEXT NOT NULL,
      atributos_extraidos_json TEXT,
      embedding_json TEXT,
      status_pesquisa TEXT NOT NULL DEFAULT 'pendente',
      metodologia_selecionada TEXT NOT NULL DEFAULT 'mediana',
      estatisticas_json TEXT,
      valor_referencia_final REAL,
      observacao_erro TEXT
    );

    CREATE TABLE IF NOT EXISTS pncp_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cache_key TEXT NOT NULL UNIQUE,
      endpoint TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      expira_em TEXT NOT NULL,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS price_quotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id INTEGER NOT NULL REFERENCES research_items(id) ON DELETE CASCADE,
      orgao_nome TEXT NOT NULL,
      orgao_cnpj TEXT NOT NULL DEFAULT '',
      uf TEXT NOT NULL DEFAULT '',
      municipio TEXT NOT NULL DEFAULT '',
      numero_processo TEXT NOT NULL DEFAULT '',
      numero_edital TEXT,
      numero_item_pncp TEXT NOT NULL DEFAULT '',
      descricao_pncp TEXT NOT NULL,
      quantidade REAL,
      unidade_fornecimento TEXT NOT NULL DEFAULT '',
      valor_unitario REAL NOT NULL,
      valor_total REAL,
      data_contratacao TEXT NOT NULL DEFAULT '',
      modalidade TEXT NOT NULL DEFAULT '',
      situacao_contratacao TEXT NOT NULL DEFAULT '',
      tipo_preco TEXT NOT NULL,
      fonte_endpoint TEXT NOT NULL,
      link_pncp TEXT NOT NULL,
      compatibilidade_classe TEXT NOT NULL,
      similaridade_score REAL NOT NULL,
      divergencias_json TEXT NOT NULL DEFAULT '[]',
      atributos_comparados_json TEXT NOT NULL DEFAULT '[]',
      status_validacao TEXT NOT NULL DEFAULT 'pendente',
      discrepante_flag INTEGER NOT NULL DEFAULT 0,
      criterio_discrepancia TEXT,
      justificativa_revisao TEXT,
      revisado_por_uid INTEGER,
      revisado_por_email TEXT,
      revisado_em TEXT
    );

    CREATE TABLE IF NOT EXISTS research_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      research_id INTEGER NOT NULL REFERENCES researches(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'aguardando',
      total_itens INTEGER NOT NULL DEFAULT 0,
      itens_processados INTEGER NOT NULL DEFAULT 0,
      mensagem_atual TEXT NOT NULL DEFAULT '',
      erro_detalhe TEXT,
      iniciado_em TEXT NOT NULL DEFAULT (datetime('now')),
      concluido_em TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_email TEXT NOT NULL,
      acao TEXT NOT NULL,
      entidade TEXT NOT NULL,
      entidade_id TEXT NOT NULL,
      antes_json TEXT,
      depois_json TEXT,
      justificativa TEXT,
      criado_em TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_items_research ON research_items(research_id);
    CREATE INDEX IF NOT EXISTS idx_quotes_item ON price_quotes(item_id);
    CREATE INDEX IF NOT EXISTS idx_audit_entidade ON audit_logs(entidade, entidade_id);
    CREATE INDEX IF NOT EXISTS idx_cache_key ON pncp_cache(cache_key);
  `);

  const itemCols = db
    .prepare(`PRAGMA table_info(research_items)`)
    .all() as Array<{ name: string }>;
  if (!itemCols.some((c) => c.name === 'aba_origem')) {
    db.exec(`ALTER TABLE research_items ADD COLUMN aba_origem TEXT NOT NULL DEFAULT ''`);
  }

  dbInstance = db;
  return db;
}

export function resetDbForTests(customPath = ':memory:'): DatabaseSync {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
  resolvedDbPath = customPath;
  return getDb();
}
