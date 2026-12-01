import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import express from 'express';
import { resetDbForTests } from '../server/db/database.ts';
import { createApiRouter } from '../server/routes/api.ts';
import {
  extractItemsWithMapping,
  generateExcelExport,
  parseSpreadsheetPreview,
  suggestColumnMapping,
} from '../server/services/spreadsheetService.ts';
import {
  buildPncpSearchPlan,
  compareTechnicalSpecs,
  extractDeterministicAttributes,
} from '../server/services/comparisonEngine.ts';
import {
  calculateItemStatistics,
  detectOutliers,
} from '../server/services/pricingEngine.ts';
import { generateTechnicalPdfReport } from '../server/services/reportService.ts';
import {
  isCandidateRelevantToPlan,
  PNCPService,
} from '../server/services/pncpService.ts';
import {
  buildRetailSearchQueries,
  parseBrazilianPrice,
  WebMarketService,
} from '../server/services/webMarketService.ts';
import type { PriceQuote, Research, ResearchItem } from '../src/shared/types.ts';

test('1 e 2. Importação de XLSX/CSV e assistente de mapeamento de colunas', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Demanda');
  ws.addRow(['Item', 'Descrição do Material', 'Especificação Técnica', 'Unidade', 'Qtd.']);
  ws.addRow([
    '1',
    'Computador desktop',
    'Processador Intel Core i5, memória RAM 16 GB, SSD 512 GB',
    'UN',
    5,
  ]);
  ws.addRow(['2', 'Papel sulfite A4', '75g/m2, pacote 500 folhas', 'PCT', 100]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());

  const preview = await parseSpreadsheetPreview(buf, 'demanda_rr.xlsx');
  assert.equal(preview.selectedSheet, 'Demanda');
  assert.equal(preview.totalRows, 2);
  assert.equal(preview.suggestedMapping.numeroItem, 'Item');
  assert.equal(preview.suggestedMapping.descricao, 'Descrição do Material');
  assert.equal(preview.suggestedMapping.especificacao, 'Especificação Técnica');
  assert.equal(preview.suggestedMapping.unidade, 'Unidade');
  assert.equal(preview.suggestedMapping.quantidade, 'Qtd.');

  const extracted = await extractItemsWithMapping(buf, 'demanda_rr.xlsx', preview.suggestedMapping);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].quantidade, 5);
  assert.equal(extracted[1].unidade, 'PCT');

  // Teste CSV com ponto-e-vírgula
  const csvBuf = Buffer.from(
    'Item;Objeto;Unidade;Quantidade\n1;Cadeira giratória;UN;12\n',
    'utf8'
  );
  const csvPreview = await parseSpreadsheetPreview(csvBuf, 'itens.csv');
  assert.equal(csvPreview.totalRows, 1);
  const mapCsv = suggestColumnMapping('Dados', 1, csvPreview.headers);
  assert.equal(mapCsv.descricao, 'Objeto');

  // Teste planilha multi-aba estilo PCA (1ª aba TOTAL resumo + abas com Especificação sem coluna Descrição)
  const pcaWb = new ExcelJS.Workbook();
  const totalSheet = pcaWb.addWorksheet('TOTAL');
  totalSheet.addRow(['Categoria', 'Subtotal']);
  totalSheet.addRow(['Desktop e notebooks', 18796]);

  const deskSheet = pcaWb.addWorksheet('Desktop e notebooks');
  deskSheet.addRow([
    'Item',
    'Especificação',
    'Quantidade',
    'Valor Unitário (R$)',
    'Valor Total (R$)',
    'Site/Fonte',
    'Justificativa',
  ]);
  deskSheet.addRow([
    1,
    'Notebook Corporativo 16"\nProcessador: Intel Core 5 120U. Memória RAM: 16 GB DDR5. SSD 512 GB.',
    2,
    9398,
    18796,
    { text: 'Id contratação PNCP: 00509018000113-1-002843/2025', hyperlink: 'https://pncp.gov.br' },
    'Demanda TI',
  ]);

  const softSheet = pcaWb.addWorksheet('Licenças de softwares');
  softSheet.addRow(['Item', 'Especificação', 'Quantidade', 'Valor Unitário (R$)']);
  softSheet.addRow([1, 'Licença Windows 11 Pro Corporativa', 10, 1200]);

  const pcaBuf = Buffer.from(await pcaWb.xlsx.writeBuffer());
  const pcaPreview = await parseSpreadsheetPreview(pcaBuf, 'PLANILHA_DO_PCA_2026.xlsx');

  assert.equal(pcaPreview.sheets.length, 3);
  assert.equal(pcaPreview.selectedSheet, 'Desktop e notebooks');
  assert.deepEqual(pcaPreview.selectedSheets, ['Desktop e notebooks', 'Licenças de softwares']);
  assert.equal(pcaPreview.suggestedMapping.descricao, 'Especificação');
  assert.equal(pcaPreview.suggestedMapping.valorReferencia, 'Valor Unitário (R$)');

  const pcaExtracted = await extractItemsWithMapping(
    pcaBuf,
    'PLANILHA_DO_PCA_2026.xlsx',
    pcaPreview.suggestedMapping
  );
  assert.equal(pcaExtracted.length, 2);
  assert.equal(pcaExtracted[0].abaOrigem, 'Desktop e notebooks');
  assert.equal(pcaExtracted[0].descricaoOriginal, 'Notebook Corporativo 16"');
  assert.equal(pcaExtracted[1].abaOrigem, 'Licenças de softwares');
  assert.equal(pcaExtracted[1].quantidade, 10);
});

