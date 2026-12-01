import React, { useEffect, useState } from 'react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { AuditLog } from '../shared/types.ts';
import { formatDateTimeBR } from '../lib/formatters.ts';

export const AuditHistoryView: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [entidade, setEntidade] = useState('');

  useEffect(() => {
    setLoading(true);
    const path = entidade ? `/audit?entidade=${encodeURIComponent(entidade)}` : '/audit';
    api
      .get<{ logs: AuditLog[] }>(path)
      .then((res) => setLogs(res.logs))
      .finally(() => setLoading(false));
  }, [api, entidade]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Histórico e Trilha de Auditoria</h2>
          <p className="text-sm text-slate-500">
            Registro cronológico de acessos, importações, aprovações, rejeições justificadas e exportações.
          </p>
        </div>
        <select
          value={entidade}
          onChange={(e) => setEntidade(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">Todas as entidades</option>
          <option value="price_quotes">Decisões de Preços</option>
          <option value="researches">Pesquisas</option>
          <option value="research_items">Metodologia de Itens</option>
          <option value="users">Usuários</option>
          <option value="org_settings">Configurações</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Carregando trilha...</div>
        ) : logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Nenhum evento registrado.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                  <th className="py-2.5 px-4">Data / Hora (Boa Vista)</th>
                  <th className="py-2.5 px-4">Usuário</th>
                  <th className="py-2.5 px-4">Operação</th>
                  <th className="py-2.5 px-4">Entidade</th>
                  <th className="py-2.5 px-4">Justificativa / Detalhes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 tabular-nums text-slate-600 whitespace-nowrap">
                      {formatDateTimeBR(l.criadoEm)}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{l.userEmail}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-800">{l.acao}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {l.entidade} #{l.entidadeId}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 max-w-lg">
                      {l.justificativa || l.depoisJson || '—'}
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
