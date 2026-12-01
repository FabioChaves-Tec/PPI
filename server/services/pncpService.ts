import crypto from 'node:crypto';
import { getDb } from '../db/database.ts';
import type {
  PriceType,
  SearchParameters,
} from '../../src/shared/types.ts';
import {
  buildPncpSearchPlan,
  evaluateAnchorMatch,
  hasWordToken,
  normalizeText,
  type PncpSearchPlan,
} from './comparisonEngine.ts';

const CONSULTA_BASE = 'https://pncp.gov.br/api/consulta/v1';
const INTEGRACAO_BASE = 'https://pncp.gov.br/api/pncp/v1';
const SEARCH_BASE = 'https://pncp.gov.br/api/search';

export const NORTE_UFS = ['RR', 'AM', 'PA', 'AC', 'RO', 'AP', 'TO'];

let pncpSessionCookie = '';
let lastLiveRequestAt = 0;

export interface PncpCandidateQuote {
  orgaoNome: string;
  orgaoCnpj: string;
  uf: string;
  municipio: string;
  numeroProcesso: string;
  numeroEdital: string | null;
  numeroItemPncp: string;
  descricaoPncp: string;
  quantidade: number | null;
  unidadeFornecimento: string;
  valorUnitario: number;
  valorTotal: number | null;
  dataContratacao: string;
  modalidade: string;
  situacaoContratacao: string;
  tipoPreco: PriceType;
  fonteEndpoint: string;
  linkPncp: string;
  catalogoCodigoItem: string | null;
  materialOuServico: string | null;
}

export interface PncpSearchOutcome {
  candidates: PncpCandidateQuote[];
  avisos: string[];
  consultedFromCache: boolean;
}

