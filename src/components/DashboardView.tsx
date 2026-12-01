import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Plus, ArrowRight, FileSpreadsheet } from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { DashboardMetrics } from '../shared/types.ts';
import {
  formatDateTimeBR,
  formatPriceTypeLabel,
  formatResearchStatus,
} from '../lib/formatters.ts';

interface DashboardViewProps {
  api: ApiClient;
  onStartNewResearch: () => void;
  onOpenResearch: (id: number) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  api,
  onStartNewResearch,
  onOpenResearch,
}) => {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    api
      .get<{ metrics: DashboardMetrics }>('/dashboard')
      .then((res) => setMetrics(res.metrics))
      .catch((err) =>
        setError(err instanceof Error ? err.message : 'Erro ao carregar indicadores.')
      )
      .finally(() => setLoading(false));
  }, [api]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-md animate-pulse" />
          ))}
        </div>
        <div className="h-72 bg-white border border-slate-200 rounded-md animate-pulse" />
      </div>
    );
  }

  if (error || !metrics) {
    return (
      <div className="bg-white border border-red-200 rounded-md p-6 text-sm text-red-700">
        {error || 'Dados do painel indisponíveis.'}
      </div>
    );
  }

  const kpis = [
    {
      label: 'Pesquisas realizadas',
      value: metrics.totalPesquisas,
      sub: `${metrics.pesquisasConcluidas} concluídas`,
    },
    {
      label: 'Itens pesquisados',
      value: metrics.totalItensPesquisados,
      sub: `${metrics.itensPendentes} pendentes`,
    },
    {
      label: 'Itens pendentes',
      value: metrics.itensPendentes,
      sub: 'Aguardando PNCP/revisão',
    },
    {
      label: 'Pesquisas concluídas',
      value: metrics.pesquisasConcluidas,
      sub: 'Prontas para instrução',
    },
    {
      label: 'Preços encontrados (PNCP)',
      value: metrics.quantidadePrecosEncontrados,
      sub: `${metrics.precosAprovados} aprovados`,
    },
  ];

  const priceTypeData = metrics.distribuicaoTiposPreco.map((d) => ({
    nome: formatPriceTypeLabel(d.tipo),
    total: d.total,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Visão Geral das Pesquisas</h2>
          <p className="text-sm text-slate-500">
            Consolidado em tempo real das pesquisas de preços e cotações extraídas do PNCP.
          </p>
        </div>
        <button
          onClick={onStartNewResearch}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Nova pesquisa</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        {kpis.map((k) => (
          <div
            key={k.label}
            className="bg-white border border-slate-200 rounded-md p-4 flex flex-col justify-between"
          >
            <span className="text-xs font-medium text-slate-500">{k.label}</span>
            <div className="mt-2 text-2xl font-bold text-slate-900 tabular-nums">
              {k.value.toLocaleString('pt-BR')}
            </div>
            <span className="mt-1 text-xs text-slate-500 tabular-nums">{k.sub}</span>
          </div>
        ))}
      </div>

      {/* Gráficos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-md p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Volume Mensal de Pesquisas e Preços Coletados
            </h3>
            <span className="text-xs text-slate-500">Últimos 6 meses</span>
          </div>
          {metrics.serieMensal.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center text-sm text-slate-500">
              <FileSpreadsheet className="w-8 h-8 text-slate-300 mb-2" />
              <p>Nenhuma pesquisa registrada ainda.</p>
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metrics.serieMensal}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis dataKey="mes" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                  <Tooltip />
                  <Bar dataKey="pesquisas" name="Pesquisas" fill="#0B1F3A" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="precos" name="Preços PNCP" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-md p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Distribuição por Categoria de Preço PNCP
            </h3>
            <span className="text-xs text-slate-500">Rastreabilidade oficial</span>
          </div>
          {priceTypeData.length === 0 ? (
            <div className="h-56 flex flex-col items-center justify-center text-center text-sm text-slate-500">
              <p>Aguardando primeiras cotações consultadas no PNCP.</p>
            </div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={priceTypeData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 12, fill: '#475569' }} />
                  <YAxis
                    type="category"
                    dataKey="nome"
                    width={150}
                    tick={{ fontSize: 11, fill: '#334155' }}
                  />
                  <Tooltip />
                  <Bar dataKey="total" name="Registros" fill="#15803D" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Últimas Pesquisas */}
      <div className="bg-white border border-slate-200 rounded-md">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">Últimas Pesquisas Realizadas</h3>
        </div>
        {metrics.ultimasPesquisas.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600 mb-3">
              Nenhuma pesquisa cadastrada. Inicie importando uma planilha de materiais ou serviços.
            </p>
            <button
              onClick={onStartNewResearch}
              className="px-4 py-2 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#13325C] rounded-md"
            >
              Iniciar Primeira Pesquisa
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Código</th>
                  <th className="py-2.5 px-4">Título / Objeto</th>
                  <th className="py-2.5 px-4 text-right">Itens</th>
                  <th className="py-2.5 px-4 text-right">Cotações</th>
                  <th className="py-2.5 px-4">Situação</th>
                  <th className="py-2.5 px-4">Data</th>
                  <th className="py-2.5 px-4 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {metrics.ultimasPesquisas.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {r.codigo}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{r.titulo}</div>
                      <div className="text-xs text-slate-500 truncate max-w-md">{r.objeto}</div>
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {r.totalItens}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-700">
                      {r.totalCotacoes}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`text-xs font-medium ${
                          r.status === 'concluida'
                            ? 'text-emerald-700'
                            : r.status === 'erro'
                            ? 'text-red-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {formatResearchStatus(r.status)}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTimeBR(r.criadoEm)}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => onOpenResearch(r.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        <span>Abrir</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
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
