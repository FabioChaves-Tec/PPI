import ExcelJS from 'exceljs';
import type {
  ColumnMapping,
  PriceQuote,
  Research,
  ResearchItem,
  SheetSummary,
  SpreadsheetPreview,
} from '../../src/shared/types.ts';
import {
  formatCompatibilityLabel,
  formatDateBR,
  formatMethodologyLabel,
  formatPriceTypeLabel,
} from '../../src/lib/formatters.ts';

function normalizeHeader(h: string): string {
  return h
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function cellToPrimitive(val: ExcelJS.CellValue): string | number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' || typeof val === 'string') return val;
  if (typeof val === 'boolean') return val ? 'Sim' : 'Não';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) {
      return cellToPrimitive(val.result as ExcelJS.CellValue);
    }
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((rt) => rt.text).join('');
    }
    if ('text' in val && val.text !== undefined) {
      if (typeof val.text === 'string') return val.text;
      return cellToPrimitive(val.text as ExcelJS.CellValue);
    }
    if ('hyperlink' in val && typeof val.hyperlink === 'string') {
      return val.hyperlink;
    }
  }
  return String(val);
}

function parseCsvMatrix(buffer: Buffer): string[][] {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];
  const firstLine = lines[0];
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) >= (firstLine.match(/,/g)?.length ?? 0)
      ? ';'
      : ',';

  return lines.map((line) => {
    const row: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        row.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    row.push(current.trim());
    return row;
  });
}

async function loadWorkbookFromBuffer(
  buffer: Buffer,
  fileName: string
): Promise<{ workbook: ExcelJS.Workbook; isCsv: boolean }> {
  const lower = fileName.toLowerCase();
  const workbook = new ExcelJS.Workbook();
  if (lower.endsWith('.csv')) {
    const matrix = parseCsvMatrix(buffer);
    const sheet = workbook.addWorksheet('Dados');
    for (const row of matrix) {
      sheet.addRow(row);
    }
    return { workbook, isCsv: true };
  }
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  return { workbook, isCsv: false };
}

function detectSheetStructure(
  worksheet: ExcelJS.Worksheet,
  forcedHeaderRow?: number
): {
  headerRowIndex: number;
  headers: string[];
  colIndexes: number[];
  previewRows: Record<string, string | number | null>[];
  totalRows: number;
} {
  let headerRowIndex = forcedHeaderRow ?? 1;

  if (!forcedHeaderRow) {
    let bestRow = 1;
    let bestScore = -1;
    for (let r = 1; r <= Math.min(worksheet.rowCount, 15); r++) {
      const row = worksheet.getRow(r);
      let nonEmpty = 0;
      let keywordHits = 0;
      row.eachCell({ includeEmpty: false }, (cell) => {
        const v = String(cellToPrimitive(cell.value) ?? '').trim();
        if (v) {
          nonEmpty++;
          const nh = normalizeHeader(v);
          if (
            /(item|desc|especific|unid|qtd|quant|valor|preco|total|catmat|justificativa)/.test(
              nh
            )
          ) {
            keywordHits += 3;
          }
        }
      });
      const score = nonEmpty + keywordHits;
      if (nonEmpty >= 2 && score > bestScore) {
        bestScore = score;
        bestRow = r;
      }
    }
    headerRowIndex = bestRow;
  }

  const headerRow = worksheet.getRow(headerRowIndex);
  const headers: string[] = [];
  const colIndexes: number[] = [];
  const seenHeader = new Map<string, number>();

  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawLabel = String(cellToPrimitive(cell.value) ?? '').trim();
    if (rawLabel) {
      const count = seenHeader.get(rawLabel) ?? 0;
      seenHeader.set(rawLabel, count + 1);
      const uniqueLabel = count > 0 ? `${rawLabel} (${count + 1})` : rawLabel;
      headers.push(uniqueLabel);
      colIndexes.push(colNumber);
    }
  });

  const previewRows: Record<string, string | number | null>[] = [];
  let totalRows = 0;

  if (headers.length > 0) {
    for (let r = headerRowIndex + 1; r <= worksheet.rowCount; r++) {
      const row = worksheet.getRow(r);
      const obj: Record<string, string | number | null> = {};
      let nonEmptyCount = 0;
      colIndexes.forEach((colIdx, i) => {
        const val = cellToPrimitive(row.getCell(colIdx).value);
        obj[headers[i]] = val;
        if (val !== null && String(val).trim() !== '') nonEmptyCount++;
      });
      if (nonEmptyCount > 0) {
        totalRows++;
        if (previewRows.length < 15) {
          previewRows.push(obj);
        }
      }
    }
  }

  return { headerRowIndex, headers, colIndexes, previewRows, totalRows };
}

