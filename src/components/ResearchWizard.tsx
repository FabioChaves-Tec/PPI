import React, { useEffect, useState } from 'react';
import {
  Upload,
  CheckCircle2,
  Play,
  FileSpreadsheet,
  FileText,
  Plus,
  Loader2,
  AlertCircle,
  Search,
} from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type {
  ColumnMapping,
  Research,
  ResearchItem,
  ResearchJob,
  SearchParameters,
  SpreadsheetPreview,
} from '../shared/types.ts';
import {
  formatBRL,
  formatDateBR,
  formatResearchStatus,
} from '../lib/formatters.ts';
import { ItemQuotesModal } from './ItemQuotesModal.tsx';

interface ResearchWizardProps {
  api: ApiClient;
  initialResearchId?: number | null;
  onResearchCreated?: (id: number) => void;
}

const STEPS = [
  { num: 1, label: '1. Importar planilha' },
  { num: 2, label: '2. Revisar itens' },
  { num: 3, label: '3. Parâmetros PNCP' },
  { num: 4, label: '4. Iniciar pesquisa' },
  { num: 5, label: '5. Processamento' },
  { num: 6, label: '6. Resultados e preços' },
  { num: 7, label: '7. Relatório e exportação' },
];

const UFS_BR = [
  'RR', 'AM', 'PA', 'AC', 'RO', 'AP', 'TO',
  'MA', 'PI', 'CE', 'RN', 'PB', 'PE', 'AL', 'SE', 'BA',
  'MT', 'MS', 'GO', 'DF', 'MG', 'ES', 'RJ', 'SP', 'PR', 'SC', 'RS',
];

const MODALIDADES = [
  { code: 6, nome: 'Pregão - Eletrônico' },
  { code: 8, nome: 'Dispensa de Licitação' },
  { code: 4, nome: 'Concorrência - Eletrônica' },
  { code: 9, nome: 'Inexigibilidade' },
];

