import { GoogleGenAI, Type } from '@google/genai';
import type { CompatibilityClass, ExtractedSpecs } from '../../src/shared/types.ts';

let geminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiClient;
}

const STOPWORDS = new Set([
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'ou',
  'com',
  'sem',
  'para',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'por',
  'a',
  'o',
  'as',
  'os',
  'um',
  'uma',
  'uns',
  'umas',
  'ao',
  'aos',
  'a',
  'tipo',
  'modelo',
  'minimo',
  'minima',
  'aproximadamente',
  'caracteristicas',
  'especificacao',
  'especificacoes',
  'conforme',
  'edital',
  'termo',
  'referencia',
]);

const GENERIC_SEARCH_FILLER = new Set([
  ...STOPWORDS,
  'aquisicao',
  'contratacao',
  'fornecimento',
  'registro',
  'precos',
  'preco',
  'empresa',
  'especializada',
  'prestacao',
  'servicos',
  'servico',
  'material',
  'materiais',
  'equipamento',
  'equipamentos',
  'produto',
  'produtos',
  'item',
  'itens',
  'seguintes',
  'tecnicas',
  'tecnico',
  'tecnica',
  'padrao',
  'nacional',
  'formato',
  'corporativo',
  'corporativa',
  'administrativo',
  'administrativa',
  'compacto',
  'compacta',
  'fabricante',
  'marca',
  'garantia',
  'suporte',
  'atendimento',
  'local',
  'original',
  'fabrica',
  'licenciamento',
  'integrada',
  'integrado',
  'principal',
  'principais',
  'compatibilidade',
  'compativel',
  'capacidade',
  'velocidade',
  'frequencia',
  'nucleos',
  'nucleo',
  'ate',
  'geracao',
  'novo',
  'nova',
  'novos',
  'novas',
  'bom',
  'boa',
  'alta',
  'alto',
  'qualidade',
  'similar',
  'equivalente',
  'superior',
  'melhor',
  'uso',
  'destinado',
  'destinada',
  'atender',
  'demanda',
  'setores',
  'setor',
  'descrito',
  'tabela',
  'anexo',
  'lote',
  'grupo',
  'eventual',
  'futura',
  'futuro',
  'parcelada',
  'sistema',
  'operacional',
  'memoria',
  'armazenamento',
  'conectividade',
  'portas',
  'porta',
  'camera',
  'perifericos',
  'energia',
  'sustentabilidade',
  'alimentacao',
  'unidade',
  'medida',
  'valor',
  'total',
  'unitario',
  'pro',
  'plus',
  'max',
  'tower',
  'small',
  'form',
  'factor',
  'sff',
  'oem',
  'ips',
  'fhd',
  'uhd',
  'gen',
  'gen4',
  'ghz',
  'mhz',
  'nits',
  'gb',
  'tb',
  'mb',
  'ddr5',
  'ddr4',
  'ddr3',
  'usb',
  'hdmi',
  'rj45',
  'ethernet',
  'gigabit',
  'wifi',
  'bluetooth',
  'wireless',
  'antirreflexo',
  'deteccao',
  'presenca',
  'obturador',
  'privacidade',
  'dedicados',
  'correcao',
  'erros',
  'ecc',
  'nvme',
  'pcie',
  'ssd',
  'hdd',
  'intel',
  'core',
  'ultra',
  'amd',
  'ryzen',
  'dell',
  'lenovo',
  'hp',
  'asus',
  'acer',
  'samsung',
  'lg',
  'nvidia',
  'rtx',
  'windows',
  '11',
  '10',
  'bit',
  '64',
  'bits',
  'on',
  'site',
  'onsite',
  'frontal',
  'traseira',
  'cabo',
  'displayport',
  'thunderbolt',
  'star',
  'energy',
  'eficiencia',
  'c13',
  '250',
]);

