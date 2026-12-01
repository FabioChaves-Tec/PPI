import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { getDb } from '../db/database.ts';
import type { ExtractedSpecs } from '../../src/shared/types.ts';
import {
  buildPncpSearchPlan,
  normalizeText,
  type PncpSearchPlan,
} from './comparisonEngine.ts';
import {
  isCandidateRelevantToPlan,
  type PncpCandidateQuote,
} from './pncpService.ts';

let geminiWebClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!geminiWebClient) {
    geminiWebClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiWebClient;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseBrazilianPrice(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  if (!raw) return null;
  const cleaned = String(raw)
    .replace(/R\$\s*/gi, '')
    .replace(/\s+/g, '')
    .trim();
  // Formato brasileiro 5.578,20 ou 34,90
  if (/^\d{1,3}(\.\d{3})*,\d{2}$/.test(cleaned) || /^\d+,\d{2}$/.test(cleaned)) {
    const val = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  // Formato americano 5578.20
  const num = Number(cleaned.replace(/,/g, ''));
  return Number.isFinite(num) && num > 0 ? num : null;
}

function getWebCache(key: string): PncpCandidateQuote[] | null {
  try {
    const db = getDb();
    const row = db
      .prepare(`SELECT payload_json, expira_em FROM pncp_cache WHERE cache_key = ?`)
      .get(key) as { payload_json: string; expira_em: string } | undefined;
    if (!row) return null;
    if (new Date(row.expira_em).getTime() < Date.now()) {
      db.prepare(`DELETE FROM pncp_cache WHERE cache_key = ?`).run(key);
      return null;
    }
    return JSON.parse(row.payload_json) as PncpCandidateQuote[];
  } catch {
    return null;
  }
}

function setWebCache(key: string, endpoint: string, payload: PncpCandidateQuote[]): void {
  try {
    const db = getDb();
    const expiraEm = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
    db.prepare(`
      INSERT INTO pncp_cache (cache_key, endpoint, payload_json, expira_em)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        payload_json = excluded.payload_json,
        expira_em = excluded.expira_em
    `).run(key, endpoint, JSON.stringify(payload), expiraEm);
  } catch {
    // Cache write error should never fail search
  }
}

export function buildRetailSearchQueries(
  descricao: string,
  especificacao: string,
  specs?: ExtractedSpecs | null
): { queries: string[]; plan: PncpSearchPlan } {
  const plan = buildPncpSearchPlan(descricao, especificacao, specs?.palavrasChaveBusca ?? []);
  const normFull = normalizeText(`${descricao} ${especificacao}`);
  const attrs = specs?.atributosObrigatorios ?? {};

  const queryPartsSpecific: string[] = [];
  if (plan.primaryQuery) queryPartsSpecific.push(plan.primaryQuery);

  // Adiciona atributos técnicos fortes que ajudam a encontrar exatamente o produto em e-commerce
  if (attrs.processador) {
    queryPartsSpecific.push(String(attrs.processador).toLowerCase());
  }
  if (attrs.memoria_ram_gb) {
    queryPartsSpecific.push(`${attrs.memoria_ram_gb}gb`);
  }
  if (attrs.armazenamento_ssd_gb) {
    const gb = Number(attrs.armazenamento_ssd_gb);
    queryPartsSpecific.push(gb >= 1024 ? `${Math.round(gb / 1024)}tb ssd` : `${gb}gb ssd`);
  }
  if (attrs.capacidade_btu) {
    queryPartsSpecific.push(`${attrs.capacidade_btu} btu`);
  }
  if (attrs.formato) {
    queryPartsSpecific.push(String(attrs.formato).toLowerCase());
  }

  // Extrai marca/modelo se citado na especificação (ex: "Dell Pro Max Tower T2")
  const modelMatch = normFull.match(
    /\b(dell|lenovo|hp|asus|acer|apple|samsung|lg|epson|brother|cisco|mikrotik|ubiquiti|intelbras|apc|sms|makita|bosch|dewalt)\s+([a-z0-9-]{2,15}(?:\s+[a-z0-9-]{1,12}){0,2})/
  );
  const specificBrandQuery = modelMatch
    ? `${plan.primaryQuery} ${modelMatch[1]} ${modelMatch[2]}`.trim()
    : '';

  const mediumQueryParts = [
    plan.primaryQuery,
    attrs.memoria_ram_gb ? `${attrs.memoria_ram_gb}gb` : '',
    attrs.capacidade_btu ? `${attrs.capacidade_btu} btu` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const candidates = [
    specificBrandQuery,
    queryPartsSpecific.join(' ').trim(),
    mediumQueryParts,
    plan.primaryQuery,
    ...plan.fallbackQueries,
  ]
    .map((q) => q.replace(/\s+/g, ' ').trim())
    .filter((q) => q.length >= 3);

  return {
    queries: Array.from(new Set(candidates)).slice(0, 4),
    plan,
  };
}

interface KabumProductRaw {
  id?: string | number;
  attributes?: {
    title?: string;
    price?: number;
    price_with_discount?: number;
    friendly_name?: string;
    available?: boolean;
  };
}

async function searchKabumRetail(
  query: string,
  plan: PncpSearchPlan,
  todayIso: string
): Promise<PncpCandidateQuote[]> {
  const url = `https://servicespub.prod.api.aws.grupokabum.com.br/catalog/v2/products?query=${encodeURIComponent(
    query
  )}&page_number=1&page_size=12`;

  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return [];
  const json = (await res.json()) as { data?: KabumProductRaw[] };
  const results: PncpCandidateQuote[] = [];

  for (const prod of json.data ?? []) {
    const attrs = prod.attributes;
    if (!attrs?.title) continue;
    const title = decodeHtmlEntities(attrs.title);
    const price = parseBrazilianPrice(attrs.price_with_discount ?? attrs.price);
    if (!price) continue;

    // Filtro estrito para evitar peças/acessórios (ex: "Placa mãe para workstation")
    const rel = isCandidateRelevantToPlan(plan, title);
    if (!rel.relevant) continue;

    const prodUrl = attrs.friendly_name && prod.id
      ? `https://www.kabum.com.br/produto/${prod.id}/${attrs.friendly_name}`
      : `https://www.kabum.com.br/busca/${encodeURIComponent(query)}`;

    results.push({
      orgaoNome: 'KaBuM! (Comércio Eletrônico)',
      orgaoCnpj: 'Sítio Eletrônico',
      uf: 'BR',
      municipio: 'Comércio Eletrônico',
      numeroProcesso: `WEB-KABUM-${prod.id ?? '0'}`,
      numeroEdital: 'Pesquisa de Mercado Web',
      numeroItemPncp: String(prod.id ?? '1'),
      descricaoPncp: title,
      quantidade: 1,
      unidadeFornecimento: 'UN',
      valorUnitario: price,
      valorTotal: price,
      dataContratacao: todayIso,
      modalidade: 'Sítio Eletrônico (IN 65/2021, Art. 5º, III)',
      situacaoContratacao: attrs.available === false ? 'Consulta catálogo online' : 'Disponível para venda',
      tipoPreco: 'sitio_eletronico',
      fonteEndpoint: 'kabum.com.br',
      linkPncp: prodUrl,
      catalogoCodigoItem: null,
      materialOuServico: 'M',
    });
  }

  return results;
}

const KNOWN_RETAILERS = [
  'Amazon',
  'Mercado Livre',
  'Magazine Luiza',
  'Magalu',
  'Kabum',
  'KaBuM',
  'Casas Bahia',
  'Extra',
  'Ponto',
  'Carrefour',
  'Fast Shop',
  'Kalunga',
  'Dell',
  'Lenovo',
  'Pichau',
  'Terabyte',
  'Girafa',
  'Webcontinental',
];

async function searchZoomRetail(
  query: string,
  plan: PncpSearchPlan,
  todayIso: string
): Promise<PncpCandidateQuote[]> {
  const url = `https://www.zoom.com.br/search?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: {
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    signal: AbortSignal.timeout(9000),
  });

  if (!res.ok) return [];
  const html = await res.text();
  const blocks = html.split('data-testid="product-card"').slice(1, 14);
  const results: PncpCandidateQuote[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const snippet = blocks[i].slice(0, 4000);
    const rawName =
      snippet.match(/data-testid="product-card::name"[^>]*>([^<]+)</)?.[1] ??
      snippet.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1]?.replace(/<[^>]+>/g, ' ');
    const rawPrice =
      snippet.match(/data-testid="product-card::price"[^>]*>([^<]+)</)?.[1] ??
      snippet.match(/R\$\s*[\d.]+,\d{2}/)?.[0];
    const rawHref = snippet.match(/href="([^"]+)"/)?.[1];

    if (!rawName || !rawPrice || !rawHref) continue;

    const title = decodeHtmlEntities(rawName);
    const price = parseBrazilianPrice(rawPrice);
    if (!price) continue;

    // Rejeita placas/acessórios quando se pesquisa equipamento principal
    const rel = isCandidateRelevantToPlan(plan, title);
    if (!rel.relevant) continue;

    const cleanText = decodeHtmlEntities(snippet.replace(/<[^>]+>/g, ' '));
    const storeFound = KNOWN_RETAILERS.find((r) =>
      new RegExp(`\\b${r}\\b`, 'i').test(cleanText)
    );

    const decodedHref = decodeHtmlEntities(rawHref);
    const fullUrl = decodedHref.startsWith('http')
      ? decodedHref
      : `https://www.zoom.com.br${decodedHref.startsWith('/') ? '' : '/'}${decodedHref}`;

    results.push({
      orgaoNome: storeFound ? `${storeFound} (via Zoom)` : 'Zoom Comparador (Varejo Nacional)',
      orgaoCnpj: 'Sítio Eletrônico',
      uf: 'BR',
      municipio: 'Comércio Eletrônico',
      numeroProcesso: `WEB-ZOOM-${i + 1}`,
      numeroEdital: 'Pesquisa de Mercado Web',
      numeroItemPncp: String(i + 1),
      descricaoPncp: title,
      quantidade: 1,
      unidadeFornecimento: 'UN',
      valorUnitario: price,
      valorTotal: price,
      dataContratacao: todayIso,
      modalidade: 'Sítio Eletrônico (IN 65/2021, Art. 5º, III)',
      situacaoContratacao: 'Oferta pública em varejo online',
      tipoPreco: 'sitio_eletronico',
      fonteEndpoint: 'zoom.com.br',
      linkPncp: fullUrl,
      catalogoCodigoItem: null,
      materialOuServico: 'M',
    });
  }

  return results;
}

async function searchGeminiGoogleGrounding(
  descricao: string,
  especificacao: string,
  plan: PncpSearchPlan,
  todayIso: string
): Promise<PncpCandidateQuote[]> {
  const ai = getGeminiClient();
  if (!ai) return [];

  try {
    const prompt = `Pesquise em sites de venda de produtos do Brasil (Mercado Livre, Amazon Brasil, Magazine Luiza, KaBuM, Kalunga, Dell Brasil, Leroy Merlin, Casas Bahia, etc.) ofertas reais e atuais em Reais (BRL) compatíveis com a descrição abaixo:

Produto: ${descricao}
Especificações técnicas: ${especificacao || 'Conforme descrição'}

Retorne APENAS um JSON array válido (sem texto extra antes ou depois) com até 5 ofertas reais encontradas na busca, no formato:
[{"loja":"Nome da Loja","titulo":"Título exato do anúncio","precoUnitarioBRL":1234.56,"url":"https://..."}]
Não invente preços nem URLs. Inclua apenas ofertas reais com preço em R$ encontrado nos resultados.`;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });

    const rawText = (response.text ?? '').trim();
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return [];

    const parsed = JSON.parse(jsonMatch[0]) as Array<{
      loja?: string;
      titulo?: string;
      precoUnitarioBRL?: number | string;
      url?: string;
    }>;

    const groundingChunks =
      response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
    const groundedUrls = groundingChunks
      .map((c) => c.web?.uri)
      .filter((u): u is string => typeof u === 'string' && u.startsWith('http'));

    const results: PncpCandidateQuote[] = [];
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!item?.titulo) continue;
      const price = parseBrazilianPrice(item.precoUnitarioBRL);
      if (!price) continue;

      const rel = isCandidateRelevantToPlan(plan, item.titulo);
      if (!rel.relevant) continue;

      const candidateUrl =
        item.url && item.url.startsWith('http')
          ? item.url
          : groundedUrls[i] ?? groundedUrls[0] ?? '';

      // Exige URL real obtida na busca para manter rastreabilidade legal (IN 65/2021)
      if (!candidateUrl.startsWith('http')) continue;

      let hostname = 'busca-web';
      try {
        hostname = new URL(candidateUrl).hostname.replace(/^www\./, '');
      } catch {
        continue;
      }

      results.push({
        orgaoNome: `${item.loja?.trim() || hostname} (Busca Web)`,
        orgaoCnpj: 'Sítio Eletrônico',
        uf: 'BR',
        municipio: 'Comércio Eletrônico',
        numeroProcesso: `WEB-GSEARCH-${i + 1}`,
        numeroEdital: 'Pesquisa de Mercado Web',
        numeroItemPncp: String(i + 1),
        descricaoPncp: item.titulo.trim(),
        quantidade: 1,
        unidadeFornecimento: 'UN',
        valorUnitario: price,
        valorTotal: price,
        dataContratacao: todayIso,
        modalidade: 'Sítio Eletrônico (IN 65/2021, Art. 5º, III)',
        situacaoContratacao: 'Oferta localizada via Google Search',
        tipoPreco: 'sitio_eletronico',
        fonteEndpoint: hostname,
        linkPncp: candidateUrl,
        catalogoCodigoItem: null,
        materialOuServico: 'M',
      });
    }

    return results;
  } catch {
    return [];
  }
}

