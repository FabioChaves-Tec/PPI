import { getDb } from '../db/database.ts';
import type {
  ExtractedSpecs,
  PriceQuote,
  SearchParameters,
  StatisticalMethodology,
} from '../../src/shared/types.ts';
import {
  compareTechnicalSpecs,
  computeEmbedding,
  extractSpecsHybrid,
} from './comparisonEngine.ts';
import { PNCPService } from './pncpService.ts';
import { WebMarketService } from './webMarketService.ts';
import { calculateItemStatistics, detectOutliers } from './pricingEngine.ts';
import { recordAudit } from './auditService.ts';

const pncpService = new PNCPService();
const webMarketService = new WebMarketService();

export function mapQuoteRow(r: Record<string, unknown>): PriceQuote {
  return {
    id: Number(r.id),
    itemId: Number(r.item_id),
    orgaoNome: String(r.orgao_nome),
    orgaoCnpj: String(r.orgao_cnpj ?? ''),
    uf: String(r.uf ?? ''),
    municipio: String(r.municipio ?? ''),
    numeroProcesso: String(r.numero_processo ?? ''),
    numeroEdital: r.numero_edital ? String(r.numero_edital) : null,
    numeroItemPncp: String(r.numero_item_pncp ?? ''),
    descricaoPncp: String(r.descricao_pncp),
    quantidade: r.quantidade !== null && r.quantidade !== undefined ? Number(r.quantidade) : null,
    unidadeFornecimento: String(r.unidade_fornecimento ?? ''),
    valorUnitario: Number(r.valor_unitario),
    valorTotal: r.valor_total !== null && r.valor_total !== undefined ? Number(r.valor_total) : null,
    dataContratacao: String(r.data_contratacao ?? ''),
    modalidade: String(r.modalidade ?? ''),
    situacaoContratacao: String(r.situacao_contratacao ?? ''),
    tipoPreco: r.tipo_preco as PriceQuote['tipoPreco'],
    fonteEndpoint: String(r.fonte_endpoint),
    linkPncp: String(r.link_pncp),
    compatibilidadeClasse: r.compatibilidade_classe as PriceQuote['compatibilidadeClasse'],
    similaridadeScore: Number(r.similaridade_score),
    divergencias: JSON.parse(String(r.divergencias_json || '[]')),
    atributosComparados: JSON.parse(String(r.atributos_comparados_json || '[]')),
    statusValidacao: r.status_validacao as PriceQuote['statusValidacao'],
    discrepanteFlag: Boolean(r.discrepante_flag),
    criterioDiscrepancia: r.criterio_discrepancia ? String(r.criterio_discrepancia) : null,
    justificativaRevisao: r.justificativa_revisao ? String(r.justificativa_revisao) : null,
    revisadoPorEmail: r.revisado_por_email ? String(r.revisado_por_email) : null,
    revisadoEm: r.revisado_em ? String(r.revisado_em) : null,
  };
}

export function recalculateAndPersistItemStats(
  itemId: number,
  methodology?: StatisticalMethodology
): void {
  const db = getDb();
  const itemRow = db
    .prepare(`SELECT metodologia_selecionada FROM research_items WHERE id = ?`)
    .get(itemId) as { metodologia_selecionada: StatisticalMethodology } | undefined;
  if (!itemRow) return;

  const activeMethodology = methodology ?? itemRow.metodologia_selecionada ?? 'mediana';
  const quoteRows = db
    .prepare(`SELECT * FROM price_quotes WHERE item_id = ? ORDER BY similaridade_score DESC, valor_unitario ASC`)
    .all(itemId) as Record<string, unknown>[];

  const quotes = quoteRows.map(mapQuoteRow);

  // Atualiza sinalização de discrepantes com base no conjunto ativo
  const activeForOutliers = quotes.filter(
    (q) => q.statusValidacao !== 'rejeitado' && q.compatibilidadeClasse !== 'D'
  );
  const outlierResult = detectOutliers(activeForOutliers);
  const updateOutlier = db.prepare(
    `UPDATE price_quotes SET discrepante_flag = ?, criterio_discrepancia = ? WHERE id = ?`
  );
  for (const q of quotes) {
    const flag = outlierResult.flags.get(q.id);
    updateOutlier.run(flag?.isOutlier ? 1 : 0, flag?.reason ?? null, q.id);
  }

  const stats = calculateItemStatistics(quotes, activeMethodology);
  const finalRef = stats.valorReferenciaSugerido;

  db.prepare(`
    UPDATE research_items
    SET metodologia_selecionada = ?,
        estatisticas_json = ?,
        valor_referencia_final = ?
    WHERE id = ?
  `).run(activeMethodology, JSON.stringify(stats), finalRef, itemId);
}

