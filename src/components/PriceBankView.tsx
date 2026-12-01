import React, { useEffect, useState } from 'react';
import { ExternalLink, Search, Globe } from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { PriceQuote } from '../shared/types.ts';
import {
  formatBRL,
  formatCompatibilityLabel,
  formatDateBR,
  formatPriceTypeLabel,
} from '../lib/formatters.ts';

interface BankQuote extends PriceQuote {
  researchId: number;
  researchCodigo: string;
}

interface DirectCandidate {
  orgaoNome: string;
  orgaoCnpj: string;
  uf: string;
  municipio: string;
  numeroProcesso: string;
  numeroEdital: string | null;
  descricaoPncp: string;
  unidadeFornecimento: string;
  valorUnitario: number;
  dataContratacao: string;
  modalidade: string;
  tipoPreco: string;
  linkPncp: string;
}

export const PriceBankView: React.FC<{ api: ApiClient }> = ({ api }) => {
  const [tab, setTab] = useState<'local' | 'pncp'>('local');
  const [quotes, setQuotes] = useState<BankQuote[]>([]);
  const [q, setQ] = useState('');
  const [uf, setUf] = useState('');
  const [tipoPreco, setTipoPreco] = useState('');
  const [loading, setLoading] = useState(false);

  // Busca direta PNCP
  const [directTerm, setDirectTerm] = useState('');
  const [directUf, setDirectUf] = useState('RR');
  const [directResults, setDirectResults] = useState<DirectCandidate[]>([]);
  const [directWarnings, setDirectWarnings] = useState<string[]>([]);
  const [directBusy, setDirectBusy] = useState(false);
  const [directError, setDirectError] = useState<string | null>(null);

  async function loadLocalBank() {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (uf.trim()) qs.set('uf', uf.trim());
      if (tipoPreco) qs.set('tipoPreco', tipoPreco);
      const res = await api.get<{ quotes: BankQuote[] }>(`/price-bank?${qs.toString()}`);
      setQuotes(res.quotes);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLocalBank();
  }, [api]);

  async function handleDirectSearch(e: React.FormEvent) {
    e.preventDefault();
    setDirectError(null);
    setDirectBusy(true);
    try {
      const res = await api.post<{
        candidates: DirectCandidate[];
        avisos: string[];
      }>('/pncp/direct-search', {
        termo: directTerm,
        uf: directUf,
      });
      setDirectResults(res.candidates);
      setDirectWarnings(res.avisos);
    } catch (err) {
      setDirectError(err instanceof Error ? err.message : 'Erro ao consultar PNCP.');
    } finally {
      setDirectBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Banco de Preços Públicos</h2>
          <p className="text-sm text-slate-500">
            Consulte cotações já coletadas nas pesquisas do órgão ou realize uma busca direta em tempo real no PNCP.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
          <button
            onClick={() => setTab('local')}
            className={`px-3 py-1.5 text-xs font-semibold rounded whitespace-nowrap ${
              tab === 'local' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Acervo coletado no sistema
          </button>
          <button
            onClick={() => setTab('pncp')}
            className={`px-3 py-1.5 text-xs font-semibold rounded whitespace-nowrap ${
              tab === 'pncp' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Consulta direta ao PNCP
          </button>
        </div>
      </div>

      {tab === 'local' ? (
        <>
          <div className="bg-white border border-slate-200 rounded-md p-4 flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Filtrar por descrição, órgão ou município..."
              className="flex-1 min-w-60 px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
            <input
              type="text"
              value={uf}
              onChange={(e) => setUf(e.target.value.toUpperCase())}
              placeholder="UF (ex: RR)"
              maxLength={2}
              className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
            <select
              value={tipoPreco}
              onChange={(e) => setTipoPreco(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Todos os tipos de preço</option>
              <option value="homologado">Preço Homologado</option>
              <option value="adjudicado">Preço Adjudicado</option>
              <option value="registrado_ata">Registrado em Ata</option>
              <option value="estimado">Preço Estimado</option>
              <option value="contratado">Preço Contratado</option>
              <option value="sitio_eletronico">Sítio Eletrônico (Varejo)</option>
            </select>
            <button
              onClick={loadLocalBank}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325C] rounded-md"
            >
              <Search className="w-4 h-4" />
              <span>Filtrar</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
            {loading ? (
              <div className="p-8 text-center text-sm text-slate-500">Carregando cotações...</div>
            ) : quotes.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Nenhuma cotação armazenada corresponde aos filtros. Execute uma pesquisa ou use a aba Consulta direta ao PNCP.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Pesquisa</th>
                      <th className="py-2.5 px-3">Descrição PNCP</th>
                      <th className="py-2.5 px-3">Órgão / UF</th>
                      <th className="py-2.5 px-3">Tipo de Preço</th>
                      <th className="py-2.5 px-3 text-right">Valor Unit.</th>
                      <th className="py-2.5 px-3">Compatibilidade</th>
                      <th className="py-2.5 px-3">Data</th>
                      <th className="py-2.5 px-3 text-right">PNCP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {quotes.map((qt) => (
                      <tr key={qt.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-xs whitespace-nowrap">
                          {qt.researchCodigo}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-900 max-w-md">
                          {qt.descricaoPncp}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700">
                          <div>{qt.orgaoNome}</div>
                          <div className="text-slate-500">
                            {qt.municipio}/{qt.uf}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs">{formatPriceTypeLabel(qt.tipoPreco)}</td>
                        <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                          {formatBRL(qt.valorUnitario)}/{qt.unidadeFornecimento}
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          {formatCompatibilityLabel(qt.compatibilidadeClasse)} ({qt.similaridadeScore}%)
                        </td>
                        <td className="py-2.5 px-3 text-xs tabular-nums whitespace-nowrap">
                          {formatDateBR(qt.dataContratacao)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <a
                            href={qt.linkPncp}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <form
            onSubmit={handleDirectSearch}
            className="bg-white border border-slate-200 rounded-md p-5 flex flex-wrap items-end gap-3"
          >
            <div className="flex-1 min-w-64">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Material ou serviço (palavra-chave)
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={directTerm}
                onChange={(e) => setDirectTerm(e.target.value)}
                placeholder="Ex.: computador, papel sulfite, pintura, ar condicionado..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div className="w-28">
              <label className="block text-xs font-medium text-slate-700 mb-1">UF (opcional)</label>
              <input
                type="text"
                maxLength={2}
                value={directUf}
                onChange={(e) => setDirectUf(e.target.value.toUpperCase())}
                placeholder="RR"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={directBusy}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-md"
            >
              <Globe className="w-4 h-4" />
              <span>{directBusy ? 'Consultando PNCP...' : 'Consultar PNCP'}</span>
            </button>
          </form>

          {directError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
              {directError}
            </div>
          )}

          {directWarnings.length > 0 && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs text-amber-900 space-y-1">
              {directWarnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          {directResults.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Órgão</th>
                    <th className="py-2.5 px-3">UF / Município</th>
                    <th className="py-2.5 px-3">Descrição Oficial PNCP</th>
                    <th className="py-2.5 px-3">Tipo de Preço</th>
                    <th className="py-2.5 px-3 text-right">Valor Unit.</th>
                    <th className="py-2.5 px-3">Data</th>
                    <th className="py-2.5 px-3 text-right">Fonte</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {directResults.map((c, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-xs font-medium text-slate-900">
                        {c.orgaoNome}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-600 whitespace-nowrap">
                        {c.municipio}/{c.uf}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-700 max-w-md">
                        {c.descricaoPncp}
                      </td>
                      <td className="py-2.5 px-3 text-xs">{formatPriceTypeLabel(c.tipoPreco)}</td>
                      <td className="py-2.5 px-3 text-right font-semibold tabular-nums whitespace-nowrap">
                        {formatBRL(c.valorUnitario)}/{c.unidadeFornecimento}
                      </td>
                      <td className="py-2.5 px-3 text-xs tabular-nums whitespace-nowrap">
                        {formatDateBR(c.dataContratacao)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <a
                          href={c.linkPncp}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
                        >
                          <span>{c.tipoPreco === 'sitio_eletronico' ? 'Site de Venda' : 'PNCP'}</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