export interface WebMarketOutcome {
  candidates: PncpCandidateQuote[];
  avisos: string[];
  consultedFromCache: boolean;
}

export class WebMarketService {
  async searchRetailPrices(params: {
    descricao: string;
    especificacao?: string;
    specs?: ExtractedSpecs | null;
    maxResultados?: number;
  }): Promise<WebMarketOutcome> {
    const { descricao, especificacao = '', specs, maxResultados = 10 } = params;
    const { queries, plan } = buildRetailSearchQueries(descricao, especificacao, specs);
    const todayIso = new Date().toISOString().slice(0, 10);

    const cacheKey = crypto
      .createHash('sha256')
      .update(`webmarket:${queries[0] ?? descricao}:${plan.anchorTerms.join(',')}`)
      .digest('hex');

    const cached = getWebCache(cacheKey);
    if (cached) {
      return {
        candidates: cached.slice(0, maxResultados),
        avisos: [],
        consultedFromCache: true,
      };
    }

    const avisos: string[] = [];
    const collected: PncpCandidateQuote[] = [];
    const seen = new Set<string>();

    const addUnique = (items: PncpCandidateQuote[]) => {
      for (const it of items) {
        const key = `${normalizeText(it.descricaoPncp).slice(0, 60)}-${Math.round(it.valorUnitario)}`;
        if (!seen.has(key)) {
          seen.add(key);
          collected.push(it);
        }
      }
    };

    // 1. Tenta busca com especificações detalhadas primeiro e amplia progressivamente se precisar
    for (const q of queries) {
      if (collected.length >= maxResultados) break;
      const [kabumRes, zoomRes] = await Promise.allSettled([
        searchKabumRetail(q, plan, todayIso),
        searchZoomRetail(q, plan, todayIso),
      ]);

      if (zoomRes.status === 'fulfilled') addUnique(zoomRes.value);
      if (kabumRes.status === 'fulfilled') addUnique(kabumRes.value);

      if (collected.length >= 4) break;
    }

    // 2. Complementa com Google Search Grounding (Gemini) quando GEMINI_API_KEY estiver configurada
    if (collected.length < maxResultados) {
      const geminiResults = await searchGeminiGoogleGrounding(
        descricao,
        especificacao,
        plan,
        todayIso
      );
      addUnique(geminiResults);
    }

    const finalResults = collected.slice(0, maxResultados);
    if (finalResults.length > 0) {
      setWebCache(cacheKey, 'webmarket', finalResults);
    } else {
      avisos.push(
        `Nenhuma oferta compatível encontrada nos sítios eletrônicos consultados para "${queries[0] ?? descricao}".`
      );
    }

    return {
      candidates: finalResults,
      avisos,
      consultedFromCache: false,
    };
  }
}