export async function runResearchJobAsync(
  jobId: number,
  researchId: number,
  userId: number,
  userEmail: string
): Promise<void> {
  const db = getDb();

  try {
    const researchRow = db
      .prepare(`SELECT * FROM researches WHERE id = ?`)
      .get(researchId) as Record<string, unknown> | undefined;
    if (!researchRow) {
      throw new Error('Pesquisa não encontrada.');
    }

    const searchParams = JSON.parse(String(researchRow.parametros_json)) as SearchParameters;
    const itemRows = db
      .prepare(`SELECT * FROM research_items WHERE research_id = ? ORDER BY id ASC`)
      .all(researchId) as Record<string, unknown>[];

    db.prepare(`
      UPDATE research_jobs
      SET status = 'executando', total_itens = ?, itens_processados = 0, mensagem_atual = 'Iniciando consulta às APIs oficiais do PNCP...'
      WHERE id = ?
    `).run(itemRows.length, jobId);

    db.prepare(`UPDATE researches SET status = 'pesquisando', atualizado_em = datetime('now') WHERE id = ?`).run(researchId);

    let processed = 0;

    for (const row of itemRows) {
      const itemId = Number(row.id);
      const desc = String(row.descricao_original);
      const espec = String(row.especificacao_tecnica ?? '');
      const unid = String(row.unidade ?? 'UN');
      const catmat = String(row.catmat_catser ?? '');

      db.prepare(`
        UPDATE research_jobs
        SET mensagem_atual = ?
        WHERE id = ?
      `).run(`Analisando item ${row.numero_item}: ${desc.slice(0, 60)}...`, jobId);

      db.prepare(`UPDATE research_items SET status_pesquisa = 'pesquisando' WHERE id = ?`).run(itemId);

      // 1. Extração híbrida de especificações e embedding opcional
      const expectedText = `${desc} ${espec}`.trim();
      const specs: ExtractedSpecs = await extractSpecsHybrid(desc, espec, unid);
      const expectedEmbedding = await computeEmbedding(expectedText);

      db.prepare(`
        UPDATE research_items
        SET atributos_extraidos_json = ?, embedding_json = ?
        WHERE id = ?
      `).run(
        JSON.stringify(specs),
        expectedEmbedding ? JSON.stringify(expectedEmbedding) : null,
        itemId
      );

      // 2. Consulta real no PNCP
      const itemSearchParams: SearchParameters = {
        ...searchParams,
        catmatCatser: catmat || searchParams.catmatCatser,
      };
      const pncpOutcome = await pncpService.searchPricesForItem({
        keywords: specs.palavrasChaveBusca,
        descricao: desc,
        especificacao: espec,
        searchParams: itemSearchParams,
      });

      // Limpa cotações anteriores desse item ao reexecutar
      db.prepare(`DELETE FROM price_quotes WHERE item_id = ?`).run(itemId);

      // 3. Compara cada resultado PNCP com o motor técnico
      const insertQuote = db.prepare(`
        INSERT INTO price_quotes (
          item_id, orgao_nome, orgao_cnpj, uf, municipio, numero_processo, numero_edital,
          numero_item_pncp, descricao_pncp, quantidade, unidade_fornecimento,
          valor_unitario, valor_total, data_contratacao, modalidade, situacao_contratacao,
          tipo_preco, fonte_endpoint, link_pncp, compatibilidade_classe, similaridade_score,
          divergencias_json, atributos_comparados_json, status_validacao
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      let persistedCount = 0;

      for (const cand of pncpOutcome.candidates) {
        const candEmbedding = expectedEmbedding
          ? await computeEmbedding(cand.descricaoPncp)
          : null;

        const evaluation = compareTechnicalSpecs({
          expectedText,
          expectedSpecs: specs,
          expectedEmbedding,
          candidateDescription: cand.descricaoPncp,
          candidateUnit: cand.unidadeFornecimento,
          candidateEmbedding: candEmbedding,
        });

        // Descarta registros de categoria/produto sem relação com o item pesquisado
        if (!evaluation.anchorMatch) {
          continue;
        }

        // Nunca aprovar automaticamente itens classe D ou C; classe A entra como pendente para validação humana rastreável
        insertQuote.run(
          itemId,
          cand.orgaoNome,
          cand.orgaoCnpj,
          cand.uf,
          cand.municipio,
          cand.numeroProcesso,
          cand.numeroEdital,
          cand.numeroItemPncp,
          cand.descricaoPncp,
          cand.quantidade,
          cand.unidadeFornecimento,
          cand.valorUnitario,
          cand.valorTotal,
          cand.dataContratacao,
          cand.modalidade,
          cand.situacaoContratacao,
          cand.tipoPreco,
          cand.fonteEndpoint,
          cand.linkPncp,
          evaluation.classe,
          evaluation.score,
          JSON.stringify(evaluation.divergencias),
          JSON.stringify(evaluation.atributosComparados),
          'pendente'
        );
        persistedCount++;
      }

      const combinedAvisos = [...pncpOutcome.avisos];

      // 3B. Fallback automático obrigatório: se não encontrou item compatível no PNCP, busca sempre em sites de venda
      if (persistedCount === 0) {
        db.prepare(`
          UPDATE research_jobs
          SET mensagem_atual = ?
          WHERE id = ?
        `).run(
          `Item ${row.numeroItem} não localizado no PNCP; buscando em sites de venda...`,
          jobId
        );

        const webOutcome = await webMarketService.searchRetailPrices({
          descricao: desc,
          especificacao: espec,
          specs,
          maxResultados: itemSearchParams.maxResultadosPorItem,
        });

        let webPersisted = 0;
        for (const cand of webOutcome.candidates) {
          const candEmbedding = expectedEmbedding
            ? await computeEmbedding(cand.descricaoPncp)
            : null;

          const evaluation = compareTechnicalSpecs({
            expectedText,
            expectedSpecs: specs,
            expectedEmbedding,
            candidateDescription: cand.descricaoPncp,
            candidateUnit: cand.unidadeFornecimento,
            candidateEmbedding: candEmbedding,
          });

          if (!evaluation.anchorMatch) {
            continue;
          }

          insertQuote.run(
            itemId,
            cand.orgaoNome,
            cand.orgaoCnpj,
            cand.uf,
            cand.municipio,
            cand.numeroProcesso,
            cand.numeroEdital,
            cand.numeroItemPncp,
            cand.descricaoPncp,
            cand.quantidade,
            cand.unidadeFornecimento,
            cand.valorUnitario,
            cand.valorTotal,
            cand.dataContratacao,
            cand.modalidade,
            cand.situacaoContratacao,
            cand.tipoPreco,
            cand.fonteEndpoint,
            cand.linkPncp,
            evaluation.classe,
            evaluation.score,
            JSON.stringify(evaluation.divergencias),
            JSON.stringify(evaluation.atributosComparados),
            'pendente'
          );
          persistedCount++;
          webPersisted++;
        }

        if (webPersisted > 0) {
          combinedAvisos.push(
            'Item não localizado no PNCP; preços coletados automaticamente em sítios eletrônicos de venda (IN SEGES/ME nº 65/2021, Art. 5º, III).'
          );
        } else {
          combinedAvisos.push(...webOutcome.avisos);
        }
      }

      // 4. Recalcula estatísticas e sinaliza discrepantes
      recalculateAndPersistItemStats(itemId);

      const finalStatus = persistedCount > 0 ? 'concluido' : 'sem_resultados';
      const obs = combinedAvisos.length > 0 ? combinedAvisos.join(' | ') : null;

      db.prepare(`
        UPDATE research_items
        SET status_pesquisa = ?, observacao_erro = ?
        WHERE id = ?
      `).run(finalStatus, obs, itemId);

      processed++;
      db.prepare(`UPDATE research_jobs SET itens_processados = ? WHERE id = ?`).run(
        processed,
        jobId
      );
    }

    db.prepare(`
      UPDATE research_jobs
      SET status = 'concluido', mensagem_atual = 'Pesquisa PNCP finalizada. Aguardando validação técnica.', concluido_em = datetime('now')
      WHERE id = ?
    `).run(jobId);

    db.prepare(`
      UPDATE researches
      SET status = 'em_revisao', atualizado_em = datetime('now')
      WHERE id = ?
    `).run(researchId);

    recordAudit({
      userId,
      userEmail,
      acao: 'PNCP_SEARCH_COMPLETED',
      entidade: 'researches',
      entidadeId: researchId,
      depois: { totalItens: itemRows.length },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro desconhecido no processamento';
    db.prepare(`
      UPDATE research_jobs
      SET status = 'erro', erro_detalhe = ?, mensagem_atual = 'Falha ao executar pesquisa no PNCP', concluido_em = datetime('now')
      WHERE id = ?
    `).run(msg, jobId);

    db.prepare(`
      UPDATE researches
      SET status = 'erro', atualizado_em = datetime('now')
      WHERE id = ?
    `).run(researchId);

    recordAudit({
      userId,
      userEmail,
      acao: 'PNCP_SEARCH_FAILED',
      entidade: 'researches',
      entidadeId: researchId,
      justificativa: msg,
    });
  }
}
