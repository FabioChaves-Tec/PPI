import React, { useEffect, useState } from 'react';
import {
  X,
  ExternalLink,
  Check,
  Ban,
  RotateCcw,
  AlertTriangle,
  SlidersHorizontal,
} from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type {
  PriceQuote,
  ResearchItem,
  StatisticalMethodology,
} from '../shared/types.ts';
import {
  formatBRL,
  formatCompatibilityLabel,
  formatDateBR,
  formatMethodologyLabel,
  formatNumberBR,
  formatPriceTypeLabel,
} from '../lib/formatters.ts';

interface ItemQuotesModalProps {
  api: ApiClient;
  researchId: number;
  itemId: number;
  onClose: () => void;
  onItemUpdated: (item: ResearchItem) => void;
}

export const ItemQuotesModal: React.FC<ItemQuotesModalProps> = ({
  api,
  researchId,
  itemId,
  onClose,
  onItemUpdated,
}) => {
  const [item, setItem] = useState<ResearchItem | null>(null);
  const [quotes, setQuotes] = useState<PriceQuote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<number | null>(null);
  const [approvingClassDId, setApprovingClassDId] = useState<number | null>(null);
  const [justificativa, setJustificativa] = useState('');
  const [savingId, setSavingId] = useState<number | null>(null);
  const [filterClass, setFilterClass] = useState<string>('todos');

  useEffect(() => {
    setLoading(true);
    api
      .get<{ item: ResearchItem; quotes: PriceQuote[] }>(
        `/researches/${researchId}/items/${itemId}/quotes`
      )
      .then((res) => {
        setItem(res.item);
        setQuotes(res.quotes);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar cotações do item.')
      )
      .finally(() => setLoading(false));
  }, [api, researchId, itemId]);

  async function handleChangeMethodology(methodology: StatisticalMethodology) {
    if (!item) return;
    setError(null);
    try {
      const res = await api.patch<{ item: ResearchItem }>(
        `/researches/${researchId}/items/${item.id}/methodology`,
        { methodology }
      );
      setItem(res.item);
      onItemUpdated(res.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao recalcular metodologia.');
    }
  }

  async function handleValidate(
    quoteId: number,
    statusValidacao: 'aprovado' | 'rejeitado' | 'pendente',
    justText?: string
  ) {
    setError(null);
    setSavingId(quoteId);
    try {
      const res = await api.patch<{ quote: PriceQuote; item: ResearchItem }>(
        `/quotes/${quoteId}/validate`,
        { statusValidacao, justificativa: justText }
      );
      setQuotes((prev) => prev.map((q) => (q.id === quoteId ? res.quote : q)));
      setItem(res.item);
      onItemUpdated(res.item);
      setRejectingId(null);
      setApprovingClassDId(null);
      setJustificativa('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao validar preço.');
    } finally {
      setSavingId(null);
    }
  }

  const filteredQuotes = quotes.filter((q) =>
    filterClass === 'todos' ? true : q.compatibilidadeClasse === filterClass
  );

  const st = item?.estatisticas;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex justify-end">
      <div className="w-full max-w-5xl bg-slate-50 h-full overflow-y-auto border-l border-slate-200 flex flex-col">
        {/* Top bar */}
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-500">
              Detalhamento de Fontes de Preço · Item {item?.numeroItem ?? '—'}
            </div>
            <h3 className="text-base font-bold text-slate-900 truncate">
              {item?.descricaoOriginal ?? 'Carregando item...'}
            </h3>
            {item?.especificacaoTecnica && (
              <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                {item.especificacaoTecnica}
              </p>
            )}
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-md shrink-0"
            aria-label="Fechar detalhamento"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 flex-1">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
              {error}
            </div>
          )}

          {loading || !item ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Carregando contratações e memória de cálculo...
            </div>
          ) : (
            <>
              {/* Resumo Estatístico & Metodologia */}
              <div className="bg-white border border-slate-200 rounded-md p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-200">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <span>Quantidade:</span>
                    <strong className="text-slate-900 tabular-nums">
                      {item.quantidade} {item.unidade}
                    </strong>
                    {item.catmatCatser && (
                      <>
                        <span>·</span>
                        <span>CATMAT/CATSER: {item.catmatCatser}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-slate-500" />
                    <label className="text-xs font-medium text-slate-700">
                      Metodologia:
                    </label>
                    <select
                      value={item.metodologiaSelecionada}
                      onChange={(e) =>
                        handleChangeMethodology(e.target.value as StatisticalMethodology)
                      }
                      className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 bg-white text-slate-900"
                    >
                      <option value="mediana">Mediana (sugerida IN 65/2021)</option>
                      <option value="media">Média aritmética</option>
                      <option value="menor_preco">Menor preço</option>
                      <option value="media_saneada">Média saneada (sem discrepantes)</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
                  <div>
                    <div className="text-xs text-slate-500">Encontrados</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {st?.totalEncontrados ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Aprovados</div>
                    <div className="text-base font-bold text-emerald-700 tabular-nums">
                      {st?.totalValidos ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Média</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatBRL(st?.media)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Mediana</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatBRL(st?.mediana)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Menor preço</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatBRL(st?.menorPreco)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Maior preço</div>
                    <div className="text-base font-bold text-slate-900 tabular-nums">
                      {formatBRL(st?.maiorPreco)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">CV / Desvio</div>
                    <div className="text-sm font-semibold text-slate-800 tabular-nums">
                      {st?.coeficienteVariacao !== null && st?.coeficienteVariacao !== undefined
                        ? `${formatNumberBR(st.coeficienteVariacao)}%`
                        : '—'}
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600">
                    {st?.criterioOutliers || 'Critério de outliers não aplicável.'}
                  </span>
                  <div className="text-slate-900 font-semibold tabular-nums">
                    Valor de Referência ({formatMethodologyLabel(item.metodologiaSelecionada)}):{' '}
                    <span className="text-sm text-[#0B1F3A]">
                      {formatBRL(item.valorReferenciaFinal ?? st?.valorReferenciaSugerido)}
                    </span>
                  </div>
                </div>

                {item.atributosExtraidos &&
                  Object.keys(item.atributosExtraidos.atributosObrigatorios).length > 0 && (
                    <div className="pt-2 border-t border-slate-100 text-xs text-slate-600">
                      <span className="font-semibold text-slate-800">
                        Especificações obrigatórias identificadas:{' '}
                      </span>
                      {Object.entries(item.atributosExtraidos.atributosObrigatorios)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </div>
                  )}
              </div>

              {/* Filtro de Compatibilidade */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
                  {[
                    { id: 'todos', label: `Todos (${quotes.length})` },
                    { id: 'A', label: 'Classe A' },
                    { id: 'B', label: 'Classe B' },
                    { id: 'C', label: 'Classe C (Revisão)' },
                    { id: 'D', label: 'Classe D (Incompatível)' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setFilterClass(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                        filterClass === tab.id
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500">
                  Aprovação ou rejeição atualiza a memória de cálculo automaticamente.
                </span>
              </div>

              {quotes.some((q) => q.tipoPreco === 'sitio_eletronico') && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-md text-xs text-blue-900">
                  <strong>Pesquisa complementar em sítios eletrônicos (IN SEGES/ME nº 65/2021, Art. 5º, III):</strong>{' '}
                  Como não houve registro compatível no PNCP para este item, o sistema consultou automaticamente sites de venda de produtos conforme a especificação solicitada.
                </div>
              )}

              {/* Lista de Contratações Encontradas */}
              {filteredQuotes.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-md p-8 text-center text-sm text-slate-500 space-y-2">
                  <div>Nenhuma fonte encontrada para este filtro.</div>
                  {item.observacaoErro && (
                    <div className="text-xs text-slate-400">{item.observacaoErro}</div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredQuotes.map((q) => (
                    <div
                      key={q.id}
                      className="bg-white border border-slate-200 rounded-md p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span
                              className={`font-semibold ${
                                q.compatibilidadeClasse === 'A'
                                  ? 'text-emerald-700'
                                  : q.compatibilidadeClasse === 'B'
                                  ? 'text-[#1D4ED8]'
                                  : q.compatibilidadeClasse === 'C'
                                  ? 'text-amber-700'
                                  : 'text-red-700'
                              }`}
                            >
                              {formatCompatibilityLabel(q.compatibilidadeClasse)} ({q.similaridadeScore}%)
                            </span>
                            <span>·</span>
                            <span className="font-medium text-slate-700">
                              {formatPriceTypeLabel(q.tipoPreco)}
                            </span>
                            <span>·</span>
                            <span className="tabular-nums">{formatDateBR(q.dataContratacao)}</span>
                            <span>·</span>
                            <span>
                              {q.statusValidacao === 'aprovado'
                                ? 'APROVADO'
                                : q.statusValidacao === 'rejeitado'
                                ? 'REJEITADO'
                                : 'PENDENTE DE REVISÃO'}
                            </span>
                          </div>

                          <h4 className="text-sm font-bold text-slate-900">
                            {q.orgaoNome}{' '}
                            <span className="font-normal text-slate-500">
                              ({q.municipio}/{q.uf} · CNPJ {q.orgaoCnpj || 'N/I'})
                            </span>
                          </h4>
                          <p className="text-xs text-slate-700 leading-relaxed">
                            {q.descricaoPncp}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-lg font-bold text-slate-900 tabular-nums">
                            {formatBRL(q.valorUnitario)}
                          </div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            por {q.unidadeFornecimento}
                            {q.quantidade ? ` · Qtd: ${q.quantidade}` : ''}
                          </div>
                          {q.valorTotal !== null && (
                            <div className="text-xs text-slate-500 tabular-nums">
                              Total: {formatBRL(q.valorTotal)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                        <div>
                          <span className="text-slate-400">Processo: </span>
                          <span className="font-mono">{q.numeroProcesso || '—'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">Edital / Item: </span>
                          <span className="font-mono">
                            {q.numeroEdital || '—'} (Item {q.numeroItemPncp})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Modalidade: </span>
                          <span>{q.modalidade || '—'}</span>
                        </div>
                        <div>
                          <span className="text-slate-400">Situação: </span>
                          <span>{q.situacaoContratacao || '—'}</span>
                        </div>
                      </div>

                      {q.divergencias.length > 0 && (
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 space-y-0.5">
                          <div className="font-semibold">Observações técnicas identificadas:</div>
                          {q.divergencias.map((d, idx) => (
                            <div key={idx}>• {d}</div>
                          ))}
                        </div>
                      )}

                      {q.discrepanteFlag && q.criterioDiscrepancia && (
                        <div className="flex items-start gap-2 p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-800">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <span>{q.criterioDiscrepancia}</span>
                        </div>
                      )}

                      {q.justificativaRevisao && (
                        <div className="text-xs text-slate-700 bg-slate-100 px-3 py-2 rounded">
                          <strong>Justificativa registrada ({q.revisadoPorEmail}):</strong>{' '}
                          {q.justificativaRevisao}
                        </div>
                      )}

                      {/* Formulário inline de justificativa para rejeição ou aprovação de Classe D */}
                      {(rejectingId === q.id || approvingClassDId === q.id) && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
                          <label className="block text-xs font-semibold text-slate-800">
                            {rejectingId === q.id
                              ? 'Justificativa obrigatória para exclusão/rejeição do preço:'
                              : 'Justificativa técnica obrigatória para aprovar item Classe D:'}
                          </label>
                          <input
                            type="text"
                            value={justificativa}
                            onChange={(e) => setJustificativa(e.target.value)}
                            placeholder="Ex.: Especificação divergente (RAM inferior ao edital) / Preço inexequível..."
                            className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded bg-white"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              disabled={savingId === q.id}
                              onClick={() =>
                                handleValidate(
                                  q.id,
                                  rejectingId === q.id ? 'rejeitado' : 'aprovado',
                                  justificativa
                                )
                              }
                              className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] rounded hover:bg-[#13325C]"
                            >
                              Confirmar decisão
                            </button>
                            <button
                              onClick={() => {
                                setRejectingId(null);
                                setApprovingClassDId(null);
                                setJustificativa('');
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Ações */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <a
                          href={q.linkPncp}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
                        >
                          <span>
                            {q.tipoPreco === 'sitio_eletronico'
                              ? 'Abrir oferta no site de venda'
                              : 'Abrir fonte original no PNCP'}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>

                        <div className="flex items-center gap-2">
                          {q.statusValidacao !== 'aprovado' && (
                            <button
                              disabled={savingId === q.id}
                              onClick={() => {
                                if (q.compatibilidadeClasse === 'D') {
                                  setApprovingClassDId(q.id);
                                  setRejectingId(null);
                                } else {
                                  handleValidate(q.id, 'aprovado');
                                }
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Aprovar preço</span>
                            </button>
                          )}

                          {q.statusValidacao !== 'rejeitado' && (
                            <button
                              disabled={savingId === q.id}
                              onClick={() => {
                                setRejectingId(q.id);
                                setApprovingClassDId(null);
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded whitespace-nowrap"
                            >
                              <Ban className="w-3.5 h-3.5" />
                              <span>Rejeitar</span>
                            </button>
                          )}

                          {q.statusValidacao !== 'pendente' && (
                            <button
                              disabled={savingId === q.id}
                              onClick={() => handleValidate(q.id, 'pendente')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Voltar p/ pendente</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