function isLikelySummarySheet(sheetName: string, headers: string[]): boolean {
  const normName = normalizeHeader(sheetName);
  if (
    /^(total|resumo|capa|indice|sumario|consolidado|geral|dashboard|sintese)$/.test(
      normName
    )
  ) {
    return true;
  }
  const hasDescOrSpec = headers.some((h) =>
    /(desc|especific|material|servico|objeto|produto)/.test(normalizeHeader(h))
  );
  return headers.length >= 1 && !hasDescOrSpec;
}

export function suggestColumnMapping(
  sheetName: string,
  headerRowIndex: number,
  headers: string[],
  selectedSheets?: string[]
): ColumnMapping {
  const findCol = (patterns: RegExp[]): string => {
    for (const pat of patterns) {
      const found = headers.find((h) => pat.test(normalizeHeader(h)));
      if (found) return found;
    }
    return '';
  };

  let descricao = findCol([
    /^(desc|material|servico|objeto|produto|nome)/,
    /descricao/,
    /objeto/,
  ]);
  const especificacao = findCol([
    /especific/,
    /detalh/,
    /caracteristic/,
    /tecnic/,
    /complement/,
  ]);

  // Em planilhas PCA onde há apenas "Especificação" (sem "Descrição"), usa-a como fonte principal
  if (!descricao && especificacao) {
    descricao = especificacao;
  }

  return {
    sheetName,
    selectedSheets: selectedSheets ?? [sheetName],
    headerRowIndex,
    numeroItem: findCol([/^(item|n[°º]?|num|numero|codigo|ord)/, /item/]),
    descricao,
    especificacao,
    unidade: findCol([/^(un|unid|und|medida)/, /unidade/]),
    quantidade: findCol([/^(qtd|qtde|quant)/, /quantidade/]),
    valorReferencia: findCol([
      /valor.*(unit|ref|est)/,
      /preco.*(unit|ref|est)/,
      /unitario/,
      /estimado/,
      /referencia/,
    ]),
    catmatCatser: findCol([/catmat/, /catser/, /pdm/, /codigo.*catalogo/]),
  };
}

export async function parseSpreadsheetPreview(
  buffer: Buffer,
  fileName: string,
  requestedSheet?: string,
  requestedHeaderRow?: number
): Promise<SpreadsheetPreview> {
  const { workbook } = await loadWorkbookFromBuffer(buffer, fileName);
  const visibleSheets = workbook.worksheets.filter((ws) => ws.state !== 'hidden');
  const sheetsToInspect = visibleSheets.length > 0 ? visibleSheets : workbook.worksheets;
  const sheets = sheetsToInspect.map((ws) => ws.name);

  if (sheets.length === 0) {
    throw new Error('A planilha enviada não possui abas válidas.');
  }

  const sheetSummaries: SheetSummary[] = [];
  const structByName = new Map<string, ReturnType<typeof detectSheetStructure>>();

  for (const ws of sheetsToInspect) {
    const forced = requestedSheet === ws.name ? requestedHeaderRow : undefined;
    const struct = detectSheetStructure(ws, forced);
    structByName.set(ws.name, struct);
    const looksLikeSummary =
      sheetsToInspect.length > 1 && isLikelySummarySheet(ws.name, struct.headers);
    const recommendedForImport = struct.totalRows > 0 && struct.headers.length >= 2 && !looksLikeSummary;

    sheetSummaries.push({
      name: ws.name,
      headerRowIndex: struct.headerRowIndex,
      headers: struct.headers,
      totalRows: struct.totalRows,
      looksLikeSummary,
      recommendedForImport,
    });
  }

  const recommendedSheets = sheetSummaries
    .filter((s) => s.recommendedForImport)
    .map((s) => s.name);

  const defaultSelectedSheets =
    recommendedSheets.length > 0
      ? recommendedSheets
      : sheetSummaries.filter((s) => s.totalRows > 0).map((s) => s.name);

  const selectedSheet =
    requestedSheet && sheets.includes(requestedSheet)
      ? requestedSheet
      : defaultSelectedSheets[0] ?? sheets[0];

  const activeStruct = structByName.get(selectedSheet)!;
  if (activeStruct.headers.length === 0) {
    throw new Error(
      `Não foi possível identificar cabeçalhos na linha ${activeStruct.headerRowIndex} da aba "${selectedSheet}".`
    );
  }

  const selectedSheets =
    defaultSelectedSheets.length > 0 ? defaultSelectedSheets : [selectedSheet];

  return {
    fileName,
    fileSize: buffer.length,
    sheets,
    sheetSummaries,
    selectedSheet,
    selectedSheets,
    headers: activeStruct.headers,
    previewRows: activeStruct.previewRows,
    totalRows: activeStruct.totalRows,
    suggestedMapping: suggestColumnMapping(
      selectedSheet,
      activeStruct.headerRowIndex,
      activeStruct.headers,
      selectedSheets
    ),
  };
}

