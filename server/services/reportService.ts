import PDFDocument from 'pdfkit';
import type {
  OrgSettings,
  PriceQuote,
  Research,
  ResearchItem,
} from '../../src/shared/types.ts';
import {
  formatBRL,
  formatCompatibilityLabel,
  formatDateBR,
  formatDateTimeBR,
  formatMethodologyLabel,
  formatNumberBR,
  formatPriceTypeLabel,
} from '../../src/lib/formatters.ts';

function ensureSpace(doc: PDFKit.PDFDocument, neededHeight: number): void {
  if (doc.y + neededHeight > doc.page.height - 55) {
    doc.addPage();
  }
}

export async function generateTechnicalPdfReport(params: {
  org: OrgSettings;
  research: Research;
  items: ResearchItem[];
  quotesByItem: Map<number, PriceQuote[]>;
}): Promise<Buffer> {
  const { org, research, items, quotesByItem } = params;

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      bufferPages: true,
      info: {
        Title: `Relatório Técnico de Pesquisa de Preços - ${research.codigo}`,
        Author: `${research.responsavelNome} (${org.nomeOrgao})`,
        Subject: research.objeto,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - 84;
    const navy = '#0F294A';
    const slate = '#334155';
    const muted = '#64748B';
    const border = '#CBD5E1';

    // Cabeçalho Institucional
    if (org.logoBase64 && org.logoBase64.startsWith('data:image/')) {
      try {
        const b64 = org.logoBase64.split(',')[1];
        if (b64) {
          doc.image(Buffer.from(b64, 'base64'), 42, 38, { fit: [48, 48] });
        }
      } catch {
        // Ignora imagem inválida
      }
    }

    const headerX = org.logoBase64 ? 102 : 42;
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(13)
      .text(org.nomeOrgao.toUpperCase(), headerX, 40, { width: pageWidth - (headerX - 42) });

    doc
      .fillColor(muted)
      .font('Helvetica')
      .fontSize(9)
      .text(
        `CNPJ: ${org.cnpjOrgao || 'Não informado'}  |  ${org.municipioPadrao}/${org.ufPadrao}  |  Sistema: Preço Público Inteligente (PPI)`,
        headerX,
        doc.y + 2
      );

    doc.moveDown(0.8);
    doc
      .moveTo(42, doc.y)
      .lineTo(42 + pageWidth, doc.y)
      .strokeColor(navy)
      .lineWidth(1.5)
      .stroke();

    doc.moveDown(0.8);
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(15)
      .text('RELATÓRIO TÉCNICO DE PESQUISA E FORMAÇÃO DE PREÇOS PÚBLICOS');
    doc
      .fillColor(slate)
      .font('Helvetica')
      .fontSize(10)
      .text(`Pesquisa nº ${research.codigo} — ${research.titulo}`);

    doc.moveDown(0.8);

    // 1 a 6: Bloco de Identificação e Parâmetros
    const metaRows: [string, string][] = [
      ['1. Órgão Solicitante', `${org.nomeOrgao} (${org.municipioPadrao}/${org.ufPadrao})`],
      ['2. Identificação da Pesquisa', `${research.codigo} — ${research.titulo}`],
      ['3. Objeto da Pesquisa', research.objeto],
      ['4. Data de Realização / Emissão', `${formatDateTimeBR(research.criadoEm)} (Emissão: ${formatDateTimeBR(new Date().toISOString())})`],
      ['5. Metodologia e Referência Normativa', `${org.normativoPadrao} (${formatMethodologyLabel(org.metodologiaPadrao)})`],
      [
        '6. Parâmetros de Pesquisa PNCP',
        `UFs: ${research.parametros.ufList.length > 0 ? research.parametros.ufList.join(', ') : 'Nacional'} | Prioridade Norte: ${
          research.parametros.priorizarNorte ? 'Sim' : 'Não'
        } | Período: ${formatDateBR(research.parametros.dataInicial)} a ${formatDateBR(
          research.parametros.dataFinal
        )} | Atas: ${research.parametros.incluirAtas ? 'Sim' : 'Não'} | Contratos: ${
          research.parametros.incluirContratos ? 'Sim' : 'Não'
        }`,
      ],
      ['Responsável pela Pesquisa', `${research.responsavelNome} (${research.responsavelEmail})`],
    ];

    for (const [label, val] of metaRows) {
      ensureSpace(doc, 28);
      doc.fillColor(navy).font('Helvetica-Bold').fontSize(9).text(label, 42);
      doc.fillColor(slate).font('Helvetica').fontSize(9.5).text(val, 42, doc.y, { width: pageWidth });
      doc.moveDown(0.35);
    }

    doc.moveDown(0.4);

    // 7 e 12-14: Quadro Consolidado de Itens e Memória de Cálculo Resumida
    ensureSpace(doc, 60);
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(11)
      .text('7. RELAÇÃO DOS ITENS E VALORES DE REFERÊNCIA SELECIONADOS');
    doc.moveDown(0.4);

    let totalGeral = 0;

    for (const item of items) {
      ensureSpace(doc, 110);
      const st = item.estatisticas;
      const refUnit = item.valorReferenciaFinal ?? st?.valorReferenciaSugerido ?? null;
      const refTotal = refUnit !== null ? refUnit * item.quantidade : null;
      if (refTotal !== null) totalGeral += refTotal;

      doc
        .rect(42, doc.y, pageWidth, 18)
        .fill('#F1F5F9');
      doc
        .fillColor(navy)
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .text(
          `Item ${item.numeroItem}: ${item.descricaoOriginal} (${item.quantidade} ${item.unidade})`,
          48,
          doc.y + 4,
          { width: pageWidth - 12 }
        );
      doc.y += 22;

      if (item.especificacaoTecnica) {
        doc
          .fillColor(muted)
          .font('Helvetica')
          .fontSize(8.5)
          .text(`Especificação: ${item.especificacaoTecnica}`, 42, doc.y, { width: pageWidth });
        doc.moveDown(0.25);
      }

      doc
        .fillColor(slate)
        .font('Helvetica')
        .fontSize(8.5)
        .text(
          `Memória de Cálculo: Encontrados=${st?.totalEncontrados ?? 0} | Aprovados=${
            st?.totalValidos ?? 0
          } | Rejeitados=${st?.totalRejeitados ?? 0} | Média=${formatBRL(
            st?.media
          )} | Mediana=${formatBRL(st?.mediana)} | Menor=${formatBRL(
            st?.menorPreco
          )} | Maior=${formatBRL(st?.maiorPreco)} | Desvio Padrão=${formatNumberBR(
            st?.desvioPadrao
          )} | CV=${st?.coeficienteVariacao !== null && st?.coeficienteVariacao !== undefined ? `${formatNumberBR(st.coeficienteVariacao)}%` : '—'}`,
          42,
          doc.y,
          { width: pageWidth }
        );

      doc
        .fillColor(navy)
        .font('Helvetica-Bold')
        .fontSize(9)
        .text(
          `Metodologia: ${formatMethodologyLabel(item.metodologiaSelecionada)}  |  Valor Unitário de Referência: ${formatBRL(
            refUnit
          )}  |  Valor Total Estimado: ${formatBRL(refTotal)}`,
          42,
          doc.y + 2,
          { width: pageWidth }
        );

      if (st?.criterioOutliers) {
        doc
          .fillColor(muted)
          .font('Helvetica')
          .fontSize(8)
          .text(`Critério de discrepantes: ${st.criterioOutliers}`, 42, doc.y + 2, {
            width: pageWidth,
          });
      }

      doc.moveDown(0.5);

      // 8, 9, 10, 11: Fontes Consultadas (Aprovadas e Rejeitadas com justificativas)
      const quotes = quotesByItem.get(item.id) ?? [];
      if (quotes.length === 0) {
        doc
          .fillColor(muted)
          .font('Helvetica-Oblique')
          .fontSize(8.5)
          .text('Nenhuma cotação registrada no PNCP para este item até o momento.', 48);
        doc.moveDown(0.5);
      } else {
        for (const q of quotes) {
          ensureSpace(doc, 46);
          const statusTag =
            q.statusValidacao === 'aprovado'
              ? '[APROVADO]'
              : q.statusValidacao === 'rejeitado'
              ? '[REJEITADO]'
              : '[PENDENTE]';
          doc
            .fillColor(q.statusValidacao === 'rejeitado' ? '#B91C1C' : navy)
            .font('Helvetica-Bold')
            .fontSize(8.2)
            .text(
              `${statusTag} ${q.orgaoNome} (${q.municipio}/${q.uf}) — CNPJ ${q.orgaoCnpj || 'N/I'} — ${formatBRL(
                q.valorUnitario
              )}/${q.unidadeFornecimento}`,
              48,
              doc.y,
              { width: pageWidth - 10 }
            );
          doc
            .fillColor(slate)
            .font('Helvetica')
            .fontSize(7.8)
            .text(
              `Processo: ${q.numeroProcesso || 'N/I'} | Edital: ${q.numeroEdital || 'N/I'} | ${formatPriceTypeLabel(
                q.tipoPreco
              )} | Data: ${formatDateBR(q.dataContratacao)} | ${formatCompatibilityLabel(
                q.compatibilidadeClasse
              )} (${q.similaridadeScore}%)`,
              48,
              doc.y,
              { width: pageWidth - 10 }
            );
          doc
            .fillColor(muted)
            .font('Helvetica')
            .fontSize(7.6)
            .text(`Descrição PNCP: ${q.descricaoPncp.slice(0, 220)}`, 48, doc.y, {
              width: pageWidth - 10,
            });
          if (q.justificativaRevisao) {
            doc
              .fillColor('#991B1B')
              .font('Helvetica-Bold')
              .fontSize(7.6)
              .text(`Justificativa da decisão: ${q.justificativaRevisao}`, 48, doc.y, {
                width: pageWidth - 10,
              });
          }
          doc
            .fillColor('#1D4ED8')
            .font('Helvetica')
            .fontSize(7.4)
            .text(`Fonte PNCP: ${q.linkPncp}`, 48, doc.y, {
              width: pageWidth - 10,
              link: q.linkPncp,
            });
          doc.moveDown(0.35);
        }
      }

      doc
        .moveTo(42, doc.y)
        .lineTo(42 + pageWidth, doc.y)
        .strokeColor(border)
        .lineWidth(0.5)
        .stroke();
      doc.moveDown(0.5);
    }

    // Resumo Global
    ensureSpace(doc, 130);
    doc.moveDown(0.5);
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(11)
      .text(`VALOR TOTAL GLOBAL ESTIMADO DA PESQUISA: ${formatBRL(totalGeral)}`);

    doc.moveDown(0.7);
    doc
      .rect(42, doc.y, pageWidth, 44)
      .strokeColor(border)
      .lineWidth(0.8)
      .stroke();
    doc
      .fillColor(slate)
      .font('Helvetica')
      .fontSize(8.2)
      .text(
        'Ressalva Legal: Este relatório técnico consolida cotações públicas obtidas diretamente do Portal Nacional de Contratações Públicas (PNCP) e os cálculos estatísticos parametrizados pelo operador. Este documento não constitui aprovação administrativa automática, autorização de despesa ou parecer jurídico.',
        50,
        doc.y + 8,
        { width: pageWidth - 16 }
      );

    doc.moveDown(3.2);
    ensureSpace(doc, 70);
    const sigY = doc.y + 18;
    doc
      .moveTo(130, sigY)
      .lineTo(pageWidth - 46, sigY)
      .strokeColor(slate)
      .lineWidth(0.8)
      .stroke();
    doc
      .fillColor(navy)
      .font('Helvetica-Bold')
      .fontSize(9.5)
      .text(research.responsavelNome, 42, sigY + 6, { align: 'center', width: pageWidth });
    doc
      .fillColor(muted)
      .font('Helvetica')
      .fontSize(8.5)
      .text(
        `Responsável pela Pesquisa — ${org.nomeOrgao} (${research.responsavelEmail})`,
        42,
        sigY + 19,
        { align: 'center', width: pageWidth }
      );

    // Numeração de páginas no rodapé
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor(muted)
        .font('Helvetica')
        .fontSize(8)
        .text(
          `PPI · ${org.nomeOrgao} · Pesquisa ${research.codigo} · Página ${i + 1} de ${range.count}`,
          42,
          doc.page.height - 32,
          { align: 'center', width: pageWidth }
        );
    }

    doc.end();
  });
}