test('4. Motor de comparação técnica bloqueia divergência crítica (RAM 8 GB vs 16 GB)', () => {
  const expectedText =
    'Computador desktop, processador Intel Core i5, memória RAM 16 GB, SSD 512 GB';
  const expectedSpecs = extractDeterministicAttributes(expectedText, '', 'UN');

  assert.equal(expectedSpecs.atributosObrigatorios.processador, 'INTEL CORE I5');
  assert.equal(expectedSpecs.atributosObrigatorios.memoria_ram_gb, 16);
  assert.equal(expectedSpecs.atributosObrigatorios.armazenamento_ssd_gb, 512);

  // Caso equivalente exato -> Classe A
  const equiv = compareTechnicalSpecs({
    expectedText,
    expectedSpecs,
    candidateDescription:
      'Microcomputador desktop corporativo, Intel Core i5, 16 GB de memória RAM, SSD 512 GB',
    candidateUnit: 'UN',
  });
  assert.equal(equiv.classe, 'A');
  assert.ok(equiv.score >= 82);

  // Caso divergente (8 GB RAM em vez de 16 GB) -> Bloqueado em Classe D (Incompatível)
  const divergente = compareTechnicalSpecs({
    expectedText,
    expectedSpecs,
    candidateDescription:
      'Computador desktop, processador Intel Core i5, memória RAM 8 GB, SSD 512 GB',
    candidateUnit: 'UN',
  });
  assert.equal(divergente.classe, 'D');
  assert.ok(divergente.divergencias.some((d) => d.includes('Memória RAM')));
});

test('5. Motor estatístico de formação de preços e detecção de discrepantes (Tukey IQR)', () => {
  const makeQuote = (id: number, val: number, status: PriceQuote['statusValidacao'] = 'aprovado'): PriceQuote => ({
    id,
    itemId: 1,
    orgaoNome: `Órgão ${id}`,
    orgaoCnpj: '00000000000100',
    uf: 'RR',
    municipio: 'Boa Vista',
    numeroProcesso: `PROC-${id}`,
    numeroEdital: `PE-${id}/2026`,
    numeroItemPncp: '1',
    descricaoPncp: 'Computador desktop i5 16GB SSD 512GB',
    quantidade: 10,
    unidadeFornecimento: 'UN',
    valorUnitario: val,
    valorTotal: val * 10,
    dataContratacao: '2026-10-01',
    modalidade: 'Pregão - Eletrônico',
    situacaoContratacao: 'Homologado',
    tipoPreco: 'homologado',
    fonteEndpoint: '/resultados',
    linkPncp: 'https://pncp.gov.br',
    compatibilidadeClasse: 'A',
    similaridadeScore: 95,
    divergencias: [],
    atributosComparados: [],
    statusValidacao: status,
    discrepanteFlag: false,
    criterioDiscrepancia: null,
    justificativaRevisao: null,
    revisadoPorEmail: null,
    revisadoEm: null,
  });

  const quotes = [
    makeQuote(1, 3000),
    makeQuote(2, 3100),
    makeQuote(3, 3200),
    makeQuote(4, 3300),
    makeQuote(5, 9500), // Discrepante claro
  ];

  const outliers = detectOutliers(quotes);
  assert.equal(outliers.flags.get(5)?.isOutlier, true);
  assert.equal(outliers.flags.get(2)?.isOutlier, false);

  const statsMediana = calculateItemStatistics(quotes, 'mediana');
  assert.equal(statsMediana.mediana, 3200);
  assert.equal(statsMediana.menorPreco, 3000);
  assert.equal(statsMediana.maiorPreco, 9500);
  assert.equal(statsMediana.discrepantesDetectados, 1);

  const statsSaneada = calculateItemStatistics(quotes, 'media_saneada');
  assert.equal(statsSaneada.valorReferenciaSugerido, 3150);
});