export interface ExtractedSheetItem {
  abaOrigem: string;
  numeroItem: string;
  descricaoOriginal: string;
  especificacaoTecnica: string;
  unidade: string;
  quantidade: number;
  valorReferenciaPrevio: number | null;
  catmatCatser: string;
  linhaOriginal: Record<string, string | number | null>;
}

function parseBrazilianNumber(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val)
    .replace(/R\$/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!cleaned) return null;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }
  if (cleaned.includes(',')) {
    const num = Number(cleaned.replace(',', '.'));
    return Number.isFinite(num) ? num : null;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function splitTitleAndSpecification(
  rawDesc: string,
  rawSpec: string
): { titulo: string; especificacao: string } {
  const cleanDesc = rawDesc.trim();
  const cleanSpec = rawSpec.trim();

  if (cleanDesc && cleanSpec && cleanDesc !== cleanSpec) {
    return { titulo: cleanDesc, especificacao: cleanSpec };
  }

  const source = cleanDesc || cleanSpec;
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length > 1) {
    const first = lines[0].slice(0, 140);
    return { titulo: first, especificacao: source };
  }

  if (source.length > 120) {
    const cut = source.slice(0, 120).replace(/\s+\S*$/, '');
    return { titulo: cut || source.slice(0, 120), especificacao: source };
  }

  return { titulo: source, especificacao: cleanSpec };
}

function resolveColIndex(
  headerToCol: Map<string, number>,
  preferredName: string,
  fallbackPatterns: RegExp[]
): number | undefined {
  if (preferredName) {
    const exact = headerToCol.get(preferredName);
    if (exact) return exact;
    const normPref = normalizeHeader(preferredName);
    for (const [hName, idx] of headerToCol.entries()) {
      if (normalizeHeader(hName) === normPref) return idx;
    }
  }
  for (const pat of fallbackPatterns) {
    for (const [hName, idx] of headerToCol.entries()) {
      if (pat.test(normalizeHeader(hName))) return idx;
    }
  }
  return undefined;
}

