import React, { useEffect, useState } from 'react';
import { ShieldCheck, LockKeyhole, Building2, AlertCircle } from 'lucide-react';
import type { UserProfile } from '../shared/types.ts';

interface AuthGateProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [loading, setLoading] = useState(true);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [envPasscodeConfigured, setEnvPasscodeConfigured] = useState(false);
  const [email, setEmail] = useState('');
  const [nome, setNome] = useState('');
  const [cargo, setCargo] = useState('Pregoeiro / Equipe de Planejamento');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/status')
      .then((r) => r.json())
      .then((data: { needsAdminSetup: boolean; envPasscodeConfigured: boolean }) => {
        setNeedsAdminSetup(data.needsAdminSetup);
        setEnvPasscodeConfigured(data.envPasscodeConfigured);
      })
      .catch(() => {
        setError('Não foi possível verificar o estado de autenticação do servidor.');
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const endpoint = needsAdminSetup ? '/api/auth/bootstrap-admin' : '/api/auth/login';
      const payload = needsAdminSetup
        ? { email, nome, cargo, password }
        : { email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        token?: string;
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || 'Falha na autenticação.');
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao autenticar.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-8">
        <div className="flex items-center gap-3 pb-6 border-b border-slate-200">
          <div className="w-10 h-10 rounded-md bg-[#0B1F3A] text-white flex items-center justify-center shrink-0">
            <Building2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 tracking-tight">
              Preço Público Inteligente – PPI
            </h1>
            <p className="text-xs text-slate-500">
              Pesquisa de Preços Públicos · Integração Oficial PNCP · Roraima
            </p>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-500">
            Verificando configuração de acesso...
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                {needsAdminSetup ? (
                  <>
                    <ShieldCheck className="w-4 h-4 text-[#1D4ED8]" />
                    <span>Primeiro Acesso: Configurar Administrador</span>
                  </>
                ) : (
                  <>
                    <LockKeyhole className="w-4 h-4 text-[#0B1F3A]" />
                    <span>Acesso Restrito a Servidores Autorizados</span>
                  </>
                )}
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">
                {needsAdminSetup
                  ? 'Cadastre a conta inicial de Administrador do órgão para liberar o sistema e gerenciar demais usuários.'
                  : envPasscodeConfigured
                  ? 'Entre com seu e-mail institucional e senha cadastrada (ou senha mestra de ambiente).'
                  : 'Informe seu e-mail institucional e senha para iniciar uma sessão auditada.'}
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {needsAdminSetup && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Nome completo do responsável
                  </label>
                  <input
                    type="text"
                    required
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    placeholder="Ex.: Maria Silva Santos"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cargo / Setor
                  </label>
                  <input
                    type="text"
                    value={cargo}
                    onChange={(e) => setCargo(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                E-mail institucional
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="servidor@orgao.rr.gov.br"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Senha {needsAdminSetup ? '(mínimo 8 caracteres)' : ''}
              </label>
              <input
                type="password"
                required
                minLength={needsAdminSetup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325C] disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
            >
              {submitting
                ? 'Processando...'
                : needsAdminSetup
                ? 'Criar Administrador e Entrar'
                : 'Entrar no Sistema'}
            </button>
          </form>
        )}
      </div>
      <p className="mt-4 text-xs text-slate-500">
        Fuso horário operacional: America/Boa_Vista · Referência normativa: IN SEGES/ME nº 65/2021
      </p>
    </div>
  );
};
