import type {
  ItemStatistics,
  PriceQuote,
  StatisticalMethodology,
} from '../../src/shared/types.ts';

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(4));
  }
  return Number(sorted[mid].toFixed(4));
}

export function computeMean(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(4));
}

export function computeStdDev(values: number[], mean: number): number | null {
  if (values.length < 2) return 0;
  const variance =
    values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (values.length - 1);
  return Number(Math.sqrt(variance).toFixed(4));
}

export interface OutlierAnalysisResult {
  flags: Map<number, { isOutlier: boolean; reason: string | null }>;
  criterionDescription: string;
}

/**
 * Identifica valores discrepantes usando critério IQR (Tukey 1.5x) quando N >= 4,
 * ou desvio relativo > 50% em relação à mediana quando N == 3, sem excluir automaticamente.
 */
export function detectOutliers(
  quotes: Array<Pick<PriceQuote, 'id' | 'valorUnitario'>>
): OutlierAnalysisResult {
  const flags = new Map<number, { isOutlier: boolean; reason: string | null }>();
  const validQuotes = quotes.filter((q) => Number.isFinite(q.valorUnitario) && q.valorUnitario > 0);

  if (validQuotes.length < 3) {
    for (const q of quotes) {
      flags.set(q.id, { isOutlier: false, reason: null });
    }
    return {
      flags,
      criterionDescription: 'Amostra com menos de 3 preços; análise estatística de discrepantes não aplicável.',
    };
  }

  const values = validQuotes.map((q) => q.valorUnitario).sort((a, b) => a - b);

  if (validQuotes.length === 3) {
    const median = computeMedian(values) ?? values[1];
    for (const q of validQuotes) {
      const diffRatio = median > 0 ? Math.abs(q.valorUnitario - median) / median : 0;
      if (diffRatio > 0.5) {
        flags.set(q.id, {
          isOutlier: true,
          reason: `Desvio superior a 50% em relação à mediana (${(diffRatio * 100).toFixed(1)}%).`,
        });
      } else {
        flags.set(q.id, { isOutlier: false, reason: null });
      }
    }
    return {
      flags,
      criterionDescription: 'Desvio relativo > 50% em relação à mediana (amostra com 3 cotações).',
    };
  }

  const q1 = quantile(values, 0.25);
  const q3 = quantile(values, 0.75);
  const iqr = q3 - q1;
  const lower = q1 - 1.5 * iqr;
  const upper = q3 + 1.5 * iqr;

  for (const q of validQuotes) {
    if (iqr > 0 && (q.valorUnitario < lower || q.valorUnitario > upper)) {
      const dir = q.valorUnitario < lower ? 'abaixo do limite inferior' : 'acima do limite superior';
      flags.set(q.id, {
        isOutlier: true,
        reason: `Discrepante pelo método IQR de Tukey (${dir}: [R$ ${lower.toFixed(2)}, R$ ${upper.toFixed(2)}]).`,
      });
    } else {
      flags.set(q.id, { isOutlier: false, reason: null });
    }
  }

  return {
    flags,
    criterionDescription: `Método IQR de Tukey (1,5×AIQ): intervalo aceito [R$ ${lower.toFixed(2)}; R$ ${upper.toFixed(2)}]. Sinalização apenas informativa até validação humana.`,
  };
}

export function calculateItemStatistics(
  quotes: PriceQuote[],
  methodology: StatisticalMethodology = 'mediana'
): ItemStatistics {
  const approved = quotes.filter((q) => q.statusValidacao === 'aprovado' && q.valorUnitario > 0);
  const rejected = quotes.filter((q) => q.statusValidacao === 'rejeitado');
  const pending = quotes.filter((q) => q.statusValidacao === 'pendente');

  // Se já houver preços aprovados, os cálculos oficiais consideram exclusivamente os aprovados.
  // Se todos ainda estiverem pendentes, calcula prévia sobre os não rejeitados compatíveis (A, B ou C).
  const activePool =
    approved.length > 0
      ? approved
      : quotes.filter(
          (q) =>
            q.statusValidacao !== 'rejeitado' &&
            q.compatibilidadeClasse !== 'D' &&
            q.valorUnitario > 0
        );

  const outlierAnalysis = detectOutliers(activePool);
  const values = activePool.map((q) => q.valorUnitario);

  const media = computeMean(values);
  const mediana = computeMedian(values);
  const menorPreco = values.length > 0 ? Math.min(...values) : null;
  const maiorPreco = values.length > 0 ? Math.max(...values) : null;
  const desvioPadrao = media !== null ? computeStdDev(values, media) : null;
  const coeficienteVariacao =
    media !== null && media > 0 && desvioPadrao !== null
      ? Number(((desvioPadrao / media) * 100).toFixed(2))
      : null;

  const saneadoValues = activePool
    .filter((q) => !outlierAnalysis.flags.get(q.id)?.isOutlier)
    .map((q) => q.valorUnitario);

  let valorReferenciaSugerido: number | null = mediana;
  if (methodology === 'media') {
    valorReferenciaSugerido = media;
  } else if (methodology === 'menor_preco') {
    valorReferenciaSugerido = menorPreco;
  } else if (methodology === 'media_saneada') {
    valorReferenciaSugerido =
      saneadoValues.length > 0 ? computeMean(saneadoValues) : media;
  }

  let discrepantesDetectados = 0;
  for (const flag of outlierAnalysis.flags.values()) {
    if (flag.isOutlier) discrepantesDetectados++;
  }

  return {
    totalEncontrados: quotes.length,
    totalValidos: approved.length,
    totalRejeitados: rejected.length,
    totalPendentes: pending.length,
    media,
    mediana,
    menorPreco,
    maiorPreco,
    desvioPadrao,
    coeficienteVariacao,
    valorReferenciaSugerido:
      valorReferenciaSugerido !== null ? Number(valorReferenciaSugerido.toFixed(2)) : null,
    metodologiaAplicada: methodology,
    criterioOutliers: outlierAnalysis.criterionDescription,
    discrepantesDetectados,
  };
}