export async function extractItemsWithMapping(
  buffer: Buffer,
  fileName: string,
  mapping: ColumnMapping
): Promise<ExtractedSheetItem[]> {
  if (!mapping.descricao && !mapping.especificacao) {
    throw new Error(
      'O mapeamento exige a seleção da coluna de Descrição ou Especificação Técnica dos itens.'
    );
  }

  const { workbook } = await loadWorkbookFromBuffer(buffer, fileName);
  const targetSheetNames =
    mapping.selectedSheets && mapping.selectedSheets.length > 0
      ? mapping.selectedSheets
      : [mapping.sheetName];

  const items: ExtractedSheetItem[] = [];
  const multiTab = targetSheetNames.length > 1;

  for (const sheetName of targetSheetNames) {
    const worksheet = workbook.getWorksheet(sheetName);
    if (!worksheet) continue;

    // Detecta cabeçalho específico da aba (usa headerRowIndex sugerido apenas se coincidir com a aba principal)
    const struct = detectSheetStructure(
      worksheet,
      sheetName === mapping.sheetName ? mapping.headerRowIndex : undefined
    );
    if (struct.headers.length === 0) continue;

    const headerToCol = new Map<string, number>();
    struct.headers.forEach((name, idx) => {
      headerToCol.set(name, struct.colIndexes[idx]);
    });

    const numCol = resolveColIndex(headerToCol, mapping.numeroItem, [
      /^(item|n[°º]?|num|numero|codigo|ord)/,
    ]);
    const descCol = resolveColIndex(headerToCol, mapping.descricao, [
      /^(desc|material|servico|objeto|produto|nome)/,
      /descricao/,
      /especific/,
    ]);
    const specCol = resolveColIndex(headerToCol, mapping.especificacao, [
      /especific/,
      /detalh/,
      /caracteristic/,
    ]);
    const unidCol = resolveColIndex(headerToCol, mapping.unidade, [
      /^(un|unid|und|medida)/,
      /unidade/,
    ]);
    const qtdCol = resolveColIndex(headerToCol, mapping.quantidade, [
      /^(qtd|qtde|quant)/,
      /quantidade/,
    ]);
    const refCol = resolveColIndex(headerToCol, mapping.valorReferencia, [
      /valor.*(unit|ref|est)/,
      /preco.*(unit|ref|est)/,
      /unitario/,
    ]);
    const catmatCol = resolveColIndex(headerToCol, mapping.catmatCatser, [
      /catmat/,
      /catser/,
    ]);

    let autoIndex = 1;
    for (let r = struct.headerRowIndex + 1; r <= worksheet.rowCount; r++) {
      const row = worksheet.getRow(r);
      const linhaOriginal: Record<string, string | number | null> = {};
      let hasAnyValue = false;

      struct.headers.forEach((name, idx) => {
        const val = cellToPrimitive(row.getCell(struct.colIndexes[idx]).value);
        linhaOriginal[name] = val;
        if (val !== null && String(val).trim() !== '') {
          hasAnyValue = true;
        }
      });

      if (!hasAnyValue) continue;

      const rawDesc = descCol ? String(cellToPrimitive(row.getCell(descCol).value) ?? '').trim() : '';
      const rawSpec = specCol ? String(cellToPrimitive(row.getCell(specCol).value) ?? '').trim() : '';

      if (!rawDesc && !rawSpec) continue;

      // Ignora linhas de totalizador comuns no rodapé de abas Excel
      const combinedLower = normalizeHeader(`${rawDesc} ${rawSpec}`);
      if (/^(total(\s+geral)?|subtotal)\b/.test(combinedLower)) continue;

      const { titulo, especificacao } = splitTitleAndSpecification(rawDesc, rawSpec);
      const numRaw = numCol ? String(cellToPrimitive(row.getCell(numCol).value) ?? '').trim() : '';
      const rawItemNum = numRaw || String(autoIndex);
      const numeroItem = multiTab ? `${sheetName} · ${rawItemNum}` : rawItemNum;

      const unidadeRaw = unidCol
        ? String(cellToPrimitive(row.getCell(unidCol).value) ?? '').trim()
        : '';
      const qtdParsed = qtdCol ? parseBrazilianNumber(cellToPrimitive(row.getCell(qtdCol).value)) : null;
      const refParsed = refCol ? parseBrazilianNumber(cellToPrimitive(row.getCell(refCol).value)) : null;
      const catmatRaw = catmatCol
        ? String(cellToPrimitive(row.getCell(catmatCol).value) ?? '').trim()
        : '';

      items.push({
        abaOrigem: sheetName,
        numeroItem,
        descricaoOriginal: titulo,
        especificacaoTecnica: especificacao,
        unidade: (unidadeRaw || 'UN').toUpperCase(),
        quantidade: qtdParsed !== null && qtdParsed > 0 ? qtdParsed : 1,
        valorReferenciaPrevio: refParsed,
        catmatCatser: catmatRaw,
        linhaOriginal,
      });
      autoIndex++;
    }
  }

  if (items.length === 0) {
    throw new Error(
      'Nenhum item válido foi encontrado nas abas selecionadas após aplicar o mapeamento de colunas.'
    );
  }

  return items;
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F294A' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 24;
}