const ACCESSORY_OR_SERVICE_PREFIXES = [
  'capa',
  'mochila',
  'maleta',
  'bolsa',
  'suporte',
  'base',
  'apoio',
  'carregador',
  'fonte',
  'bateria',
  'pelicula',
  'cabo',
  'adaptador',
  'teclado',
  'mouse',
  'toner',
  'cartucho',
  'cilindro',
  'peca',
  'pecas',
  'servico',
  'servicos',
  'prestacao',
  'manutencao',
  'reparo',
  'conserto',
  'instalacao',
  'locacao',
  'aluguel',
  'limpeza',
  'higienizacao',
  'assistencia',
  'recarga',
  'adesivo',
  'etiqueta',
  'lacre',
];

const PRODUCT_SYNONYMS: Record<string, string[]> = {
  notebook: ['notebook', 'laptop'],
  laptop: ['laptop', 'notebook'],
  pc: ['computador', 'microcomputador', 'desktop'],
  computador: ['computador', 'microcomputador', 'desktop'],
  microcomputador: ['microcomputador', 'computador', 'desktop'],
  desktop: ['desktop', 'microcomputador', 'computador'],
  workstation: ['workstation', 'estacao de trabalho'],
  servidor: ['servidor'],
  monitor: ['monitor'],
  impressora: ['impressora', 'multifuncional'],
  multifuncional: ['multifuncional', 'impressora'],
  scanner: ['scanner'],
  switch: ['switch', 'comutador'],
  roteador: ['roteador'],
  nobreak: ['nobreak', 'no-break', 'ups'],
  projetor: ['projetor', 'datashow'],
  tablet: ['tablet'],
  cadeira: ['cadeira', 'poltrona'],
  mesa: ['mesa', 'estacao'],
  armario: ['armario'],
  papel: ['papel', 'sulfite'],
  licenca: ['licenca', 'software', 'assinatura', 'subscricao'],
};

