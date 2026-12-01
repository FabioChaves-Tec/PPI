import React, { useEffect, useState } from 'react';
import { ArrowRight, FileSpreadsheet, FileText, Plus } from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { Research } from '../shared/types.ts';
import { formatDateTimeBR, formatResearchStatus } from '../lib/formatters.ts';

interface ResearchesListViewProps {
  api: ApiClient;
  mode: 'researches' | 'reports';
  onOpenResearch: (id: number) => void;
  onStartNewResearch: () => void;
}

export const ResearchesListView: React.FC<ResearchesListViewProps> = ({
  api,
  mode,
  onOpenResearch,
  onStartNewResearch,
}) => {
  const [researches, setResearches] = useState<Research[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('todos');

  useEffect(() => {
    setLoading(true);
    api
      .get<{ researches: Research[] }>('/researches')
      .then((res) => setResearches(res.researches))
      .finally(() => setLoading(false));
  }, [api]);

  const filtered = researches.filter((r) => {
    const matchText =
      !search.trim() ||
      r.titulo.toLowerCase().includes(search.toLowerCase()) ||
      r.codigo.toLowerCase().includes(search.toLowerCase()) ||
      r.objeto.toLowerCase().includes(search.toLowerCase());
    const matchStatus = statusFilter === 'todos' || r.status === statusFilter;
    return matchText && matchStatus;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {mode === 'reports' ? 'Central de Relatórios e Exportações' : 'Minhas Pesquisas'}
          </h2>
          <p className="text-sm text-slate-500">
            {mode === 'reports'
              ? 'Emita relatórios técnicos em PDF e planilhas XLSX consolidadas com abas de fontes e memória de cálculo.'
              : 'Consulte o andamento de todas as pesquisas de preços cadastradas no órgão.'}
          </p>
        </div>

        <button
          onClick={onStartNewResearch}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Nova pesquisa</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-wrap items-center justify-between gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por código, título ou objeto..."
          className="w-full sm:w-80 px-3 py-2 text-sm border border-slate-300 rounded-md"
        />
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
          {[
            { id: 'todos', label: 'Todas' },
            { id: 'rascunho', label: 'Rascunho' },
            { id: 'em_revisao', label: 'Em revisão' },
            { id: 'concluida', label: 'Concluídas' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Carregando pesquisas...</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Nenhuma pesquisa encontrada para os filtros aplicados.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Título / Objeto</th>
                  <th className="py-2.5 px-4">Responsável</th>
                  <th className="py-2.5 px-4 text-right">Itens</th>
                  <th className="py-2.5 px-4 text-right">Cotações</th>
                  <th className="py-2.5 px-4">Situação</th>
                  <th className="py-2.5 px-4">Atualização</th>
                  <th className="py-2.5 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">{r.codigo}</td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{r.titulo}</div>
                      <div className="text-xs text-slate-500 truncate max-w-md">{r.objeto}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{r.responsavelNome}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{r.totalItens}</td>
                    <td className="py-3 px-4 text-right tabular-nums">{r.totalCotacoes}</td>
                    <td className="py-3 px-4 text-xs font-medium">
                      <span
                        className={
                          r.status === 'concluida'
                            ? 'text-emerald-700'
                            : r.status === 'erro'
                            ? 'text-red-700'
                            : 'text-slate-700'
                        }
                      >
                        {formatResearchStatus(r.status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTimeBR(r.atualizadoEm)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() =>
                            api.downloadBlob(
                              `/researches/${r.id}/report.pdf`,
                              `Relatorio_Tecnico_${r.codigo}.pdf`
                            )
                          }
                          title="Gerar Relatório Técnico PDF"
                          className="p-1.5 text-slate-600 hover:text-[#0B1F3A] border border-slate-200 rounded"
                        >
                          <FileText className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() =>
                            api.downloadBlob(
                              `/researches/${r.id}/export-excel?mode=consolidada`,
                              `${r.codigo}_consolidada.xlsx`
                            )
                          }
                          title="Exportar Planilha Consolidada XLSX"
                          className="p-1.5 text-slate-600 hover:text-[#15803D] border border-slate-200 rounded"
                        >
                          <FileSpreadsheet className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenResearch(r.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                        >
                          <span>Abrir</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