function addSourcesAndMemorySheets(
  workbook: ExcelJS.Workbook,
  research: Research,
  items: ResearchItem[],
  quotesByItem: Map<number, PriceQuote[]>
): void {
  const existingFontes = workbook.getWorksheet('FONTES');
  if (existingFontes) workbook.removeWorksheet(existingFontes.id);
  const fontesSheet = workbook.addWorksheet('FONTES');

  fontesSheet.columns = [
    { header: 'Item Pesquisa', key: 'numeroItem', width: 18 },
    { header: 'Órgão Contratante', key: 'orgaoNome', width: 36 },
    { header: 'CNPJ', key: 'orgaoCnpj', width: 20 },
    { header: 'UF', key: 'uf', width: 6 },
    { header: 'Município', key: 'municipio', width: 20 },
    { header: 'Processo / Contratação', key: 'numeroProcesso', width: 22 },
    { header: 'Edital', key: 'numeroEdital', width: 18 },
    { header: 'Modalidade', key: 'modalidade', width: 22 },
    { header: 'Data Contratação', key: 'dataContratacao', width: 16 },
    { header: 'Tipo de Preço', key: 'tipoPreco', width: 20 },
    { header: 'Descrição PNCP', key: 'descricaoPncp', width: 44 },
    { header: 'Unidade', key: 'unidadeFornecimento', width: 14 },
    { header: 'Valor Unitário (R$)', key: 'valorUnitario', width: 18 },
    { header: 'Compatibilidade', key: 'compatibilidade', width: 24 },
    { header: 'Similaridade (%)', key: 'similaridade', width: 16 },
    { header: 'Status Validação', key: 'statusValidacao', width: 16 },
    { header: 'Justificativa / Critério', key: 'justificativa', width: 32 },
    { header: 'Link PNCP', key: 'linkPncp', width: 45 },
  ];
  styleHeaderRow(fontesSheet.getRow(1));

  for (const item of items) {
    const quotes = quotesByItem.get(item.id) ?? [];
    for (const q of quotes) {
      const row = fontesSheet.addRow({
        numeroItem: item.numeroItem,
        orgaoNome: q.orgaoNome,
        orgaoCnpj: q.orgaoCnpj,
        uf: q.uf,
        municipio: q.municipio,
        numeroProcesso: q.numeroProcesso,
        numeroEdital: q.numeroEdital ?? '—',
        modalidade: q.modalidade,
        dataContratacao: formatDateBR(q.dataContratacao),
        tipoPreco: formatPriceTypeLabel(q.tipoPreco),
        descricaoPncp: q.descricaoPncp,
        unidadeFornecimento: q.unidadeFornecimento,
        valorUnitario: q.valorUnitario,
        compatibilidade: formatCompatibilityLabel(q.compatibilidadeClasse),
        similaridade: q.similaridadeScore,
        statusValidacao: q.statusValidacao.toUpperCase(),
        justificativa: q.justificativaRevisao ?? q.criterioDiscrepancia ?? '—',
        linkPncp: q.linkPncp,
      });
      row.getCell('valorUnitario').numFmt = 'R$ #,##0.00';
    }
  }

  const existingMem = workbook.getWorksheet('MEMÓRIA DE CÁLCULO');
  if (existingMem) workbook.removeWorksheet(existingMem.id);
  const memSheet = workbook.addWorksheet('MEMÓRIA DE CÁLCULO');

  memSheet.addRow([`Pesquisa: ${research.codigo} — ${research.titulo}`]);
  memSheet.addRow([`Objeto: ${research.objeto}`]);
  memSheet.addRow([`Responsável: ${research.responsavelNome} (${research.responsavelEmail})`]);
  memSheet.addRow([]);

  const headerRow = memSheet.addRow([
    'Item',
    'Aba Origem',
    'Descrição',
    'Unidade',
    'Quantidade',
    'Encontrados',
    'Aprovados',
    'Rejeitados',
    'Média (R$)',
    'Mediana (R$)',
    'Menor Preço (R$)',
    'Maior Preço (R$)',
    'Desvio Padrão',
    'CV (%)',
    'Metodologia',
    'Valor Unit. Referência (R$)',
    'Valor Total Referência (R$)',
    'Critério de Discrepantes',
  ]);
  styleHeaderRow(headerRow);

  memSheet.columns = [
    { width: 16 },
    { width: 20 },
    { width: 38 },
    { width: 12 },
    { width: 12 },
    { width: 13 },
    { width: 12 },
    { width: 12 },
    { width: 15 },
    { width: 15 },
    { width: 16 },
    { width: 16 },
    { width: 15 },
    { width: 12 },
    { width: 26 },
    { width: 22 },
    { width: 22 },
    { width: 42 },
  ];

  for (const item of items) {
    const st = item.estatisticas;
    const refUnit = item.valorReferenciaFinal ?? st?.valorReferenciaSugerido ?? null;
    const refTotal = refUnit !== null ? Number((refUnit * item.quantidade).toFixed(2)) : null;

    const r = memSheet.addRow([
      item.numeroItem,
      item.abaOrigem || '—',
      item.descricaoOriginal,
      item.unidade,
      item.quantidade,
      st?.totalEncontrados ?? 0,
      st?.totalValidos ?? 0,
      st?.totalRejeitados ?? 0,
      st?.media ?? null,
      st?.mediana ?? null,
      st?.menorPreco ?? null,
      st?.maiorPreco ?? null,
      st?.desvioPadrao ?? null,
      st?.coeficienteVariacao ?? null,
      formatMethodologyLabel(item.metodologiaSelecionada),
      refUnit,
      refTotal,
      st?.criterioOutliers ?? '—',
    ]);
    [9, 10, 11, 12, 16, 17].forEach((colIdx) => {
      const cell = r.getCell(colIdx);
      if (typeof cell.value === 'number') {
        cell.numFmt = 'R$ #,##0.00';
      }
    });
  }
}