export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/(\d+)\s*(gb|tb|mb|ghz|mhz|kg|ml|mm|cm|btu|btus|va|kva|w|v|pol)\b/gi, '$1 $2')
    .replace(/[^a-z0-9\s./"-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasWordToken(normalizedText: string, tokenOrPhrase: string): boolean {
  const clean = normalizeText(tokenOrPhrase);
  if (!clean) return false;
  if (clean.includes(' ')) {
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(clean)}(?:$|[^a-z0-9])`);
    return pattern.test(normalizedText);
  }
  const stem = clean.length >= 5 && clean.endsWith('s') ? clean.slice(0, -1) : clean;
  const pattern = new RegExp(
    `(?:^|[^a-z0-9])(${escapeRegex(clean)}|${escapeRegex(stem)}(?:s|es)?)(?:$|[^a-z0-9])`
  );
  return pattern.test(normalizedText);
}

export interface PncpSearchPlan {
  primaryQuery: string;
  fallbackQueries: string[];
  anchorTerms: string[];
  secondaryTerms: string[];
  expectedIsAccessoryOrService: boolean;
}

export function buildPncpSearchPlan(
  descricao: string,
  especificacao = '',
  fallbackKeywords: string[] = []
): PncpSearchPlan {
  // Se o título mencionar "X para Y" (ex: "Mochila para notebook"), o produto principal é X ("mochila")
  const rawTitle = (descricao || '').split(/\r?\n/)[0]?.trim() || '';
  const leadSpec = (especificacao || '')
    .split(/\r?\n|processador:|memoria|armazenamento:|fabricante:|perifericos:|garantia:/i)[0]
    ?.trim() || '';

  const normTitle = normalizeText(rawTitle);
  const normLeadSpec = normalizeText(leadSpec);

  // Detecta se o item solicitado É um acessório ou serviço
  const titleHead = normTitle.split(/\s+para\s+/)[0] || normTitle;
  const titleHeadTokens = titleHead.split(' ').filter(Boolean);
  const expectedIsAccessoryOrService = titleHeadTokens.some((t) =>
    ACCESSORY_OR_SERVICE_PREFIXES.includes(t)
  );

  const filterProductTokens = (norm: string): string[] =>
    norm
      .split(' ')
      .filter(
        (t) =>
          (t.length >= 3 || t === 'pc' || t === 'hd' || t === 'tv' || t === 'ar') &&
          !GENERIC_SEARCH_FILLER.has(t) &&
          !/^\d+(?:\.\d+)?$/.test(t)
      );

  const primaryTitleTokens = filterProductTokens(titleHead);
  const leadSpecTokens = filterProductTokens(normLeadSpec);

  const anchorSet = new Set<string>();

  // Casos compostos importantes (ex: ar condicionado, papel a4, licenca windows)
  const combinedNorm = `${normTitle} ${normLeadSpec}`.trim();
  if (/\bar[\s-]+condicionado\b|\bcondicionador\s+de\s+ar\b/.test(combinedNorm)) {
    anchorSet.add('ar condicionado');
    anchorSet.add('condicionador de ar');
  }

  for (const t of primaryTitleTokens.slice(0, 3)) {
    const syns = PRODUCT_SYNONYMS[t];
    if (syns) {
      for (const s of syns) anchorSet.add(s);
    } else {
      anchorSet.add(t);
    }
  }

  // Se o título era genérico/sigla ("PC Administrativo", "Item 1", etc.), enriquece com a primeira frase da especificação
  if (anchorSet.size === 0 || primaryTitleTokens.every((t) => t === 'pc')) {
    for (const t of leadSpecTokens.slice(0, 3)) {
      const syns = PRODUCT_SYNONYMS[t];
      if (syns) {
        for (const s of syns) anchorSet.add(s);
      } else {
        anchorSet.add(t);
      }
    }
  }

  if (anchorSet.size === 0) {
    for (const kw of fallbackKeywords) {
      const clean = normalizeText(kw);
      if (clean && !GENERIC_SEARCH_FILLER.has(clean)) {
        anchorSet.add(clean);
      }
    }
  }

  const anchorTerms = Array.from(anchorSet).slice(0, 6);

  // Monta query limpa (1 a 3 palavras) para o endpoint full-text /api/search/ do PNCP
  let primaryQuery = '';
  const fallbackQueries: string[] = [];

  if (anchorTerms.includes('ar condicionado')) {
    const btu = combinedNorm.match(/\b(\d{1,2})[\s.]?000\s*btus?\b/);
    primaryQuery = btu ? `ar condicionado ${btu[1]}000` : 'ar condicionado';
    fallbackQueries.push('ar condicionado', 'condicionador de ar');
  } else if (
    anchorTerms.includes('notebook') &&
    !expectedIsAccessoryOrService
  ) {
    primaryQuery = 'notebook';
    fallbackQueries.push('laptop');
  } else if (anchorTerms.includes('workstation')) {
    primaryQuery = 'workstation';
    fallbackQueries.push('estacao trabalho');
  } else if (
    anchorTerms.includes('desktop') ||
    anchorTerms.includes('microcomputador') ||
    anchorTerms.includes('computador')
  ) {
    primaryQuery = 'computador desktop';
    fallbackQueries.push('microcomputador', 'computador');
  } else if (anchorTerms.includes('licenca')) {
    const soft = primaryTitleTokens.find((t) => t !== 'licenca') ??
      normalizeText(`${rawTitle} ${leadSpec}`)
        .split(' ')
        .find((t) => ['windows', 'office', 'microsoft', 'antivirus', 'autocad', 'adobe', 'linux', 'vmware', 'oracle', 'sql'].includes(t));
    primaryQuery = soft ? `licenca ${soft}` : 'licenca software';
    if (soft) fallbackQueries.push(soft);
    fallbackQueries.push('licenca software');
  } else if (anchorTerms.includes('papel')) {
    const fmt = combinedNorm.match(/\b(a3|a4|a5|oficio)\b/)?.[1];
    const hasSulfite = hasWordToken(combinedNorm, 'sulfite');
    primaryQuery = ['papel', hasSulfite ? 'sulfite' : '', fmt ?? ''].filter(Boolean).join(' ');
    fallbackQueries.push(fmt ? `papel ${fmt}` : 'papel sulfite', 'papel');
  } else {
    const coreWords = primaryTitleTokens.length > 0 ? primaryTitleTokens : anchorTerms;
    primaryQuery = coreWords.slice(0, 3).join(' ') || normalizeText(rawTitle).split(' ').slice(0, 2).join(' ');
    if (coreWords.length > 1) {
      fallbackQueries.push(coreWords[0]);
    }
  }

  const secondarySet = new Set<string>();
  for (const t of [...leadSpecTokens, ...fallbackKeywords.map((k) => normalizeText(k))]) {
    if (t && !GENERIC_SEARCH_FILLER.has(t) && !anchorTerms.includes(t)) {
      secondarySet.add(t);
    }
  }

  return {
    primaryQuery: primaryQuery.trim(),
    fallbackQueries: Array.from(new Set(fallbackQueries.map((q) => q.trim()).filter((q) => q && q !== primaryQuery))),
    anchorTerms,
    secondaryTerms: Array.from(secondarySet).slice(0, 6),
    expectedIsAccessoryOrService,
  };
}

export function evaluateAnchorMatch(
  anchorTerms: string[],
  candidateDescription: string,
  expectedIsAccessoryOrService = false
): { matched: boolean; matchedTerms: string[]; isAccessoryOrServiceMismatch: boolean } {
  const normCand = normalizeText(candidateDescription);
  if (!normCand) {
    return { matched: false, matchedTerms: [], isAccessoryOrServiceMismatch: false };
  }

  if (anchorTerms.length === 0) {
    return { matched: true, matchedTerms: [], isAccessoryOrServiceMismatch: false };
  }

  const matchedTerms = anchorTerms.filter((term) => hasWordToken(normCand, term));
  if (matchedTerms.length === 0) {
    return { matched: false, matchedTerms: [], isAccessoryOrServiceMismatch: false };
  }

  // Se estamos buscando equipamento (ex: notebook, desktop, impressora), rejeita itens que são acessórios/serviços "para <equipamento>"
  if (!expectedIsAccessoryOrService) {
    const headBeforePara = normCand.split(/\s+(?:para|de|do|da)\s+/)[0] || normCand;
    const firstWords = normCand.split(' ').slice(0, 4);
    const startsWithAccessoryOrService = firstWords.some((w) =>
      ACCESSORY_OR_SERVICE_PREFIXES.includes(w)
    );
    const hasParaAnchor = matchedTerms.some((t) =>
      new RegExp(`\\b(?:para|de|do|da)\\s+(?:[a-z0-9]+\\s+){0,3}(?:${escapeRegex(t)})\\b`).test(normCand)
    );
    // Rejeita se o termo-âncora aparece apenas como complemento de acessório/serviço (ex: "Mochila para notebook", "Serviço de manutenção de notebook")
    const anchorInHead = matchedTerms.some((t) => hasWordToken(headBeforePara, t));
    if (startsWithAccessoryOrService && (!anchorInHead || hasParaAnchor)) {
      return { matched: false, matchedTerms, isAccessoryOrServiceMismatch: true };
    }
  }

  return { matched: true, matchedTerms, isAccessoryOrServiceMismatch: false };
}

export function normalizeUnit(unit: string): string {
  const n = normalizeText(unit);
  if (['un', 'und', 'unid', 'unidade', 'peca', 'pc'].includes(n)) return 'UN';
  if (['cx', 'caixa'].includes(n)) return 'CX';
  if (['pct', 'pacote', 'fd', 'fardo'].includes(n)) return 'PCT';
  if (['resma', 'res'].includes(n)) return 'RESMA';
  if (['l', 'lt', 'litro', 'litros'].includes(n)) return 'L';
  if (['kg', 'quilo', 'quilograma'].includes(n)) return 'KG';
  if (['m', 'mt', 'metro', 'metros'].includes(n)) return 'M';
  if (['m2', 'metro quadrado', 'metros quadrados'].includes(n)) return 'M2';
  if (['sv', 'serv', 'servico', 'mes'].includes(n)) return n.toUpperCase();
  return unit.trim().toUpperCase() || 'UN';
}

export function extractDeterministicAttributes(
  descricao: string,
  especificacao = '',
  unidade = 'UN'
): ExtractedSpecs {
  const full = `${descricao} ${especificacao}`.trim();
  const norm = normalizeText(full);
  const atributos: Record<string, string | number> = {};

  // Processador
  const procMatch = norm.match(
    /\b(intel\s+core\s+(?:ultra\s+)?(?:i[3579]|[3579])(?:\s*-?\s*\d{3,5}[a-z]?)?|core\s+(?:ultra\s+)?(?:i[3579]|[3579])(?:\s*-?\s*\d{3,5}[a-z]?)?|amd\s+ryzen\s+[3579](?:\s+\d{4}[a-z]*)?|ryzen\s+[3579]|xeon|celeron|pentium)\b/
  );
  if (procMatch) {
    atributos.processador = procMatch[1]
      .replace(/^core\s+/, 'intel core ')
      .replace(/^ryzen\s+/, 'amd ryzen ')
      .toUpperCase();
  }

  // Memória RAM
  const ramMatch =
    norm.match(/(?:memoria\s*(?:ram)?|ram)\s*(?:de\s*)?(\d{1,3})\s*gb/) ||
    norm.match(/(\d{1,3})\s*gb\s*(?:de\s*)?(?:memoria\s*)?ram\b/) ||
    norm.match(/(\d{1,3})\s*gb\s*ddr[345]/);
  if (ramMatch) {
    atributos.memoria_ram_gb = Number(ramMatch[1]);
  }

  // Armazenamento SSD / HD
  const ssdMatch =
    norm.match(/(?:ssd|nvme|m\.2)\s*(?:de\s*)?(\d{2,4})\s*(gb|tb)/) ||
    norm.match(/(\d{2,4})\s*(gb|tb)\s*(?:de\s*)?(?:ssd|nvme)/);
  if (ssdMatch) {
    const val = Number(ssdMatch[1]);
    atributos.armazenamento_ssd_gb = ssdMatch[2] === 'tb' ? val * 1024 : val;
  } else {
    const hdMatch = norm.match(/(?:hd|hdd|disco)\s*(?:de\s*)?(\d{1,4})\s*(gb|tb)/);
    if (hdMatch) {
      const val = Number(hdMatch[1]);
      atributos.armazenamento_hd_gb = hdMatch[2] === 'tb' ? val * 1024 : val;
    }
  }

  // Voltagem
  if (/\bbivolt\b/.test(norm)) {
    atributos.voltagem = 'BIVOLT';
  } else {
    const voltMatch = norm.match(/\b(110|127|220)\s*v(?:olts?)?\b/);
    if (voltMatch) {
      atributos.voltagem = `${voltMatch[1]}V`;
    }
  }

  // BTUs (Ar-condicionado)
  const btuMatch = norm.match(/(\d{1,2})[\s.]?000\s*btus?/);
  if (btuMatch) {
    atributos.capacidade_btu = Number(btuMatch[1]) * 1000;
  }

  // Potência (W / VA / kVA)
  const potMatch = norm.match(/\b(\d{2,5})\s*(watts?|va|kva)\b/);
  if (potMatch) {
    atributos.potencia = `${potMatch[1]} ${potMatch[2].toUpperCase()}`;
  }

  // Polegadas (Monitores/TVs/Telas)
  const polMatch = norm.match(/\b(\d{2}(?:[.,]\d)?)\s*(?:polegadas|pol|")\b/);
  if (polMatch) {
    atributos.tela_polegadas = Number(polMatch[1].replace(',', '.'));
  }

  // Gramatura / Formato Papel (ex: A4 75g/m2 500 folhas)
  const formatoMatch = norm.match(/\b(a3|a4|a5|oficio)\b/);
  if (formatoMatch) {
    atributos.formato = formatoMatch[1].toUpperCase();
  }
  const gramMatch = norm.match(/\b(\d{2,3})\s*g(?:\/m2|\/m²|r)?\b/);
  if (gramMatch) {
    atributos.gramatura_g = Number(gramMatch[1]);
  }
  const folhasMatch = norm.match(/\b(\d{2,4})\s*folhas\b/);
  if (folhasMatch) {
    atributos.folhas = Number(folhasMatch[1]);
  }

  // Volume / Peso embalagem
  const capMatch = norm.match(/\b(\d+(?:[.,]\d+)?)\s*(ml|l|litros?|kg|g)\b/);
  if (capMatch && !atributos.gramatura_g) {
    atributos.capacidade_medida = `${capMatch[1].replace(',', '.')} ${capMatch[2].toUpperCase()}`;
  }

  // Categoria heurística e palavras-chave focadas no produto (sem palavras genéricas de edital)
  const searchPlan = buildPncpSearchPlan(descricao, especificacao);
  const tokens = norm
    .split(' ')
    .filter((t) => t.length >= 3 && !GENERIC_SEARCH_FILLER.has(t) && !/^\d+$/.test(t));

  const categoria =
    searchPlan.primaryQuery ||
    tokens.slice(0, 2).join(' ') ||
    'material/serviço';

  const palavrasChaveBusca = Array.from(
    new Set([...searchPlan.anchorTerms, ...searchPlan.secondaryTerms, ...tokens])
  ).slice(0, 6);

  return {
    categoria,
    unidadeNormalizada: normalizeUnit(unidade),
    atributosObrigatorios: atributos,
    palavrasChaveBusca,
    anchorTerms: searchPlan.anchorTerms,
    fonteExtracao: 'deterministica',
  };
}

export async function extractSpecsHybrid(
  descricao: string,
  especificacao: string,
  unidade: string
): Promise<ExtractedSpecs> {
  const det = extractDeterministicAttributes(descricao, especificacao, unidade);
  const ai = getGeminiClient();
  if (!ai) {
    return det;
  }

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analise o item de compra pública brasileira abaixo e extraia a categoria principal e palavras-chave essenciais de busca no PNCP (somente substantivos/descritores reais do produto, sem palavras genéricas como aquisição, corporativo, padrão).\nDescrição: ${descricao}\nEspecificação: ${especificacao}\nUnidade: ${unidade}`,
      config: {
        systemInstruction:
          'Você é um especialista em catalogação de compras públicas (CATMAT/CATSER e PNCP). Retorne apenas JSON válido e conciso em português do Brasil.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            categoria: { type: Type.STRING },
            palavrasChaveBusca: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['categoria', 'palavrasChaveBusca'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}') as {
      categoria?: string;
      palavrasChaveBusca?: string[];
    };

    const aiCleaned = (parsed.palavrasChaveBusca ?? [])
      .map((k) => normalizeText(k))
      .filter((k) => k && !GENERIC_SEARCH_FILLER.has(k));

    const mergedKeywords = Array.from(
      new Set([
        ...(det.anchorTerms ?? []).slice(0, 3),
        ...det.palavrasChaveBusca.slice(0, 3),
        ...aiCleaned,
      ])
    ).slice(0, 7);

    return {
      ...det,
      categoria: parsed.categoria?.trim() || det.categoria,
      palavrasChaveBusca: mergedKeywords.length > 0 ? mergedKeywords : det.palavrasChaveBusca,
      anchorTerms: det.anchorTerms,
      fonteExtracao: 'gemini+deterministica',
    };
  } catch {
    return det;
  }
}