test('6 e 7. Exportação XLSX (abas FONTES e MEMÓRIA DE CÁLCULO) e geração de PDF institucional', async () => {
  const research: Research = {
    id: 1,
    codigo: 'PPI-2026-0001',
    titulo: 'Aquisição de Equipamentos TI',
    objeto: 'Compra de desktops para Roraima',
    responsavelNome: 'Servidor Teste',
    responsavelEmail: 'teste@rr.gov.br',
    status: 'em_revisao',
    parametros: {
      ufList: ['RR'],
      priorizarNorte: true,
      permitirNacional: true,
      municipio: 'Boa Vista',
      orgaoCnpj: '',
      dataInicial: '2026-06-01',
      dataFinal: '2026-11-30',
      modalidades: [6],
      categoria: 'material',
      incluirAtas: true,
      incluirContratos: false,
      catmatCatser: '',
      maxResultadosPorItem: 20,
    },
    arquivoOriginalNome: null,
    mapeamentoColunas: null,
    totalItens: 1,
    totalCotacoes: 1,
    criadoEm: '2026-11-20T12:00:00Z',
    atualizadoEm: '2026-11-20T12:00:00Z',
  };

  const items: ResearchItem[] = [
    {
      id: 10,
      researchId: 1,
      numeroItem: '1',
      descricaoOriginal: 'Computador desktop i5 16GB SSD 512GB',
      especificacaoTecnica: 'Intel Core i5, 16GB RAM, SSD 512GB',
      unidade: 'UN',
      quantidade: 4,
      valorReferenciaPrevio: null,
      catmatCatser: '',
      atributosExtraidos: null,
      statusPesquisa: 'concluido',
      metodologiaSelecionada: 'mediana',
      estatisticas: {
        totalEncontrados: 1,
        totalValidos: 1,
        totalRejeitados: 0,
        totalPendentes: 0,
        media: 3200,
        mediana: 3200,
        menorPreco: 3200,
        maiorPreco: 3200,
        desvioPadrao: 0,
        coeficienteVariacao: 0,
        valorReferenciaSugerido: 3200,
        metodologiaAplicada: 'mediana',
        criterioOutliers: 'Amostra < 3',
        discrepantesDetectados: 0,
      },
      valorReferenciaFinal: 3200,
      totalCotacoes: 1,
    },
  ];

  const quotesByItem = new Map<number, PriceQuote[]>([
    [
      10,
      [
        {
          id: 1,
          itemId: 10,
          orgaoNome: 'Governo de Roraima',
          orgaoCnpj: '84012012000126',
          uf: 'RR',
          municipio: 'Boa Vista',
          numeroProcesso: '123/2026',
          numeroEdital: '90001/2026',
          numeroItemPncp: '1',
          descricaoPncp: 'Computador desktop i5 16GB SSD 512GB',
          quantidade: 10,
          unidadeFornecimento: 'UN',
          valorUnitario: 3200,
          valorTotal: 32000,
          dataContratacao: '2026-10-15',
          modalidade: 'Pregão - Eletrônico',
          situacaoContratacao: 'Homologado',
          tipoPreco: 'homologado',
          fonteEndpoint: '/resultados',
          linkPncp: 'https://pncp.gov.br/app/editais/84012012000126/2026/1',
          compatibilidadeClasse: 'A',
          similaridadeScore: 96,
          divergencias: [],
          atributosComparados: [],
          statusValidacao: 'aprovado',
          discrepanteFlag: false,
          criterioDiscrepancia: null,
          justificativaRevisao: null,
          revisadoPorEmail: 'teste@rr.gov.br',
          revisadoEm: '2026-11-20T12:00:00Z',
        },
      ],
    ],
  ]);

  const xlsxBuf = await generateExcelExport({
    mode: 'consolidada',
    research,
    items,
    quotesByItem,
  });
  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
  assert.ok(wbRead.getWorksheet('PESQUISA CONSOLIDADA'));
  assert.ok(wbRead.getWorksheet('FONTES'));
  assert.ok(wbRead.getWorksheet('MEMÓRIA DE CÁLCULO'));

  const pdfBuf = await generateTechnicalPdfReport({
    org: {
      id: 1,
      nomeOrgao: 'Secretaria de Administração de Roraima',
      cnpjOrgao: '84.012.012/0001-26',
      ufPadrao: 'RR',
      municipioPadrao: 'Boa Vista',
      logoBase64: null,
      normativoPadrao: 'IN SEGES/ME nº 65/2021',
      metodologiaPadrao: 'mediana',
      atualizadoEm: '2026-11-20T12:00:00Z',
    },
    research,
    items,
    quotesByItem,
  });
  assert.equal(pdfBuf.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('8. Controle de acesso (RBAC), autenticação e proteção de rotas', async () => {
  resetDbForTests(':memory:');
  const app = express();
  app.use('/api', createApiRouter());
  const server = app.listen(0);
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}/api`;

  try {
    // 1. Sem token deve bloquear
    const unauth = await fetch(`${baseUrl}/researches`);
    assert.equal(unauth.status, 401);

    // 2. Primeiro acesso cria administrador
    const bootRes = await fetch(`${baseUrl}/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'admin@rr.gov.br',
        nome: 'Admin Roraima',
        password: 'SenhaForte123',
      }),
    });
    assert.equal(bootRes.status, 201);
    const bootJson = (await bootRes.json()) as { token: string };

    // 3. Segundo bootstrap deve falhar (409)
    const boot2 = await fetch(`${baseUrl}/auth/bootstrap-admin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'invasor@rr.gov.br',
        nome: 'Invasor',
        password: 'SenhaForte123',
      }),
    });
    assert.equal(boot2.status, 409);

    // 4. Admin cria usuário pesquisador
    const createUser = await fetch(`${baseUrl}/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bootJson.token}`,
      },
      body: JSON.stringify({
        email: 'pesq@rr.gov.br',
        nome: 'Pesquisador RR',
        role: 'pesquisador',
        password: 'SenhaPesq123',
      }),
    });
    assert.equal(createUser.status, 201);

    // 5. Pesquisador faz login e tenta acessar rota exclusiva de admin (/users) -> 403 Forbidden
    const loginPesq = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pesq@rr.gov.br', password: 'SenhaPesq123' }),
    });
    const pesqJson = (await loginPesq.json()) as { token: string };

    const forbidden = await fetch(`${baseUrl}/users`, {
      headers: { Authorization: `Bearer ${pesqJson.token}` },
    });
    assert.equal(forbidden.status, 403);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('3. Integração real com a API pública do PNCP (busca textual /api/search/ e filtragem estrita)', async () => {
  resetDbForTests(':memory:');
  const pncp = new PNCPService();
  const res = await pncp.searchDocumentosFullText({
    query: 'notebook',
    tiposDocumento: 'edital',
    ufs: ['RR'],
    pagina: 1,
    tamPagina: 5,
  });
  assert.ok(Array.isArray(res.rows));
  if (!res.error) {
    assert.ok(res.rows.length > 0);
    assert.equal(res.rows[0].unidadeOrgao?.ufSigla, 'RR');
  }

  const endToEnd = await pncp.searchPricesForItem({
    keywords: ['notebook'],
    descricao: 'Notebook Corporativo 16"',
    especificacao: 'Processador: Intel Core 5 120U. Memória RAM: 16 GB DDR5. SSD NVMe 512 GB.',
    searchParams: {
      ufList: ['RR'],
      priorizarNorte: true,
      permitirNacional: true,
      municipio: '',
      orgaoCnpj: '',
      dataInicial: '2025-01-01',
      dataFinal: '2026-12-31',
      modalidades: [6, 8],
      categoria: 'material',
      incluirAtas: false,
      incluirContratos: false,
      catmatCatser: '',
      maxResultadosPorItem: 8,
    },
  });
  assert.ok(Array.isArray(endToEnd.candidates));
  for (const cand of endToEnd.candidates) {
    const descLower = cand.descricaoPncp.toLowerCase();
    assert.ok(
      descLower.includes('notebook') || descLower.includes('laptop'),
      `Esperado item compatível com notebook, recebido: ${cand.descricaoPncp}`
    );
  }
});

test('9. Planejamento de consulta PNCP e bloqueio de itens irrelevantes ou acessórios', () => {
  const notePlan = buildPncpSearchPlan(
    'Notebook Corporativo 16"',
    'Processador: Intel Core 5 120U. Tela 16" FHD+. Memória RAM: 16 GB DDR5.'
  );
  assert.equal(notePlan.primaryQuery, 'notebook');
  assert.ok(notePlan.anchorTerms.includes('notebook'));
  assert.equal(notePlan.expectedIsAccessoryOrService, false);

  const workPlan = buildPncpSearchPlan(
    'Workstation',
    'Fabricante e Modelo: Dell Pro Max Tower T2. Processador: Intel Core Ultra 9 285. Periféricos: Teclado padrão ABNT2 e mouse óptico USB. Monitor: Dell Pro 27.'
  );
  assert.equal(workPlan.primaryQuery, 'workstation');
  assert.ok(!workPlan.anchorTerms.includes('mouse'));
  assert.ok(!workPlan.anchorTerms.includes('teclado'));

  const pcPlan = buildPncpSearchPlan(
    'PC Administrativo',
    'Aquisição de microcomputador do tipo Desktop corporativo de formato compacto (Small Form Factor - SFF)'
  );
  assert.equal(pcPlan.primaryQuery, 'computador desktop');
  assert.ok(pcPlan.anchorTerms.includes('desktop'));

  // Deve aceitar notebook real e rejeitar mochila para notebook / pneu / serviço administrativo
  assert.equal(
    isCandidateRelevantToPlan(notePlan, 'Notebook corporativo 16 polegadas Intel Core i5 16GB SSD 512GB').relevant,
    true
  );
  assert.equal(
    isCandidateRelevantToPlan(notePlan, 'Mochila para notebook até 16 polegadas em poliéster').relevant,
    false
  );
  assert.equal(
    isCandidateRelevantToPlan(notePlan, 'Serviço de manutenção preventiva e corretiva de notebook').relevant,
    false
  );
  assert.equal(
    isCandidateRelevantToPlan(notePlan, 'Pneu automotivo aro 16 padrão nacional corporativo').relevant,
    false
  );
  assert.equal(
    isCandidateRelevantToPlan(pcPlan, 'Aquisição de serviço administrativo de limpeza predial').relevant,
    false
  );
  assert.equal(
    isCandidateRelevantToPlan(pcPlan, 'Microcomputador Desktop Intel Core i5 16GB RAM SSD 512GB').relevant,
    true
  );

  // Avaliação técnica também deve marcar anchorMatch=false para categoria divergente
  const expectedSpecs = extractDeterministicAttributes(
    'Notebook Corporativo 16"',
    'Intel Core i5, 16 GB RAM, SSD 512 GB',
    'UN'
  );
  const mismatch = compareTechnicalSpecs({
    expectedText: 'Notebook Corporativo 16" Intel Core i5 16 GB RAM SSD 512 GB',
    expectedSpecs,
    candidateDescription: 'Cadeira giratória corporativa tela mesh base cromada',
    candidateUnit: 'UN',
  });
  assert.equal(mismatch.anchorMatch, false);
  assert.equal(mismatch.classe, 'D');
  assert.ok(mismatch.score <= 25);
});

test('10. Fallback automático em sítios eletrônicos de venda (KaBuM / Zoom) de acordo com a descrição', async () => {
  resetDbForTests(':memory:');
  assert.equal(parseBrazilianPrice('R$ 5.578,20'), 5578.2);
  assert.equal(parseBrazilianPrice('R$ 34,90'), 34.9);

  const specs = extractDeterministicAttributes(
    'Notebook Corporativo 16"',
    'Processador: Intel Core 5 120U. Memória RAM: 16 GB DDR5. Armazenamento: SSD NVMe 512 GB.',
    'UN'
  );
  const retailPlan = buildRetailSearchQueries(
    'Notebook Corporativo 16"',
    'Processador: Intel Core 5 120U. Memória RAM: 16 GB DDR5. Armazenamento: SSD NVMe 512 GB.',
    specs
  );
  assert.ok(retailPlan.queries.length >= 2);
  assert.ok(retailPlan.queries[0].toLowerCase().includes('notebook'));

  const webMarket = new WebMarketService();
  const out = await webMarket.searchRetailPrices({
    descricao: 'Notebook Corporativo 16"',
    especificacao: 'Intel Core i5, Memória RAM 16 GB, SSD 512 GB',
    specs,
    maxResultados: 5,
  });
  assert.ok(Array.isArray(out.candidates));
  assert.ok(out.candidates.length > 0, 'Deve retornar ofertas reais de sites de venda brasileiros');
  for (const cand of out.candidates) {
    assert.equal(cand.tipoPreco, 'sitio_eletronico');
    assert.ok(cand.valorUnitario > 0);
    assert.ok(cand.linkPncp.startsWith('https://'));
    assert.ok(
      cand.descricaoPncp.toLowerCase().includes('notebook') ||
        cand.descricaoPncp.toLowerCase().includes('laptop')
    );
  }
});