export async function generateExcelExport(params: {
  mode: 'original_preenchida' | 'precos_encontrados' | 'memoria_calculo' | 'consolidada';
  research: Research;
  items: ResearchItem[];
  quotesByItem: Map<number, PriceQuote[]>;
  originalBuffer?: Buffer | null;
  originalFileName?: string | null;
}): Promise<Buffer> {
  const { mode, research, items, quotesByItem, originalBuffer, originalFileName } = params;

  if (mode === 'original_preenchida' && originalBuffer && originalFileName?.toLowerCase().endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(originalBuffer as unknown as ArrayBuffer);

    const targetSheets =
      research.mapeamentoColunas?.selectedSheets && research.mapeamentoColunas.selectedSheets.length > 0
        ? research.mapeamentoColunas.selectedSheets
        : [research.mapeamentoColunas?.sheetName || wb.worksheets[0]?.name || ''];

    for (const sName of targetSheets) {
      const ws = wb.getWorksheet(sName);
      if (!ws) continue;
      const sheetItems = items.filter((it) => !it.abaOrigem || it.abaOrigem === sName);
      if (sheetItems.length === 0) continue;

      const struct = detectSheetStructure(
        ws,
        sName === research.mapeamentoColunas?.sheetName
          ? research.mapeamentoColunas?.headerRowIndex
          : undefined
      );
      const headerRow = ws.getRow(struct.headerRowIndex);
      const lastCol = headerRow.cellCount;
      const extraCols = [
        'PPI - Valor Unitário Ref. (R$)',
        'PPI - Valor Total Ref. (R$)',
        'PPI - Mediana (R$)',
        'PPI - Média (R$)',
        'PPI - Menor Preço (R$)',
        'PPI - Cotações Aprovadas',
      ];
      const startCol = lastCol + 1;
      extraCols.forEach((label, offset) => {
        const cell = headerRow.getCell(startCol + offset);
        cell.value = label;
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F294A' } };
      });

      let seqIdx = 0;
      for (let r = struct.headerRowIndex + 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        let hasText = false;
        row.eachCell((c) => {
          if (String(cellToPrimitive(c.value) ?? '').trim()) hasText = true;
        });
        if (!hasText) continue;

        const item = sheetItems[seqIdx];
        if (item) {
          seqIdx++;
          const refUnit = item.valorReferenciaFinal ?? item.estatisticas?.valorReferenciaSugerido ?? null;
          const refTotal = refUnit !== null ? Number((refUnit * item.quantidade).toFixed(2)) : null;
          const vals = [
            refUnit,
            refTotal,
            item.estatisticas?.mediana ?? null,
            item.estatisticas?.media ?? null,
            item.estatisticas?.menorPreco ?? null,
            item.estatisticas?.totalValidos ?? 0,
          ];
          vals.forEach((v, offset) => {
            const c = row.getCell(startCol + offset);
            c.value = v;
            if (typeof v === 'number' && offset < 5) {
              c.numFmt = 'R$ #,##0.00';
            }
          });
        }
      }
    }

    addSourcesAndMemorySheets(wb, research, items, quotesByItem);
    const arrBuf = await wb.xlsx.writeBuffer();
    return Buffer.from(arrBuf);
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Preço Público Inteligente – PPI';
  workbook.created = new Date();

  if (mode === 'consolidada' || mode === 'original_preenchida') {
    const resumo = workbook.addWorksheet('PESQUISA CONSOLIDADA');
    resumo.columns = [
      { header: 'Item', key: 'numeroItem', width: 18 },
      { header: 'Aba Origem', key: 'abaOrigem', width: 20 },
      { header: 'Descrição', key: 'descricao', width: 42 },
      { header: 'Especificação Técnica', key: 'especificacao', width: 46 },
      { header: 'Unidade', key: 'unidade', width: 12 },
      { header: 'Qtd.', key: 'quantidade', width: 10 },
      { header: 'Valor Prévio (R$)', key: 'previo', width: 18 },
      { header: 'Cotações PNCP', key: 'encontrados', width: 14 },
      { header: 'Aprovadas', key: 'validos', width: 12 },
      { header: 'Média (R$)', key: 'media', width: 16 },
      { header: 'Mediana (R$)', key: 'mediana', width: 16 },
      { header: 'Menor Preço (R$)', key: 'menor', width: 16 },
      { header: 'Valor Ref. Selecionado (R$)', key: 'refUnit', width: 22 },
      { header: 'Valor Total Estimado (R$)', key: 'refTotal', width: 22 },
    ];
    styleHeaderRow(resumo.getRow(1));

    for (const item of items) {
      const refUnit = item.valorReferenciaFinal ?? item.estatisticas?.valorReferenciaSugerido ?? null;
      const refTotal = refUnit !== null ? Number((refUnit * item.quantidade).toFixed(2)) : null;
      const r = resumo.addRow({
        numeroItem: item.numeroItem,
        abaOrigem: item.abaOrigem || '—',
        descricao: item.descricaoOriginal,
        especificacao: item.especificacaoTecnica,
        unidade: item.unidade,
        quantidade: item.quantidade,
        previo: item.valorReferenciaPrevio,
        encontrados: item.estatisticas?.totalEncontrados ?? 0,
        validos: item.estatisticas?.totalValidos ?? 0,
        media: item.estatisticas?.media ?? null,
        mediana: item.estatisticas?.mediana ?? null,
        menor: item.estatisticas?.menorPreco ?? null,
        refUnit,
        refTotal,
      });
      ['previo', 'media', 'mediana', 'menor', 'refUnit', 'refTotal'].forEach((k) => {
        const cell = r.getCell(k);
        if (typeof cell.value === 'number') cell.numFmt = 'R$ #,##0.00';
      });
    }
  }

  if (mode === 'precos_encontrados') {
    const pricesWs = workbook.addWorksheet('PREÇOS ENCONTRADOS');
    pricesWs.columns = [
      { header: 'Item', key: 'item', width: 16 },
      { header: 'Descrição Pesquisa', key: 'descItem', width: 34 },
      { header: 'Órgão', key: 'orgao', width: 34 },
      { header: 'UF', key: 'uf', width: 6 },
      { header: 'Município', key: 'municipio', width: 18 },
      { header: 'Descrição PNCP', key: 'descPncp', width: 42 },
      { header: 'Tipo de Preço', key: 'tipoPreco', width: 18 },
      { header: 'Valor Unit. (R$)', key: 'valorUnit', width: 16 },
      { header: 'Data', key: 'data', width: 14 },
      { header: 'Compatibilidade', key: 'compat', width: 24 },
      { header: 'Score (%)', key: 'score', width: 12 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Link PNCP', key: 'link', width: 42 },
    ];
    styleHeaderRow(pricesWs.getRow(1));
    for (const item of items) {
      for (const q of quotesByItem.get(item.id) ?? []) {
        const r = pricesWs.addRow({
          item: item.numeroItem,
          descItem: item.descricaoOriginal,
          orgao: q.orgaoNome,
          uf: q.uf,
          municipio: q.municipio,
          descPncp: q.descricaoPncp,
          tipoPreco: formatPriceTypeLabel(q.tipoPreco),
          valorUnit: q.valorUnitario,
          data: formatDateBR(q.dataContratacao),
          compat: formatCompatibilityLabel(q.compatibilidadeClasse),
          score: q.similaridadeScore,
          status: q.statusValidacao,
          link: q.linkPncp,
        });
        r.getCell('valorUnit').numFmt = 'R$ #,##0.00';
      }
    }
  }

  addSourcesAndMemorySheets(workbook, research, items, quotesByItem);
  const arrBuf = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}