export async function computeEmbedding(text: string): Promise<number[] | null> {
  const ai = getGeminiClient();
  if (!ai || !text.trim()) return null;
  try {
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: text.slice(0, 1500),
    });
    const values = res.embeddings?.[0]?.values;
    return Array.isArray(values) && values.length > 0 ? values : null;
  } catch {
    return null;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(0, Math.min(1, dot / denom));
}

function lexicalSimilarity(aText: string, bText: string): number {
  const tokensA = new Set(
    normalizeText(aText)
      .split(' ')
      .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
  );
  const tokensB = new Set(
    normalizeText(bText)
      .split(' ')
      .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
  );
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  // Recall-oriented F1 so detailed PNCP descriptions containing all requested tokens score well
  const recall = intersection / tokensA.size;
  const jaccard = intersection / (tokensA.size + tokensB.size - intersection);
  return 0.65 * recall + 0.35 * jaccard;
}

export interface ComparisonEvaluation {
  classe: CompatibilityClass;
  score: number;
  anchorMatch: boolean;
  divergencias: string[];
  atributosComparados: {
    atributo: string;
    esperado: string;
    encontrado: string;
    compativel: boolean;
  }[];
}

const CRITICAL_ATTR_LABELS: Record<string, string> = {
  processador: 'Processador',
  memoria_ram_gb: 'Memória RAM (GB)',
  armazenamento_ssd_gb: 'Armazenamento SSD (GB)',
  armazenamento_hd_gb: 'Armazenamento HD (GB)',
  voltagem: 'Tensão/Voltagem',
  capacidade_btu: 'Capacidade (BTU)',
  tela_polegadas: 'Tela (Polegadas)',
  formato: 'Formato',
  gramatura_g: 'Gramatura (g/m²)',
  folhas: 'Folhas por pacote/resma',
  capacidade_medida: 'Volume/Peso',
};

