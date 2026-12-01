import React, { useEffect, useState } from 'react';
import { Database, Save, CheckCircle2, AlertCircle } from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { OrgSettings, StatisticalMethodology, UserProfile } from '../shared/types.ts';

export const SettingsView: React.FC<{ api: ApiClient; currentUser: UserProfile }> = ({
  api,
  currentUser,
}) => {
  const [settings, setSettings] = useState<OrgSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<{ settings: OrgSettings }>('/settings')
      .then((res) => setSettings(res.settings))
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao carregar configurações.'));
  }, [api]);

  function handleLogoChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !settings) return;
    if (file.size > 1024 * 1024) {
      setError('O logotipo deve ter no máximo 1 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setSettings({ ...settings, logoBase64: reader.result });
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setError(null);
    setSavedMsg(null);
    setSaving(true);
    try {
      const res = await api.put<{ settings: OrgSettings }>('/settings', settings);
      setSettings(res.settings);
      setSavedMsg('Configurações institucionais atualizadas.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    return <div className="p-8 text-sm text-slate-500">Carregando configurações do órgão...</div>;
  }

  const isAdmin = currentUser.role === 'administrador';

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Configurações do Órgão e Relatórios</h2>
        <p className="text-sm text-slate-500">
          Personalize a identificação e o logotipo exibidos nos relatórios técnicos em PDF e gerencie backups.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {savedMsg && (
        <div className="flex items-center gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{savedMsg}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Nome oficial do órgão
            </label>
            <input
              type="text"
              disabled={!isAdmin}
              value={settings.nomeOrgao}
              onChange={(e) => setSettings({ ...settings, nomeOrgao: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">CNPJ do órgão</label>
            <input
              type="text"
              disabled={!isAdmin}
              value={settings.cnpjOrgao}
              onChange={(e) => setSettings({ ...settings, cnpjOrgao: e.target.value })}
              placeholder="00.000.000/0001-00"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">UF padrão</label>
            <input
              type="text"
              maxLength={2}
              disabled={!isAdmin}
              value={settings.ufPadrao}
              onChange={(e) =>
                setSettings({ ...settings, ufPadrao: e.target.value.toUpperCase() })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Município sede
            </label>
            <input
              type="text"
              disabled={!isAdmin}
              value={settings.municipioPadrao}
              onChange={(e) => setSettings({ ...settings, municipioPadrao: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Referência normativa padrão
            </label>
            <input
              type="text"
              disabled={!isAdmin}
              value={settings.normativoPadrao}
              onChange={(e) => setSettings({ ...settings, normativoPadrao: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md disabled:bg-slate-50"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Metodologia estatística padrão
            </label>
            <select
              disabled={!isAdmin}
              value={settings.metodologiaPadrao}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  metodologiaPadrao: e.target.value as StatisticalMethodology,
                })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
            >
              <option value="mediana">Mediana</option>
              <option value="media">Média aritmética</option>
              <option value="menor_preco">Menor preço</option>
              <option value="media_saneada">Média saneada</option>
            </select>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center gap-4">
          {settings.logoBase64 && (
            <img
              src={settings.logoBase64}
              alt="Logotipo do órgão"
              className="w-14 h-14 object-contain border border-slate-200 rounded p-1 bg-white"
            />
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Logotipo institucional para PDF (PNG/JPG)
            </label>
            <input
              type="file"
              disabled={!isAdmin}
              accept="image/png,image/jpeg"
              onChange={handleLogoChange}
              className="text-xs text-slate-600"
            />
          </div>
        </div>

        {isAdmin && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325C] rounded-md"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Salvando...' : 'Salvar configurações'}</span>
            </button>
          </div>
        )}
      </form>

      {isAdmin && (
        <div className="bg-white border border-slate-200 rounded-md p-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Backup do Banco de Dados</h3>
            <p className="text-xs text-slate-500">
              Gera cópia íntegra instantânea da base local (pesquisas, cotações, planilhas originais e trilha de auditoria).
            </p>
          </div>
          <button
            onClick={() => api.downloadBlob('/backup/download', 'ppi-backup.sqlite')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-slate-800 border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <Database className="w-4 h-4 text-[#0B1F3A]" />
            <span>Baixar backup (.sqlite)</span>
          </button>
        </div>
      )}
    </div>
  );
};
