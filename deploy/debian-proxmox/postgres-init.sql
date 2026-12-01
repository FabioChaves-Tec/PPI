-- Schema PostgreSQL 16 + pgvector para implantação em servidor Debian (Proxmox)
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL,
  cargo TEXT NOT NULL DEFAULT 'Servidor Público',
  role TEXT NOT NULL CHECK (role IN ('administrador', 'pesquisador', 'revisor')),
  password_hash TEXT NOT NULL,
  ativo BOOLEAN NOT NULL DEFAULT TRUE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS org_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nome_orgao TEXT NOT NULL,
  cnpj_orgao TEXT NOT NULL DEFAULT '',
  uf_padrao CHAR(2) NOT NULL DEFAULT 'RR',
  municipio_padrao TEXT NOT NULL DEFAULT 'Boa Vista',
  logo_base64 TEXT,
  normativo_padrao TEXT NOT NULL DEFAULT 'IN SEGES/ME nº 65/2021',
  metodologia_padrao TEXT NOT NULL DEFAULT 'mediana',
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS researches (
  id SERIAL PRIMARY KEY,
  codigo TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL,
  objeto TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  responsavel_nome TEXT NOT NULL,
  responsavel_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'rascunho',
  parametros_json JSONB NOT NULL,
  arquivo_original_nome TEXT,
  arquivo_original_mime TEXT,
  arquivo_original_base64 TEXT,
  mapeamento_colunas_json JSONB,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS research_items (
  id SERIAL PRIMARY KEY,
  research_id INTEGER NOT NULL REFERENCES researches(id) ON DELETE CASCADE,
  numero_item TEXT NOT NULL,
  descricao_original TEXT NOT NULL,
  especificacao_tecnica TEXT NOT NULL DEFAULT '',
  unidade TEXT NOT NULL DEFAULT 'UN',
  quantidade NUMERIC(14, 4) NOT NULL DEFAULT 1,
  valor_referencia_previo NUMERIC(14, 4),
  catmat_catser TEXT NOT NULL DEFAULT '',
  linha_original_json JSONB NOT NULL,
  atributos_extraidos_json JSONB,
  embedding VECTOR(768),
  status_pesquisa TEXT NOT NULL DEFAULT 'pendente',
  metodologia_selecionada TEXT NOT NULL DEFAULT 'mediana',
  estatisticas_json JSONB,
  valor_referencia_final NUMERIC(14, 4),
  observacao_erro TEXT
);

CREATE TABLE IF NOT EXISTS pncp_cache (
  id SERIAL PRIMARY KEY,
  cache_key TEXT NOT NULL UNIQUE,
  endpoint TEXT NOT NULL,
  payload_json JSONB,
  expira_em TIMESTAMPTZ NOT NULL,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS price_quotes (
  id SERIAL PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES research_items(id) ON DELETE CASCADE,
  orgao_nome TEXT NOT NULL,
  orgao_cnpj TEXT NOT NULL DEFAULT '',
  uf CHAR(2) NOT NULL DEFAULT '',
  municipio TEXT NOT NULL DEFAULT '',
  numero_processo TEXT NOT NULL DEFAULT '',
  numero_edital TEXT,
  numero_item_pncp TEXT NOT NULL DEFAULT '',
  descricao_pncp TEXT NOT NULL,
  quantidade NUMERIC(14, 4),
  unidade_fornecimento TEXT NOT NULL DEFAULT '',
  valor_unitario NUMERIC(14, 4) NOT NULL,
  valor_total NUMERIC(14, 4),
  data_contratacao TEXT NOT NULL DEFAULT '',
  modalidade TEXT NOT NULL DEFAULT '',
  situacao_contratacao TEXT NOT NULL DEFAULT '',
  tipo_preco TEXT NOT NULL,
  fonte_endpoint TEXT NOT NULL,
  link_pncp TEXT NOT NULL,
  compatibilidade_classe CHAR(1) NOT NULL,
  similaridade_score NUMERIC(5, 2) NOT NULL,
  divergencias_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  atributos_comparados_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status_validacao TEXT NOT NULL DEFAULT 'pendente',
  discrepante_flag BOOLEAN NOT NULL DEFAULT FALSE,
  criterio_discrepancia TEXT,
  justificativa_revisao TEXT,
  revisado_por_uid INTEGER,
  revisado_por_email TEXT,
  revisado_em TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER,
  user_email TEXT NOT NULL,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT NOT NULL,
  antes_json JSONB,
  depois_json JSONB,
  justificativa TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