function toPncpDate(isoDate: string): string {
  return isoDate.replace(/-/g, '').slice(0, 8);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCache(cacheKey: string): unknown | null {
  try {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT payload_json, expira_em FROM pncp_cache WHERE cache_key = ?`
      )
      .get(cacheKey) as { payload_json: string; expira_em: string } | undefined;
    if (!row) return null;
    if (new Date(row.expira_em).getTime() < Date.now()) {
      db.prepare(`DELETE FROM pncp_cache WHERE cache_key = ?`).run(cacheKey);
      return null;
    }
    return JSON.parse(row.payload_json);
  } catch {
    return null;
  }
}

function setCache(cacheKey: string, endpoint: string, payload: unknown, ttlHours = 6): void {
  try {
    const db = getDb();
    const expiraEm = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
    db.prepare(`
      INSERT INTO pncp_cache (cache_key, endpoint, payload_json, expira_em)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        expira_em = excluded.expira_em
    `).run(cacheKey, endpoint, JSON.stringify(payload), expiraEm);
  } catch {
    // Cache write error should never fail search
  }
}

async function fetchJsonWithRetry<T>(
  url: string,
  endpointName: string,
  timeoutMs = 12000,
  maxRetries = 2
): Promise<{ data: T | null; fromCache: boolean; error?: string }> {
  const cacheKey = crypto.createHash('sha256').update(url).digest('hex');
  const cached = getCache(cacheKey);
  if (cached !== null) {
    return { data: cached as T, fromCache: true };
  }

  let lastError = '';
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      // Pacing leve para evitar ECONNRESET por rajada no balanceador/WAF do PNCP
      const elapsed = Date.now() - lastLiveRequestAt;
      if (elapsed < 120) {
        await sleep(120 - elapsed);
      }
      lastLiveRequestAt = Date.now();

      const headers: Record<string, string> = {
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8',
        Referer: 'https://pncp.gov.br/app/editais',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      };
      if (pncpSessionCookie) {
        headers.Cookie = pncpSessionCookie;
      }

      const response = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const setCookieHeader = response.headers.get('set-cookie');
      if (setCookieHeader) {
        const cookiePair = setCookieHeader.split(';')[0]?.trim();
        if (cookiePair) {
          pncpSessionCookie = cookiePair;
        }
      }

      if (response.status === 204 || response.status === 404) {
        setCache(cacheKey, endpointName, null, 2);
        return { data: null, fromCache: false };
      }

      if (response.status === 429 || response.status >= 500) {
        lastError = `HTTP ${response.status} em ${endpointName}`;
        if (attempt < maxRetries) {
          await sleep(600 * Math.pow(2, attempt));
          continue;
        }
        return { data: null, fromCache: false, error: lastError };
      }

      if (!response.ok) {
        return {
          data: null,
          fromCache: false,
          error: `HTTP ${response.status} ao consultar ${endpointName}`,
        };
      }

      const json = (await response.json()) as T;
      setCache(cacheKey, endpointName, json, 6);
      return { data: json, fromCache: false };
    } catch (err) {
      const causeCode =
        err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object' && 'code' in err.cause
          ? String((err.cause as { code?: unknown }).code ?? '')
          : '';
      lastError =
        err instanceof Error
          ? `${err.message}${causeCode ? ` (${causeCode})` : ''}`
          : 'Erro de rede ao consultar PNCP';
      if (attempt < maxRetries) {
        await sleep(550 * Math.pow(2, attempt));
      }
    }
  }

  return { data: null, fromCache: false, error: lastError };
}

interface PncpContratacaoRaw {
  anoCompra: number;
  sequencialCompra: number;
  numeroCompra?: string;
  numeroControlePNCP?: string;
  processo?: string;
  objetoCompra?: string;
  modalidadeId?: number;
  modalidadeNome?: string;
  situacaoCompraNome?: string;
  dataPublicacaoPncp?: string;
  dataAtualizacao?: string;
  srp?: boolean;
  orgaoEntidade?: {
    cnpj?: string;
    razaoSocial?: string;
  };
  unidadeOrgao?: {
    ufSigla?: string;
    municipioNome?: string;
    nomeUnidade?: string;
  };
}

interface PncpContratacaoPage {
  data?: PncpContratacaoRaw[];
  totalPaginas?: number;
  totalRegistros?: number;
}

interface PncpSearchHitRaw {
  title?: string;
  description?: string;
  item_url?: string;
  document_type?: string;
  numero?: string;
  ano?: string | number;
  numero_sequencial?: string | number;
  numero_controle_pncp?: string;
  orgao_cnpj?: string;
  orgao_nome?: string;
  municipio_nome?: string;
  uf?: string;
  modalidade_licitacao_id?: string | number;
  modalidade_licitacao_nome?: string;
  situacao_nome?: string;
  data_publicacao_pncp?: string;
  data_atualizacao_pncp?: string;
  srp?: boolean;
  tem_ata_registro_preco?: boolean;
  tem_resultado?: boolean;
}

interface PncpSearchApiResponse {
  items?: PncpSearchHitRaw[];
  total?: number;
}

interface PncpItemRaw {
  numeroItem: number;
  descricao?: string;
  materialOuServico?: string;
  materialOuServicoNome?: string;
  valorUnitarioEstimado?: number;
  valorTotal?: number;
  quantidade?: number;
  unidadeMedida?: string;
  situacaoCompraItemNome?: string;
  temResultado?: boolean;
  catalogoCodigoItem?: string | number | null;
  informacaoComplementar?: string | null;
}

interface PncpResultadoRaw {
  numeroItem?: number;
  valorUnitarioHomologado?: number;
  valorTotalHomologado?: number;
  quantidadeHomologada?: number;
  situacaoCompraItemResultadoNome?: string;
  dataResultado?: string;
  nomeRazaoSocialFornecedor?: string;
  niFornecedor?: string;
}

interface PncpAtaRaw {
  numeroControlePNCPAta?: string;
  numeroAtaRegistroPreco?: string;
  anoAta?: number;
  dataAssinatura?: string;
  vigenciaInicio?: string;
  vigenciaFim?: string;
  objetoContratacao?: string;
  cnpjOrgao?: string;
  nomeOrgao?: string;
  uf?: string;
  municipio?: string;
}

export function isCandidateRelevantToPlan(
  plan: PncpSearchPlan,
  candidateText: string
): { relevant: boolean; score: number } {
  if (!candidateText || !candidateText.trim()) {
    return { relevant: false, score: 0 };
  }

  const normCand = normalizeText(candidateText);
  if (!normCand) {
    return { relevant: false, score: 0 };
  }

  // 1. Garante que o item pertence à mesma categoria/produto-âncora (palavra inteira, sem substring)
  if (plan.anchorTerms.length > 0) {
    const anchor = evaluateAnchorMatch(
      plan.anchorTerms,
      candidateText,
      plan.expectedIsAccessoryOrService
    );
    if (!anchor.matched) {
      return { relevant: false, score: 0 };
    }
    let secondaryHits = 0;
    for (const sec of plan.secondaryTerms) {
      if (hasWordToken(normCand, sec)) secondaryHits++;
    }
    return {
      relevant: true,
      score: anchor.matchedTerms.length * 10 + secondaryHits * 3,
    };
  }

  // 2. Fallback quando não há anchorTerms específicos: exige pelo menos 2 termos ou 1 termo longo por palavra inteira
  const tokens = plan.secondaryTerms;
  let hits = 0;
  for (const tk of tokens) {
    if (tk.length >= 3 && hasWordToken(normCand, tk)) {
      hits++;
    }
  }
  const minHits = tokens.length >= 2 ? 2 : 1;
  return {
    relevant: hits >= minHits,
    score: hits * 5,
  };
}

function objectRelevanceScore(plan: PncpSearchPlan, text: string): number {
  if (!text) return 0;
  const norm = normalizeText(text);
  let score = 0;
  for (const term of plan.anchorTerms) {
    if (hasWordToken(norm, term)) score += 10;
  }
  for (const sec of plan.secondaryTerms) {
    if (hasWordToken(norm, sec)) score += 2;
  }
  return score;
}

function parseSearchHitToContratacao(hit: PncpSearchHitRaw): PncpContratacaoRaw | null {
  let cnpj = (hit.orgao_cnpj ?? '').replace(/\D/g, '');
  let ano = Number(hit.ano);
  let seq = Number(hit.numero_sequencial);

  if ((!cnpj || !ano || !seq) && hit.item_url) {
    const m = hit.item_url.match(/\/compras\/(\d{14})\/(\d{4})\/(\d+)/);
    if (m) {
      cnpj = cnpj || m[1];
      ano = ano || Number(m[2]);
      seq = seq || Number(m[3]);
    }
  }

  if (!cnpj || !Number.isFinite(ano) || !Number.isFinite(seq) || ano <= 0 || seq <= 0) {
    return null;
  }

  return {
    anoCompra: ano,
    sequencialCompra: seq,
    numeroCompra: hit.numero ? String(hit.numero) : undefined,
    numeroControlePNCP: hit.numero_controle_pncp,
    objetoCompra: hit.description ?? hit.title ?? '',
    modalidadeId: hit.modalidade_licitacao_id ? Number(hit.modalidade_licitacao_id) : undefined,
    modalidadeNome: hit.modalidade_licitacao_nome,
    situacaoCompraNome: hit.situacao_nome,
    dataPublicacaoPncp: hit.data_publicacao_pncp,
    dataAtualizacao: hit.data_atualizacao_pncp,
    srp: Boolean(hit.srp || hit.tem_ata_registro_preco),
    orgaoEntidade: {
      cnpj,
      razaoSocial: hit.orgao_nome ?? 'Órgão Público',
    },
    unidadeOrgao: {
      ufSigla: hit.uf?.toUpperCase() ?? '',
      municipioNome: hit.municipio_nome ?? '',
    },
  };
}

export class PNCPService {
  /**
   * Busca textual oficial do PNCP (/api/search/) — filtra editais e atas pelo texto real do produto.
   */
  async searchDocumentosFullText(params: {
    query: string;
    tiposDocumento?: 'edital' | 'ata';
    ufs?: string[];
    modalidades?: number[];
    pagina?: number;
    tamPagina?: number;
  }): Promise<{
    rows: PncpContratacaoRaw[];
    total: number;
    error?: string;
    fromCache: boolean;
  }> {
    const qs = new URLSearchParams({
      q: params.query.trim(),
      tipos_documento: params.tiposDocumento ?? 'edital',
      pagina: String(params.pagina ?? 1),
      tam_pagina: String(params.tamPagina ?? 20),
    });

    if (params.ufs && params.ufs.length > 0) {
      for (const uf of params.ufs) {
        if (uf.trim()) qs.append('ufs', uf.trim().toUpperCase());
      }
    }

    if (params.modalidades && params.modalidades.length > 0) {
      for (const mod of params.modalidades) {
        if (Number.isFinite(mod) && mod > 0) {
          qs.append('modalidades', String(mod));
        }
      }
    }

    const url = `${SEARCH_BASE}/?${qs.toString()}`;
    const res = await fetchJsonWithRetry<PncpSearchApiResponse>(
      url,
      'api/search',
      12000,
      2
    );

    if (!res.data) {
      return {
        rows: [],
        total: 0,
        error: res.error,
        fromCache: res.fromCache,
      };
    }

    const rows: PncpContratacaoRaw[] = [];
    for (const hit of res.data.items ?? []) {
      const parsed = parseSearchHitToContratacao(hit);
      if (parsed) rows.push(parsed);
    }

    return {
      rows,
      total: Number(res.data.total ?? rows.length),
      error: res.error,
      fromCache: res.fromCache,
    };
  }

  async listContratacoesPublicacao(params: {
    dataInicial: string;
    dataFinal: string;
    modalidadeCodigo: number;
    uf?: string;
    pagina?: number;
    tamanhoPagina?: number;
  }): Promise<{ rows: PncpContratacaoRaw[]; error?: string; fromCache: boolean }> {
    const qs = new URLSearchParams({
      dataInicial: toPncpDate(params.dataInicial),
      dataFinal: toPncpDate(params.dataFinal),
      codigoModalidadeContratacao: String(params.modalidadeCodigo),
      pagina: String(params.pagina ?? 1),
      tamanhoPagina: String(params.tamanhoPagina ?? 25),
    });
    if (params.uf) {
      qs.set('uf', params.uf.toUpperCase());
    }
    const url = `${CONSULTA_BASE}/contratacoes/publicacao?${qs.toString()}`;
    const res = await fetchJsonWithRetry<PncpContratacaoPage>(
      url,
      'contratacoes/publicacao',
      12000,
      1
    );
    return {
      rows: res.data?.data ?? [],
      error: res.error,
      fromCache: res.fromCache,
    };
  }

  async listItensCompra(
    cnpj: string,
    ano: number,
    sequencial: number
  ): Promise<{ items: PncpItemRaw[]; fromCache: boolean; error?: string }> {
    const url = `${INTEGRACAO_BASE}/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens?pagina=1&tamanhoPagina=50`;
    const res = await fetchJsonWithRetry<PncpItemRaw[] | { data?: PncpItemRaw[] }>(
      url,
      'compras/itens',
      10000,
      1
    );
    if (!res.data) {
      return { items: [], fromCache: res.fromCache, error: res.error };
    }
    const items = Array.isArray(res.data) ? res.data : res.data.data ?? [];
    return { items, fromCache: res.fromCache, error: res.error };
  }

  async listResultadosItem(
    cnpj: string,
    ano: number,
    sequencial: number,
    numeroItem: number
  ): Promise<PncpResultadoRaw[]> {
    const url = `${INTEGRACAO_BASE}/orgaos/${cnpj}/compras/${ano}/${sequencial}/itens/${numeroItem}/resultados`;
    const res = await fetchJsonWithRetry<PncpResultadoRaw[] | { data?: PncpResultadoRaw[] }>(
      url,
      'itens/resultados',
      9000,
      1
    );
    if (!res.data) return [];
    return Array.isArray(res.data) ? res.data : res.data.data ?? [];
  }

  async listAtasCompra(
    cnpj: string,
    ano: number,
    sequencial: number
  ): Promise<PncpAtaRaw[]> {
    const url = `${INTEGRACAO_BASE}/orgaos/${cnpj}/compras/${ano}/${sequencial}/atas`;
    const res = await fetchJsonWithRetry<PncpAtaRaw[] | { data?: PncpAtaRaw[] }>(
      url,
      'compras/atas',
      9000,
      0
    );
    if (!res.data) return [];
    return Array.isArray(res.data) ? res.data : res.data.data ?? [];
  }

  async listContratosByPeriod(params: {
    dataInicial: string;
    dataFinal: string;
    cnpjOrgao?: string;
  }): Promise<{ contratos: Record<string, unknown>[]; error?: string }> {
    const qs = new URLSearchParams({
      dataInicial: toPncpDate(params.dataInicial),
      dataFinal: toPncpDate(params.dataFinal),
      pagina: '1',
      tamanhoPagina: '15',
    });
    if (params.cnpjOrgao) {
      qs.set('cnpjOrgao', params.cnpjOrgao.replace(/\D/g, ''));
    }
    const url = `${CONSULTA_BASE}/contratos?${qs.toString()}`;
    const res = await fetchJsonWithRetry<{ data?: Record<string, unknown>[] }>(
      url,
      'consulta/contratos',
      8000,
      0
    );
    return {
      contratos: res.data?.data ?? [],
      error: res.error,
    };
  }

  /**
   * Busca preços públicos reais no PNCP para um item específico usando a busca textual oficial
   * (/api/search/), priorizando Roraima e a Região Norte e aplicando filtragem estrita por item.
   */
  async searchPricesForItem(params: {
    keywords: string[];
    descricao?: string;
    especificacao?: string;
    searchParams: SearchParameters;
  }): Promise<PncpSearchOutcome> {
    const { keywords, descricao, especificacao, searchParams } = params;
    const avisos: string[] = [];
    const candidates: (PncpCandidateQuote & { _relScore?: number })[] = [];
    let anyCache = false;

    const plan = buildPncpSearchPlan(
      descricao || keywords.join(' '),
      especificacao || '',
      keywords
    );

    const modalidades =
      searchParams.modalidades.length > 0 ? searchParams.modalidades : [6, 8];

    const explicitUfs = searchParams.ufList.map((u) => u.toUpperCase()).filter(Boolean);
    const norteFocusUfs =
      explicitUfs.length > 0
        ? explicitUfs
        : searchParams.priorizarNorte
          ? ['RR', 'AM', 'PA', 'RO']
          : [];

    const seenCompras = new Set<string>();
    const comprasPool: PncpContratacaoRaw[] = [];
    let searchEndpointFailed = false;
    let searchEndpointSucceeded = false;

    const pushCompras = (rows: PncpContratacaoRaw[]) => {
      for (const c of rows) {
        const cnpj = c.orgaoEntidade?.cnpj?.replace(/\D/g, '');
        if (!cnpj) continue;
        if (
          searchParams.orgaoCnpj &&
          cnpj !== searchParams.orgaoCnpj.replace(/\D/g, '')
        ) {
          continue;
        }
        if (
          searchParams.municipio &&
          c.unidadeOrgao?.municipioNome &&
          !normalizeText(c.unidadeOrgao.municipioNome).includes(
            normalizeText(searchParams.municipio)
          )
        ) {
          continue;
        }
        const key = `${cnpj}-${c.anoCompra}-${c.sequencialCompra}`;
        if (!seenCompras.has(key)) {
          seenCompras.add(key);
          comprasPool.push(c);
        }
      }
    };

    const queryText = plan.primaryQuery || keywords.slice(0, 2).join(' ');

    if (queryText) {
      // 1A. Busca textual em Roraima / Região Norte (ou UFs selecionadas)
      if (norteFocusUfs.length > 0) {
        // Se RR está incluído sem outras UFs ou priorizando Norte, faz busca rápida focada em RR primeiro se houver muitos estados
        const resNorte = await this.searchDocumentosFullText({
          query: queryText,
          tiposDocumento: 'edital',
          ufs: norteFocusUfs,
          modalidades,
          pagina: 1,
          tamPagina: 20,
        });
        if (resNorte.fromCache) anyCache = true;
        if (resNorte.error) {
          searchEndpointFailed = true;
          avisos.push(`Busca textual PNCP (Norte): ${resNorte.error}`);
        } else {
          searchEndpointSucceeded = true;
          pushCompras(resNorte.rows);
        }
      }

      // 1B. Expande para busca nacional caso permitido e ainda tenhamos poucos editais regionais
      const shouldSearchNational =
        (explicitUfs.length === 0 && (searchParams.permitirNacional || !searchParams.priorizarNorte)) ||
        (searchParams.permitirNacional && comprasPool.length < 6);

      if (shouldSearchNational) {
        const resNac = await this.searchDocumentosFullText({
          query: queryText,
          tiposDocumento: 'edital',
          modalidades,
          pagina: 1,
          tamPagina: 25,
        });
        if (resNac.fromCache) anyCache = true;
        if (resNac.error) {
          searchEndpointFailed = true;
          avisos.push(`Busca textual PNCP (Nacional): ${resNac.error}`);
        } else {
          searchEndpointSucceeded = true;
          pushCompras(resNac.rows);
        }
      }

      // 1C. Tenta query alternativa se a principal trouxe poucos editais
      if (comprasPool.length < 5 && plan.fallbackQueries.length > 0) {
        const fbQuery = plan.fallbackQueries[0];
        const resFb = await this.searchDocumentosFullText({
          query: fbQuery,
          tiposDocumento: 'edital',
          ufs: explicitUfs.length > 0 && !searchParams.permitirNacional ? explicitUfs : undefined,
          modalidades,
          pagina: 1,
          tamPagina: 15,
        });
        if (resFb.fromCache) anyCache = true;
        if (!resFb.error) {
          searchEndpointSucceeded = true;
          pushCompras(resFb.rows);
        }
      }

      // 1D. Busca específica por Atas de Registro de Preço quando habilitada
      if (searchParams.incluirAtas && comprasPool.length < 18) {
        const resAtas = await this.searchDocumentosFullText({
          query: queryText,
          tiposDocumento: 'ata',
          ufs: explicitUfs.length > 0 && !searchParams.permitirNacional ? explicitUfs : undefined,
          pagina: 1,
          tamPagina: 12,
        });
        if (resAtas.fromCache) anyCache = true;
        if (!resAtas.error) {
          searchEndpointSucceeded = true;
          pushCompras(resAtas.rows);
        }
      }
    }

    // 2. Fallback degradado para /contratacoes/publicacao APENAS se o endpoint /api/search/ falhou totalmente
    if (!searchEndpointSucceeded && searchEndpointFailed && comprasPool.length === 0) {
      const targetUfs =
        norteFocusUfs.length > 0 ? norteFocusUfs.slice(0, 2) : [undefined];
      for (const uf of targetUfs) {
        for (const mod of modalidades.slice(0, 1)) {
          const { rows, error, fromCache } = await this.listContratacoesPublicacao({
            dataInicial: searchParams.dataInicial,
            dataFinal: searchParams.dataFinal,
            modalidadeCodigo: mod,
            uf,
            pagina: 1,
            tamanhoPagina: 25,
          });
          if (fromCache) anyCache = true;
          if (error) {
            avisos.push(`PNCP (${uf ?? 'Nacional'} / mod. ${mod}): ${error}`);
          } else {
            // No fallback sem busca textual, só aceita compras cujo objeto já mencione o produto-âncora
            pushCompras(
              rows.filter((r) => objectRelevanceScore(plan, r.objetoCompra ?? '') > 0)
            );
          }
        }
      }
    }

    // Filtro temporal inteligente: prioriza compras dentro da janela configurada;
    // só mantém registros recentes fora da janela (até 18 meses) se não houver suficientes dentro dela.
    const inDateWindow = (c: PncpContratacaoRaw): boolean => {
      const d = (c.dataPublicacaoPncp ?? '').slice(0, 10);
      if (!d) return true;
      if (searchParams.dataInicial && d < searchParams.dataInicial) return false;
      if (searchParams.dataFinal && d > searchParams.dataFinal) return false;
      return true;
    };

    const withinWindow = comprasPool.filter(inDateWindow);
    const filteredPool =
      withinWindow.length >= 3
        ? withinWindow
        : comprasPool.filter((c) => {
            const d = (c.dataPublicacaoPncp ?? '').slice(0, 10);
            if (!d) return true;
            // Limite máximo de 18 meses para evitar preços defasados
            const refDate = searchParams.dataFinal ? new Date(searchParams.dataFinal) : new Date();
            const minAllowed = new Date(refDate.getTime() - 548 * 24 * 3600 * 1000)
              .toISOString()
              .slice(0, 10);
            return d >= minAllowed && (!searchParams.dataFinal || d <= searchParams.dataFinal);
          });

    if (withinWindow.length < 3 && filteredPool.length > withinWindow.length) {
      avisos.push(
        'Poucos registros encontrados exatamente no período informado; busca textual ampliada para até 18 meses para manter aderência técnica.'
      );
    }

    // Ordena compras colocando primeiro Roraima/Norte, objetos com termo-âncora explícito e editais mais recentes
    filteredPool.sort((a, b) => {
      const ufA = (a.unidadeOrgao?.ufSigla ?? '').toUpperCase();
      const ufB = (b.unidadeOrgao?.ufSigla ?? '').toUpperCase();
      const scoreA =
        objectRelevanceScore(plan, a.objetoCompra ?? '') * 4 +
        (ufA === 'RR' ? 20 : NORTE_UFS.includes(ufA) ? 10 : 0) +
        (inDateWindow(a) ? 6 : 0) +
        (a.srp ? 2 : 0);
      const scoreB =
        objectRelevanceScore(plan, b.objetoCompra ?? '') * 4 +
        (ufB === 'RR' ? 20 : NORTE_UFS.includes(ufB) ? 10 : 0) +
        (inDateWindow(b) ? 6 : 0) +
        (b.srp ? 2 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (b.dataPublicacaoPncp ?? '').localeCompare(a.dataPublicacaoPncp ?? '');
    });

    const comprasToInspect = filteredPool.slice(0, 16);
    const seenQuoteKeys = new Set<string>();

    // 3. Para cada contratação encontrada pela busca textual, inspeciona os itens reais e aplica filtro estrito por item
    for (const compra of comprasToInspect) {
      if (candidates.length >= searchParams.maxResultadosPorItem) break;
      const cnpj = compra.orgaoEntidade?.cnpj;
      if (!cnpj) continue;

      const { items, fromCache } = await this.listItensCompra(
        cnpj,
        compra.anoCompra,
        compra.sequencialCompra
      );
      if (fromCache) anyCache = true;

      let atasForCompra: PncpAtaRaw[] | null = null;

      for (const item of items) {
        if (candidates.length >= searchParams.maxResultadosPorItem) break;
        const desc = `${item.descricao ?? ''} ${item.informacaoComplementar ?? ''}`.trim();
        if (!desc) continue;

        // Filtro por categoria Material/Serviço
        if (searchParams.categoria === 'material' && item.materialOuServico === 'S') continue;
        if (searchParams.categoria === 'servico' && item.materialOuServico === 'M') continue;

        // Filtro por CATMAT/CATSER se informado
        if (
          searchParams.catmatCatser &&
          String(item.catalogoCodigoItem ?? '') !== searchParams.catmatCatser.trim()
        ) {
          continue;
        }

        // Filtro estrito de relevância do item (palavra inteira + produto-âncora + bloqueio de acessório/serviço)
        const itemRel = isCandidateRelevantToPlan(plan, desc);
        if (!itemRel.relevant) continue;

        if (atasForCompra === null) {
          atasForCompra =
            searchParams.incluirAtas && compra.srp
              ? await this.listAtasCompra(cnpj, compra.anoCompra, compra.sequencialCompra)
              : [];
        }

        const baseUrlEdital = `https://pncp.gov.br/app/editais/${cnpj}/${compra.anoCompra}/${compra.sequencialCompra}`;
        const common = {
          orgaoNome: compra.orgaoEntidade?.razaoSocial ?? 'Órgão Público',
          orgaoCnpj: cnpj,
          uf: compra.unidadeOrgao?.ufSigla ?? '',
          municipio: compra.unidadeOrgao?.municipioNome ?? '',
          numeroProcesso: compra.processo ?? compra.numeroControlePNCP ?? '',
          numeroEdital: compra.numeroCompra
            ? `${compra.numeroCompra}/${compra.anoCompra}`
            : null,
          numeroItemPncp: String(item.numeroItem),
          descricaoPncp: desc,
          unidadeFornecimento: item.unidadeMedida ?? 'UN',
          dataContratacao: (compra.dataPublicacaoPncp ?? '').slice(0, 10),
          modalidade: compra.modalidadeNome ?? `Modalidade ${compra.modalidadeId ?? ''}`,
          situacaoContratacao:
            item.situacaoCompraItemNome ?? compra.situacaoCompraNome ?? 'Publicado',
          linkPncp: baseUrlEdital,
          catalogoCodigoItem: item.catalogoCodigoItem ? String(item.catalogoCodigoItem) : null,
          materialOuServico: item.materialOuServico ?? null,
        };

        // Busca resultado homologado/adjudicado/ata quando existir resultado
        let addedRealResult = false;
        if (item.temResultado) {
          const resultados = await this.listResultadosItem(
            cnpj,
            compra.anoCompra,
            compra.sequencialCompra,
            item.numeroItem
          );
          for (const r of resultados) {
            const unitVal = Number(r.valorUnitarioHomologado);
            if (!Number.isFinite(unitVal) || unitVal <= 0) continue;

            const sitLower = (r.situacaoCompraItemResultadoNome ?? '').toLowerCase();
            let tipoPreco: PriceType = 'homologado';
            if (atasForCompra.length > 0) {
              tipoPreco = 'registrado_ata';
            } else if (sitLower.includes('adjudic')) {
              tipoPreco = 'adjudicado';
            }

            const qKey = `${cnpj}-${compra.anoCompra}-${compra.sequencialCompra}-${item.numeroItem}-${tipoPreco}-${unitVal}`;
            if (seenQuoteKeys.has(qKey)) continue;
            seenQuoteKeys.add(qKey);

            candidates.push({
              ...common,
              quantidade: r.quantidadeHomologada ?? item.quantidade ?? null,
              valorUnitario: unitVal,
              valorTotal: r.valorTotalHomologado ?? item.valorTotal ?? null,
              dataContratacao: (r.dataResultado ?? common.dataContratacao).slice(0, 10),
              tipoPreco,
              fonteEndpoint:
                tipoPreco === 'registrado_ata'
                  ? `/orgaos/${cnpj}/compras/${compra.anoCompra}/${compra.sequencialCompra}/atas`
                  : `/orgaos/${cnpj}/compras/${compra.anoCompra}/${compra.sequencialCompra}/itens/${item.numeroItem}/resultados`,
              _relScore: itemRel.score,
            });
            addedRealResult = true;
          }
        }

        // Caso não haja resultado homologado ainda, registra explicitamente como Preço Estimado
        if (!addedRealResult && item.valorUnitarioEstimado && item.valorUnitarioEstimado > 0) {
          const qKey = `${cnpj}-${compra.anoCompra}-${compra.sequencialCompra}-${item.numeroItem}-estimado`;
          if (!seenQuoteKeys.has(qKey)) {
            seenQuoteKeys.add(qKey);
            candidates.push({
              ...common,
              quantidade: item.quantidade ?? null,
              valorUnitario: Number(item.valorUnitarioEstimado),
              valorTotal: item.valorTotal ?? null,
              tipoPreco: 'estimado',
              fonteEndpoint: `/orgaos/${cnpj}/compras/${compra.anoCompra}/${compra.sequencialCompra}/itens`,
              _relScore: itemRel.score,
            });
          }
        }
      }
    }

    // 4. Consulta complementar de contratos quando solicitada (com filtro estrito do plano!)
    if (searchParams.incluirContratos && candidates.length < searchParams.maxResultadosPorItem) {
      const { contratos, error } = await this.listContratosByPeriod({
        dataInicial: searchParams.dataInicial,
        dataFinal: searchParams.dataFinal,
        cnpjOrgao: searchParams.orgaoCnpj || undefined,
      });
      if (error) {
        avisos.push(`Consulta de contratos PNCP indisponível ou lenta no momento (${error}).`);
      } else {
        for (const ct of contratos) {
          const obj = String(ct.objetoContrato ?? '');
          const ctRel = isCandidateRelevantToPlan(plan, obj);
          if (!ctRel.relevant) continue;
          const valorUnit = Number(ct.valorInicial ?? ct.valorGlobal ?? 0);
          if (!Number.isFinite(valorUnit) || valorUnit <= 0) continue;
          const orgao = (ct.orgaoEntidade as { cnpj?: string; razaoSocial?: string } | undefined) ?? {};
          const unid = (ct.unidadeOrgao as { ufSigla?: string; municipioNome?: string } | undefined) ?? {};
          const numCtrl = String(ct.numeroControlePNCP ?? '');

          candidates.push({
            orgaoNome: orgao.razaoSocial ?? 'Órgão Contratante',
            orgaoCnpj: orgao.cnpj ?? '',
            uf: unid.ufSigla ?? '',
            municipio: unid.municipioNome ?? '',
            numeroProcesso: String(ct.processo ?? numCtrl),
            numeroEdital: ct.numeroContratoEmpenho ? `Contrato ${ct.numeroContratoEmpenho}` : null,
            numeroItemPncp: '1',
            descricaoPncp: obj,
            quantidade: 1,
            unidadeFornecimento: 'UN',
            valorUnitario: valorUnit,
            valorTotal: valorUnit,
            dataContratacao: String(ct.dataAssinatura ?? ct.dataPublicacaoPncp ?? '').slice(0, 10),
            modalidade: String((ct.tipoContrato as { nome?: string } | undefined)?.nome ?? 'Contrato'),
            situacaoContratacao: 'Contratado',
            tipoPreco: 'contratado',
            fonteEndpoint: '/consulta/v1/contratos',
            linkPncp: numCtrl
              ? `https://pncp.gov.br/app/contratos/${numCtrl}`
              : 'https://pncp.gov.br/app/contratos',
            catalogoCodigoItem: null,
            materialOuServico: null,
            _relScore: ctRel.score,
          });
        }
      }
    }

    // Ordena resultados finais: Região Norte + preço real (ata/homologado/adjudicado) + maior aderência
    const priceWeight: Record<PriceType, number> = {
      registrado_ata: 5,
      homologado: 4,
      adjudicado: 3,
      contratado: 3,
      efetivamente_contratado: 5,
      sitio_eletronico: 2,
      estimado: 1,
    };

    candidates.sort((a, b) => {
      const ufA = a.uf.toUpperCase();
      const ufB = b.uf.toUpperCase();
      const rankA =
        (a._relScore ?? 0) * 2 +
        priceWeight[a.tipoPreco] * 4 +
        (ufA === 'RR' ? 12 : NORTE_UFS.includes(ufA) ? 6 : 0);
      const rankB =
        (b._relScore ?? 0) * 2 +
        priceWeight[b.tipoPreco] * 4 +
        (ufB === 'RR' ? 12 : NORTE_UFS.includes(ufB) ? 6 : 0);
      return rankB - rankA;
    });

    const cleaned = candidates
      .slice(0, searchParams.maxResultadosPorItem)
      .map(({ _relScore: _unused, ...rest }) => rest);

    if (cleaned.length === 0 && avisos.length === 0) {
      avisos.push(
        `Nenhum item compatível com "${plan.primaryQuery || keywords.join(' ')}" encontrado nos parâmetros atuais do PNCP.`
      );
    }

    return {
      candidates: cleaned,
      avisos,
      consultedFromCache: anyCache,
    };
  }
}