export const ResearchWizard: React.FC<ResearchWizardProps> = ({
  api,
  initialResearchId,
  onResearchCreated,
}) => {
  const [step, setStep] = useState(1);
  const [research, setResearch] = useState<Research | null>(null);
  const [items, setItems] = useState<ResearchItem[]>([]);
  const [job, setJob] = useState<ResearchJob | null>(null);

  // Passo 1 - criação e upload
  const [titulo, setTitulo] = useState('');
  const [objeto, setObjeto] = useState('');
  const [preview, setPreview] = useState<SpreadsheetPreview | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [uploading, setUploading] = useState(false);

  // Passo 2 - inclusão manual opcional
  const [newDesc, setNewDesc] = useState('');
  const [newSpec, setNewSpec] = useState('');
  const [newUnit, setNewUnit] = useState('UN');
  const [newQty, setNewQty] = useState('1');

  // Passo 3 - parâmetros
  const [params, setParams] = useState<SearchParameters | null>(null);

  // Passo 6 - detalhe do item
  const [selectedItemId, setSelectedItemId] = useState<number | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!initialResearchId) {
      setResearch(null);
      setItems([]);
      setPreview(null);
      setMapping(null);
      setStep(1);
      return;
    }

    setBusy(true);
    api
      .get<{ research: Research; items: ResearchItem[]; latestJob: ResearchJob | null }>(
        `/researches/${initialResearchId}`
      )
      .then((res) => {
        setResearch(res.research);
        setItems(res.items);
        setParams(res.research.parametros);
        setJob(res.latestJob);
        if (res.research.status === 'pesquisando') setStep(5);
        else if (res.research.status === 'em_revisao' || res.research.status === 'concluida') setStep(6);
        else if (res.items.length > 0) setStep(2);
        else setStep(1);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao abrir pesquisa.'))
      .finally(() => setBusy(false));
  }, [api, initialResearchId]);

  // Polling na Etapa 5
  useEffect(() => {
    if (step !== 5 || !research) return;
    let active = true;
    const interval = setInterval(async () => {
      try {
        const res = await api.get<{ job: ResearchJob | null }>(`/researches/${research.id}/job`);
        if (!active || !res.job) return;
        setJob(res.job);
        if (res.job.status === 'concluido' || res.job.status === 'erro') {
          clearInterval(interval);
          const full = await api.get<{ research: Research; items: ResearchItem[] }>(
            `/researches/${research.id}`
          );
          if (!active) return;
          setResearch(full.research);
          setItems(full.items);
          if (res.job.status === 'concluido') {
            setStep(6);
          }
        }
      } catch {
        // tenta no próximo ciclo
      }
    }, 1800);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [api, step, research]);

  async function ensureResearchCreated(): Promise<Research> {
    if (research) return research;
    if (!titulo.trim() || !objeto.trim()) {
      throw new Error('Preencha o título e o objeto da pesquisa antes de enviar a planilha.');
    }
    const created = await api.post<{ research: Research }>('/researches', { titulo, objeto });
    setResearch(created.research);
    setParams(created.research.parametros);
    onResearchCreated?.(created.research.id);
    return created.research;
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setInfoMsg(null);
    setUploading(true);
    try {
      const r = await ensureResearchCreated();
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post<{ preview: SpreadsheetPreview }>(
        `/researches/${r.id}/upload-preview`,
        fd
      );
      setPreview(res.preview);
      setMapping(res.preview.suggestedMapping);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao ler planilha.');
    } finally {
      setUploading(false);
    }
  }

  async function handleReloadSheet(sheetName: string, headerRowIndex?: number) {
    if (!research) return;
    setError(null);
    try {
      const prevSelectedSheets = mapping?.selectedSheets;
      const res = await api.post<{ preview: SpreadsheetPreview }>(
        `/researches/${research.id}/preview-sheet`,
        { sheetName, headerRowIndex }
      );
      setPreview(res.preview);
      setMapping({
        ...res.preview.suggestedMapping,
        selectedSheets:
          prevSelectedSheets && prevSelectedSheets.length > 0
            ? prevSelectedSheets
            : res.preview.suggestedMapping.selectedSheets,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar prévia.');
    }
  }

  async function handleConfirmMapping() {
    if (!research || !mapping) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.post<{ items: ResearchItem[] }>(
        `/researches/${research.id}/confirm-mapping`,
        { mapping }
      );
      setItems(res.items);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar itens.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddManualItem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await ensureResearchCreated();
      const res = await api.post<{ items: ResearchItem[] }>(`/researches/${r.id}/items`, {
        descricaoOriginal: newDesc,
        especificacaoTecnica: newSpec,
        unidade: newUnit,
        quantidade: Number(newQty) || 1,
      });
      setItems(res.items);
      setNewDesc('');
      setNewSpec('');
      setNewQty('1');
      if (step === 1) setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao adicionar item.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveParameters() {
    if (!research || !params) return;
    setError(null);
    setBusy(true);
    try {
      const res = await api.put<{ research: Research }>(`/researches/${research.id}/parameters`, {
        parametros: params,
      });
      setResearch(res.research);
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar parâmetros.');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartPncpSearch() {
    if (!research) return;
    setError(null);
    setBusy(true);
    try {
      await api.post<{ jobId: number }>(`/researches/${research.id}/start`);
      setJob({
        id: 0,
        researchId: research.id,
        status: 'executando',
        totalItens: items.length,
        itensProcessados: 0,
        mensagemAtual: 'Consultando contratações e itens oficiais no PNCP...',
        erroDetalhe: null,
        iniciadoEm: new Date().toISOString(),
        concluidoEm: null,
      });
      setStep(5);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao iniciar pesquisa no PNCP.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteResearch() {
    if (!research) return;
    setError(null);
    try {
      const res = await api.post<{ research: Research }>(`/researches/${research.id}/complete`);
      setResearch(res.research);
      setInfoMsg('Pesquisa marcada como concluída e registrada na trilha de auditoria.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao concluir pesquisa.');
    }
  }

  return (
    <div className="space-y-6">
      {/* Cabeçalho da pesquisa */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {research ? `${research.codigo} — ${research.titulo}` : 'Nova Pesquisa de Preços'}
          </h2>
          <p className="text-sm text-slate-500">
            {research
              ? `${research.objeto} · Situação: ${formatResearchStatus(research.status)}`
              : 'Importe a planilha de demanda, configure os filtros PNCP e valide as cotações.'}
          </p>
        </div>

        <button
          onClick={() => api.downloadBlob('/template-xlsx', 'Modelo_Planilha_PPI.xlsx')}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
        >
          <FileSpreadsheet className="w-4 h-4 text-[#15803D]" />
          <span>Baixar modelo XLSX</span>
        </button>
      </div>

      {/* Stepper */}
      <div className="bg-white border border-slate-200 rounded-md p-2 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-max">
          {STEPS.map((s) => {
            const disabled = !research && s.num > 1;
            const active = step === s.num;
            return (
              <button
                key={s.num}
                disabled={disabled}
                onClick={() => setStep(s.num)}
                className={`px-3 py-2 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0B1F3A] text-white'
                    : disabled
                    ? 'text-slate-400 cursor-not-allowed'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {infoMsg && (
        <div className="flex items-start gap-2 p-3.5 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{infoMsg}</span>
        </div>
      )}

      {/* ETAPA 1: Importar Planilha */}
      {step === 1 && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">
              Identificação do Processo / Pesquisa
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Título da Pesquisa
                </label>
                <input
                  type="text"
                  value={research ? research.titulo : titulo}
                  disabled={Boolean(research)}
                  onChange={(e) => setTitulo(e.target.value)}
                  placeholder="Ex.: Aquisição de equipamentos de informática - Exercício 2026"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Objeto da Contratação
                </label>
                <input
                  type="text"
                  value={research ? research.objeto : objeto}
                  disabled={Boolean(research)}
                  onChange={(e) => setObjeto(e.target.value)}
                  placeholder="Ex.: Computadores desktop, monitores e suprimentos de TI"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200">
              <label className="block text-xs font-semibold text-slate-800 mb-2">
                Enviar Planilha de Itens (.XLSX ou .CSV)
              </label>
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-[#1D4ED8] rounded-md p-8 cursor-pointer bg-slate-50/70 transition-colors">
                <Upload className="w-7 h-7 text-[#1D4ED8] mb-2" />
                <span className="text-sm font-medium text-slate-800">
                  {uploading
                    ? 'Lendo estrutura da planilha...'
                    : 'Clique para selecionar arquivo XLSX ou CSV (até 10 MB)'}
                </span>
                <span className="text-xs text-slate-500 mt-1">
                  O arquivo original será preservado integralmente para trilha de auditoria.
                </span>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          {preview && mapping && (
            <div className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Assistente de Mapeamento de Colunas ({preview.fileName})
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {preview.sheets.length} {preview.sheets.length === 1 ? 'aba encontrada' : 'abas encontradas'} ·{' '}
                    {(mapping.selectedSheets ?? [mapping.sheetName]).length}{' '}
                    {(mapping.selectedSheets ?? [mapping.sheetName]).length === 1 ? 'aba selecionada' : 'abas selecionadas'} para importação ·{' '}
                    Prévia: {preview.selectedSheet} ({preview.totalRows} linhas)
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500">Aba em prévia</label>
                    <select
                      value={mapping.sheetName}
                      onChange={(e) => handleReloadSheet(e.target.value)}
                      className="text-xs border border-slate-300 rounded px-2 py-1.5 bg-white"
                    >
                      {preview.sheets.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500">Linha do Cabeçalho</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={mapping.headerRowIndex}
                      onChange={(e) =>
                        handleReloadSheet(mapping.sheetName, Number(e.target.value) || 1)
                      }
                      className="w-20 text-xs border border-slate-300 rounded px-2 py-1.5"
                    />
                  </div>
                </div>
              </div>

              {/* Seletor multi-aba quando houver mais de 1 aba */}
              {preview.sheetSummaries && preview.sheetSummaries.length > 1 && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800">
                        Abas da Planilha para Importação Simultânea
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        Abas de resumo como &quot;TOTAL&quot; são desmarcadas automaticamente; marque todas as abas que contêm itens.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setMapping({
                            ...mapping,
                            selectedSheets: preview.sheetSummaries
                              .filter((s) => s.totalRows > 0 && !s.looksLikeSummary)
                              .map((s) => s.name),
                          })
                        }
                        className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                      >
                        Selecionar abas com itens
                      </button>
                      <span className="text-slate-300">|</span>
                      <button
                        type="button"
                        onClick={() =>
                          setMapping({
                            ...mapping,
                            selectedSheets: preview.sheetSummaries
                              .filter((s) => s.totalRows > 0)
                              .map((s) => s.name),
                          })
                        }
                        className="text-xs font-medium text-slate-600 hover:underline"
                      >
                        Selecionar todas
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {preview.sheetSummaries.map((s) => {
                      const selectedList = mapping.selectedSheets ?? [mapping.sheetName];
                      const isChecked = selectedList.includes(s.name);
                      const isPreviewing = mapping.sheetName === s.name;
                      return (
                        <div
                          key={s.name}
                          className={`flex items-center justify-between gap-2 px-3 py-2 rounded border text-xs bg-white ${
                            isPreviewing ? 'border-[#1D4ED8]' : 'border-slate-200'
                          }`}
                        >
                          <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                const next = isChecked
                                  ? selectedList.filter((name) => name !== s.name)
                                  : [...selectedList, s.name];
                                setMapping({ ...mapping, selectedSheets: next });
                              }}
                            />
                            <span className="font-medium text-slate-900 truncate">{s.name}</span>
                            <span className="text-slate-500 tabular-nums shrink-0">
                              ({s.totalRows} {s.looksLikeSummary ? 'resumo' : 'linhas'})
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => handleReloadSheet(s.name)}
                            className="text-[11px] font-semibold text-[#1D4ED8] hover:underline shrink-0"
                          >
                            {isPreviewing ? 'Em prévia' : 'Ver'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[
                  { key: 'numeroItem', label: 'Nº do Item' },
                  { key: 'descricao', label: 'Descrição ou Título do Item *' },
                  { key: 'especificacao', label: 'Especificação Técnica' },
                  { key: 'unidade', label: 'Unidade de Fornecimento' },
                  { key: 'quantidade', label: 'Quantidade' },
                  { key: 'valorReferencia', label: 'Valor Unitário Prévio' },
                  { key: 'catmatCatser', label: 'Código CATMAT/CATSER' },
                ].map((field) => (
                  <div key={field.key}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {field.label}
                    </label>
                    <select
                      value={String(mapping[field.key as keyof ColumnMapping] ?? '')}
                      onChange={(e) =>
                        setMapping({ ...mapping, [field.key]: e.target.value })
                      }
                      className="w-full text-xs border border-slate-300 rounded px-2.5 py-2 bg-white"
                    >
                      <option value="">— Não mapear —</option>
                      {preview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div>
                <h4 className="text-xs font-semibold text-slate-700 mb-2">
                  Prévia das primeiras linhas detectadas ({preview.selectedSheet})
                </h4>
                <div className="overflow-x-auto border border-slate-200 rounded">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200">
                        {preview.headers.map((h) => (
                          <th key={h} className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {preview.previewRows.slice(0, 5).map((row, idx) => (
                        <tr key={idx}>
                          {preview.headers.map((h) => (
                            <td key={h} className="py-2 px-3 text-slate-700 max-w-xs truncate">
                              {row[h] !== null && row[h] !== undefined ? String(row[h]) : '—'}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  disabled={
                    busy ||
                    (!mapping.descricao && !mapping.especificacao) ||
                    (mapping.selectedSheets !== undefined && mapping.selectedSheets.length === 0)
                  }
                  onClick={handleConfirmMapping}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-md"
                >
                  {busy
                    ? 'Importando itens...'
                    : `Confirmar importação (${(mapping.selectedSheets ?? [mapping.sheetName]).length} ${
                        (mapping.selectedSheets ?? [mapping.sheetName]).length === 1 ? 'aba' : 'abas'
                      }) e avançar`}
                </button>
              </div>
            </div>
          )}

          {/* Opção de inclusão direta sem planilha */}
          {!preview && (
            <form
              onSubmit={handleAddManualItem}
              className="bg-white border border-slate-200 rounded-md p-6 space-y-4"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Ou adicione itens diretamente para consulta imediata
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input
                  type="text"
                  required
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Descrição (ex.: Computador desktop)"
                  className="md:col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={newUnit}
                  onChange={(e) => setNewUnit(e.target.value)}
                  placeholder="Unidade (UN)"
                  className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <input
                  type="number"
                  min={1}
                  value={newQty}
                  onChange={(e) => setNewQty(e.target.value)}
                  placeholder="Qtd."
                  className="px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <input
                  type="text"
                  value={newSpec}
                  onChange={(e) => setNewSpec(e.target.value)}
                  placeholder="Especificação técnica (ex.: Intel Core i5, RAM 16 GB, SSD 512 GB)"
                  className="md:col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325C] rounded-md"
                >
                  <Plus className="w-4 h-4" />
                  <span>Adicionar item</span>
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ETAPA 2: Revisar Itens */}
      {step === 2 && (
        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Itens Registrados para Pesquisa ({items.length})
              </h3>
              <p className="text-xs text-slate-500">
                Confira as descrições, especificações técnicas, unidades e quantidades antes de consultar o PNCP.
              </p>
            </div>
            <button
              onClick={() => setStep(3)}
              disabled={items.length === 0}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
            >
              Avançar para Parâmetros
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3">Descrição Original</th>
                  <th className="py-2.5 px-3">Especificação Técnica</th>
                  <th className="py-2.5 px-3">Unidade</th>
                  <th className="py-2.5 px-3 text-right">Qtd.</th>
                  <th className="py-2.5 px-3 text-right">Ref. Prévio</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((it) => (
                  <tr key={it.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 font-mono text-xs">{it.numeroItem}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900">
                      {it.descricaoOriginal}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600">
                      {it.especificacaoTecnica || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-xs">{it.unidade}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{it.quantidade}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatBRL(it.valorReferenciaPrevio)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form onSubmit={handleAddManualItem} className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              type="text"
              required
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Adicionar novo item..."
              className="md:col-span-2 px-3 py-2 text-xs border border-slate-300 rounded"
            />
            <input
              type="text"
              value={newSpec}
              onChange={(e) => setNewSpec(e.target.value)}
              placeholder="Especificação técnica"
              className="px-3 py-2 text-xs border border-slate-300 rounded"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                className="w-16 px-2 py-2 text-xs border border-slate-300 rounded"
              />
              <input
                type="number"
                min={1}
                value={newQty}
                onChange={(e) => setNewQty(e.target.value)}
                className="w-20 px-2 py-2 text-xs border border-slate-300 rounded"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-2 text-xs font-semibold text-white bg-[#0B1F3A] rounded hover:bg-[#13325C]"
            >
              Incluir item
            </button>
          </form>
        </div>
      )}

      {/* ETAPA 3: Parâmetros da Pesquisa */}
      {step === 3 && params && (
        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Configurar Parâmetros da Consulta no PNCP
            </h3>
            <p className="text-xs text-slate-500">
              Priorize contratações de Roraima e Região Norte com expansão nacional opcional.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Data Inicial
              </label>
              <input
                type="date"
                value={params.dataInicial}
                onChange={(e) => setParams({ ...params, dataInicial: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Data Final
              </label>
              <input
                type="date"
                value={params.dataFinal}
                onChange={(e) => setParams({ ...params, dataFinal: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Categoria
              </label>
              <select
                value={params.categoria}
                onChange={(e) =>
                  setParams({
                    ...params,
                    categoria: e.target.value as SearchParameters['categoria'],
                  })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="todos">Materiais e Serviços</option>
                <option value="material">Somente Materiais</option>
                <option value="servico">Somente Serviços</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Município (opcional)
              </label>
              <input
                type="text"
                value={params.municipio}
                onChange={(e) => setParams({ ...params, municipio: e.target.value })}
                placeholder="Ex.: Boa Vista"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                CNPJ do Órgão (opcional)
              </label>
              <input
                type="text"
                value={params.orgaoCnpj}
                onChange={(e) => setParams({ ...params, orgaoCnpj: e.target.value })}
                placeholder="Somente dígitos ou formatado"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Código CATMAT / CATSER (opcional)
              </label>
              <input
                type="text"
                value={params.catmatCatser}
                onChange={(e) => setParams({ ...params, catmatCatser: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">
              Estados (UFs) — Deixe vazio para usar priorização automática Norte/Nacional
            </label>
            <div className="flex flex-wrap gap-1.5">
              {UFS_BR.map((uf) => {
                const selected = params.ufList.includes(uf);
                return (
                  <button
                    type="button"
                    key={uf}
                    onClick={() =>
                      setParams({
                        ...params,
                        ufList: selected
                          ? params.ufList.filter((u) => u !== uf)
                          : [...params.ufList, uf],
                      })
                    }
                    className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                      selected
                        ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {uf}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">Modalidades PNCP</div>
              {MODALIDADES.map((m) => {
                const checked = params.modalidades.includes(m.code);
                return (
                  <label key={m.code} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setParams({
                          ...params,
                          modalidades: checked
                            ? params.modalidades.filter((c) => c !== m.code)
                            : [...params.modalidades, m.code],
                        })
                      }
                    />
                    <span>{m.nome}</span>
                  </label>
                );
              })}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-800">Abrangência e Fontes</div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={params.priorizarNorte}
                  onChange={(e) => setParams({ ...params, priorizarNorte: e.target.checked })}
                />
                <span>Priorizar contratações da Região Norte (RR, AM, PA, AC, RO, AP, TO)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={params.permitirNacional}
                  onChange={(e) => setParams({ ...params, permitirNacional: e.target.checked })}
                />
                <span>Expandir para pesquisa nacional se amostra regional for insuficiente</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={params.incluirAtas}
                  onChange={(e) => setParams({ ...params, incluirAtas: e.target.checked })}
                />
                <span>Consultar Atas de Registro de Preços (SRP)</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={params.incluirContratos}
                  onChange={(e) => setParams({ ...params, incluirContratos: e.target.checked })}
                />
                <span>Consultar Contratos publicados no PNCP</span>
              </label>
            </div>
          </div>

          <div className="flex justify-between pt-4 border-t border-slate-200">
            <button
              onClick={() => setStep(2)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Voltar
            </button>
            <button
              disabled={busy}
              onClick={handleSaveParameters}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
            >
              {busy ? 'Salvando...' : 'Salvar parâmetros e revisar disparo'}
            </button>
          </div>
        </div>
      )}

      {/* ETAPA 4: Iniciar Pesquisa */}
      {step === 4 && research && params && (
        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
          <h3 className="text-base font-bold text-slate-900">
            Confirmação para Consulta Oficial no PNCP
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm bg-slate-50 border border-slate-200 rounded-md p-4">
            <div>
              <div className="text-xs text-slate-500">Total de itens na pesquisa</div>
              <div className="font-bold text-slate-900 tabular-nums">{items.length}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Período consultado</div>
              <div className="font-semibold text-slate-900 tabular-nums">
                {formatDateBR(params.dataInicial)} até {formatDateBR(params.dataFinal)}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Estados / Abrangência</div>
              <div className="font-semibold text-slate-900">
                {params.ufList.length > 0 ? params.ufList.join(', ') : 'Nacional'}
                {params.priorizarNorte ? ' (Prioridade Região Norte)' : ''}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-500">Fontes incluídas</div>
              <div className="font-semibold text-slate-900">
                Contratações e Itens · {params.incluirAtas ? 'Atas SRP · ' : ''}
                {params.incluirContratos ? 'Contratos' : 'Sem contratos diretos'}
              </div>
            </div>
          </div>

          <div className="flex justify-between">
            <button
              onClick={() => setStep(3)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Ajustar parâmetros
            </button>
            <button
              disabled={busy}
              onClick={handleStartPncpSearch}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-md"
            >
              <Play className="w-4 h-4" />
              <span>{busy ? 'Iniciando...' : 'Iniciar pesquisa no PNCP'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ETAPA 5: Acompanhar Processamento */}
      {step === 5 && (
        <div className="bg-white border border-slate-200 rounded-md p-8 text-center space-y-4">
          <Loader2 className="w-8 h-8 text-[#1D4ED8] animate-spin mx-auto" />
          <h3 className="text-base font-bold text-slate-900">
            Consultando Portal Nacional de Contratações Públicas (PNCP)
          </h3>
          <p className="text-sm text-slate-600">
            {job?.mensagemAtual || 'Processando itens e comparando especificações técnicas...'}
          </p>
          <div className="max-w-md mx-auto">
            <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1D4ED8] transition-all duration-300"
                style={{
                  width: `${
                    job && job.totalItens > 0
                      ? Math.round((job.itensProcessados / job.totalItens) * 100)
                      : 10
                  }%`,
                }}
              />
            </div>
            <div className="mt-2 text-xs text-slate-500 tabular-nums">
              {job?.itensProcessados ?? 0} de {job?.totalItens ?? items.length} itens processados
            </div>
          </div>
          {job?.status === 'erro' && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 p-3 rounded max-w-lg mx-auto">
              {job.erroDetalhe || 'Falha durante a consulta.'}
            </div>
          )}
        </div>
      )}

      {/* ETAPA 6: Revisar Resultados e Preços */}
      {step === 6 && (
        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Resultados da Pesquisa e Formação de Preços
              </h3>
              <p className="text-xs text-slate-500">
                Clique em qualquer item para inspecionar as fontes no PNCP, aprovar ou rejeitar cotações.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setStep(4)}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Reexecutar PNCP
              </button>
              <button
                onClick={() => setStep(7)}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-md"
              >
                Avançar para Relatório e Exportação
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Item</th>
                  <th className="py-2.5 px-3">Descrição original</th>
                  <th className="py-2.5 px-3">Especificação</th>
                  <th className="py-2.5 px-3 text-right">Qtd.</th>
                  <th className="py-2.5 px-3">Unid.</th>
                  <th className="py-2.5 px-3 text-right">Resultados</th>
                  <th className="py-2.5 px-3 text-right">Média</th>
                  <th className="py-2.5 px-3 text-right">Mediana</th>
                  <th className="py-2.5 px-3 text-right">Menor preço</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Detalhar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((it) => (
                  <tr
                    key={it.id}
                    onClick={() => setSelectedItemId(it.id)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-3 font-mono text-xs">{it.numeroItem}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 max-w-xs">
                      {it.descricaoOriginal}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-600 max-w-xs truncate">
                      {it.especificacaoTecnica || '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{it.quantidade}</td>
                    <td className="py-2.5 px-3 text-xs">{it.unidade}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                      {it.totalCotacoes}
                      {it.estatisticas?.totalValidos ? (
                        <span className="text-xs font-normal text-emerald-700">
                          {' '}
                          ({it.estatisticas.totalValidos} ok)
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatBRL(it.estatisticas?.media)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-slate-900">
                      {formatBRL(it.estatisticas?.mediana)}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatBRL(it.estatisticas?.menorPreco)}
                    </td>
                    <td className="py-2.5 px-3 text-xs">
                      {it.statusPesquisa === 'concluido' ? (
                        <span className="text-emerald-700 font-medium">Coletado</span>
                      ) : it.statusPesquisa === 'sem_resultados' ? (
                        <span className="text-amber-700 font-medium">Sem registros</span>
                      ) : (
                        <span className="text-slate-600">{it.statusPesquisa}</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedItemId(it.id);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        <Search className="w-3.5 h-3.5" />
                        <span>Fontes</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ETAPA 7: Gerar Relatório e Exportar */}
      {step === 7 && research && (
        <div className="bg-white border border-slate-200 rounded-md p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Relatório Técnico e Exportação de Planilhas
              </h3>
              <p className="text-xs text-slate-500">
                Todos os arquivos incluem memória de cálculo, justificativas de exclusão e aba FONTES.
              </p>
            </div>
            {research.status !== 'concluida' && (
              <button
                onClick={handleCompleteResearch}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#15803D] hover:bg-[#166534] rounded-md"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Concluir Pesquisa</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <button
              onClick={() =>
                api.downloadBlob(
                  `/researches/${research.id}/report.pdf`,
                  `Relatorio_Tecnico_${research.codigo}.pdf`
                )
              }
              className="flex items-start gap-3 p-4 text-left border border-slate-200 hover:border-[#0B1F3A] rounded-md transition-colors"
            >
              <FileText className="w-6 h-6 text-[#0B1F3A] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Relatório Técnico Institucional (PDF)
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Identificação do órgão, metodologia, fontes PNCP, exclusões justificadas, memória de cálculo e assinatura.
                </div>
              </div>
            </button>

            <button
              onClick={() =>
                api.downloadBlob(
                  `/researches/${research.id}/export-excel?mode=consolidada`,
                  `${research.codigo}_consolidada.xlsx`
                )
              }
              className="flex items-start gap-3 p-4 text-left border border-slate-200 hover:border-[#15803D] rounded-md transition-colors"
            >
              <FileSpreadsheet className="w-6 h-6 text-[#15803D] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Planilha Consolidada de Pesquisa (XLSX)
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Resumo consolidado + abas FONTES e MEMÓRIA DE CÁLCULO completas.
                </div>
              </div>
            </button>

            <button
              onClick={() =>
                api.downloadBlob(
                  `/researches/${research.id}/export-excel?mode=original_preenchida`,
                  `${research.codigo}_original_preenchida.xlsx`
                )
              }
              className="flex items-start gap-3 p-4 text-left border border-slate-200 hover:border-[#1D4ED8] rounded-md transition-colors"
            >
              <FileSpreadsheet className="w-6 h-6 text-[#1D4ED8] shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Planilha Original Preenchida (XLSX)
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Preserva o layout da planilha importada, preenchendo colunas de preço + FONTES e MEMÓRIA DE CÁLCULO.
                </div>
              </div>
            </button>

            <button
              onClick={() =>
                api.downloadBlob(
                  `/researches/${research.id}/export-excel?mode=precos_encontrados`,
                  `${research.codigo}_precos_encontrados.xlsx`
                )
              }
              className="flex items-start gap-3 p-4 text-left border border-slate-200 hover:border-slate-400 rounded-md transition-colors"
            >
              <FileSpreadsheet className="w-6 h-6 text-slate-700 shrink-0 mt-0.5" />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  Planilha de Preços Encontrados & Memória (XLSX)
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Lista integral das cotações PNCP com links, similaridade técnica e abas de auditoria.
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {selectedItemId !== null && research && (
        <ItemQuotesModal
          api={api}
          researchId={research.id}
          itemId={selectedItemId}
          onClose={() => setSelectedItemId(null)}
          onItemUpdated={(updated) =>
            setItems((prev) => prev.map((it) => (it.id === updated.id ? updated : it)))
          }
        />
      )}
    </div>
  );
};