export function compareTechnicalSpecs(params: {
  expectedText: string;
  expectedSpecs: ExtractedSpecs;
  expectedEmbedding?: number[] | null;
  candidateDescription: string;
  candidateUnit: string;
  candidateEmbedding?: number[] | null;
}): ComparisonEvaluation {
  const {
    expectedText,
    expectedSpecs,
    expectedEmbedding,
    candidateDescription,
    candidateUnit,
    candidateEmbedding,
  } = params;

  const candidateSpecs = extractDeterministicAttributes(
    candidateDescription,
    '',
    candidateUnit
  );

  const lexScore = lexicalSimilarity(expectedText, candidateDescription);
  const semScore =
    expectedEmbedding && candidateEmbedding
      ? cosineSimilarity(expectedEmbedding, candidateEmbedding)
      : lexScore;

  const divergencias: string[] = [];
  const atributosComparados: ComparisonEvaluation['atributosComparados'] = [];

  let hasBlockingMismatch = false;
  let hasMissingCriticalAttr = false;
  let matchedCriticalAttrs = 0;
  const totalCriticalAttrs = Object.keys(expectedSpecs.atributosObrigatorios).length;

  for (const [key, expectedVal] of Object.entries(expectedSpecs.atributosObrigatorios)) {
    const label = CRITICAL_ATTR_LABELS[key] ?? key;
    const foundVal = candidateSpecs.atributosObrigatorios[key];

    if (foundVal === undefined) {
      hasMissingCriticalAttr = true;
      atributosComparados.push({
        atributo: label,
        esperado: String(expectedVal),
        encontrado: 'Não informado na descrição PNCP',
        compativel: false,
      });
      divergencias.push(`${label}: esperado "${expectedVal}", não especificado no registro PNCP.`);
      continue;
    }

    const match = String(expectedVal).toUpperCase() === String(foundVal).toUpperCase();
    atributosComparados.push({
      atributo: label,
      esperado: String(expectedVal),
      encontrado: String(foundVal),
      compativel: match,
    });

    if (!match) {
      // Allow Bivolt to match 110V/220V, otherwise block equivalence
      if (key === 'voltagem' && String(foundVal).toUpperCase() === 'BIVOLT') {
        matchedCriticalAttrs++;
        continue;
      }
      hasBlockingMismatch = true;
      divergencias.push(
        `Divergência crítica em ${label}: solicitado "${expectedVal}", encontrado "${foundVal}".`
      );
    } else {
      matchedCriticalAttrs++;
    }
  }

  const attrScore = totalCriticalAttrs > 0 ? matchedCriticalAttrs / totalCriticalAttrs : semScore;
  let baseScore = Math.round(
    (totalCriticalAttrs > 0
      ? 0.4 * semScore + 0.25 * lexScore + 0.35 * attrScore
      : 0.55 * semScore + 0.45 * lexScore) * 100
  );

  // Comparação de unidade de fornecimento
  const unitExpected = expectedSpecs.unidadeNormalizada;
  const unitFound = candidateSpecs.unidadeNormalizada;
  if (unitExpected && unitFound && unitExpected !== unitFound) {
    atributosComparados.push({
      atributo: 'Unidade de fornecimento',
      esperado: unitExpected,
      encontrado: unitFound,
      compativel: false,
    });
    divergencias.push(
      `Unidade divergente: solicitado ${unitExpected}, registrado no PNCP como ${unitFound}.`
    );
    hasMissingCriticalAttr = true;
    baseScore = Math.min(baseScore, 74);
  } else {
    atributosComparados.push({
      atributo: 'Unidade de fornecimento',
      esperado: unitExpected,
      encontrado: unitFound,
      compativel: true,
    });
  }

  // Verifica aderência de categoria/produto-âncora antes de aceitar qualquer similaridade numérica
  const anchorTerms =
    expectedSpecs.anchorTerms && expectedSpecs.anchorTerms.length > 0
      ? expectedSpecs.anchorTerms
      : expectedSpecs.palavrasChaveBusca.slice(0, 3);
  const expectedTitleHead = normalizeText(expectedText.split(/\r?\n/)[0] || expectedText).split(/\s+para\s+/)[0] || '';
  const expectedIsAccOrSvc = expectedTitleHead
    .split(' ')
    .some((t) => ACCESSORY_OR_SERVICE_PREFIXES.includes(t));
  const anchorEval = evaluateAnchorMatch(
    anchorTerms,
    candidateDescription,
    expectedIsAccOrSvc
  );

  // Regras determinísticas finais de classificação
  let classe: CompatibilityClass;

  if (!anchorEval.matched) {
    baseScore = Math.min(baseScore, 25);
    classe = 'D';
    divergencias.unshift(
      anchorEval.isAccessoryOrServiceMismatch
        ? 'Item encontrado refere-se a acessório, peça ou serviço, e não ao equipamento principal solicitado.'
        : 'Categoria/produto divergente do item pesquisado.'
    );
  } else if (hasBlockingMismatch) {
    // Nunca classificar como A ou B quando há divergência crítica (ex: 8GB RAM vs 16GB RAM)
    baseScore = Math.min(baseScore, 48);
    classe = 'D';
  } else if (baseScore >= 82 && !hasMissingCriticalAttr) {
    classe = 'A';
  } else if (baseScore >= 65 && !hasBlockingMismatch) {
    classe = hasMissingCriticalAttr && Object.keys(expectedSpecs.atributosObrigatorios).length >= 2
      ? 'C'
      : 'B';
  } else if (baseScore >= 40) {
    classe = 'C';
  } else {
    classe = 'D';
  }

  return {
    classe,
    score: Math.max(0, Math.min(100, baseScore)),
    anchorMatch: anchorEval.matched,
    divergencias,
    atributosComparados,
  };
}
