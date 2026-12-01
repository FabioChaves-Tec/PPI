import React, { useEffect, useState } from 'react';
import { UserPlus, AlertCircle } from 'lucide-react';
import type { ApiClient } from '../lib/apiClient.ts';
import type { UserProfile, UserRole } from '../shared/types.ts';
import { formatDateTimeBR } from '../lib/formatters.ts';

export const UsersView: React.FC<{ api: ApiClient; currentUser: UserProfile }> = ({
  api,
  currentUser,
}) => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [cargo, setCargo] = useState('');
  const [role, setRole] = useState<UserRole>('pesquisador');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (currentUser.role !== 'administrador') {
      setLoading(false);
      return;
    }
    api
      .get<{ users: UserProfile[] }>('/users')
      .then((res) => setUsers(res.users))
      .catch((err) => setError(err instanceof Error ? err.message : 'Erro ao listar usuários.'))
      .finally(() => setLoading(false));
  }, [api, currentUser.role]);

  if (currentUser.role !== 'administrador') {
    return (
      <div className="bg-white border border-slate-200 rounded-md p-6 text-sm text-slate-700">
        Seu perfil atual é <strong>{currentUser.role}</strong>. O gerenciamento de usuários é restrito ao perfil Administrador.
      </div>
    );
  }

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const res = await api.post<{ user: UserProfile }>('/users', {
        nome,
        email,
        cargo,
        role,
        password,
      });
      setUsers((prev) => [...prev, res.user]);
      setNome('');
      setEmail('');
      setCargo('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cadastrar usuário.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(u: UserProfile) {
    setError(null);
    try {
      const res = await api.patch<{ user: UserProfile }>(`/users/${u.id}`, {
        ativo: !u.ativo,
      });
      setUsers((prev) => prev.map((x) => (x.id === u.id ? res.user : x)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao atualizar usuário.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Usuários e Perfis de Acesso</h2>
        <p className="text-sm text-slate-500">
          Controle de permissões para Administradores, Pesquisadores e Revisores.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form
        onSubmit={handleCreateUser}
        className="bg-white border border-slate-200 rounded-md p-5 space-y-4"
      >
        <h3 className="text-sm font-bold text-slate-900">Cadastrar Novo Servidor</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="text"
            required
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Nome completo"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="E-mail institucional"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <input
            type="text"
            value={cargo}
            onChange={(e) => setCargo(e.target.value)}
            placeholder="Cargo / Setor"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <select
            value={role}
            onChange={(e) => setRole(e.target.value as UserRole)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
          >
            <option value="pesquisador">Pesquisador</option>
            <option value="revisor">Revisor</option>
            <option value="administrador">Administrador</option>
          </select>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Senha inicial (mín. 8 caracteres)"
            className="px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#13325C] rounded-md"
          >
            <UserPlus className="w-4 h-4" />
            <span>{saving ? 'Salvando...' : 'Adicionar usuário'}</span>
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Carregando usuários...</div>
        ) : (
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Nome</th>
                <th className="py-2.5 px-4">E-mail</th>
                <th className="py-2.5 px-4">Cargo</th>
                <th className="py-2.5 px-4">Perfil</th>
                <th className="py-2.5 px-4">Situação</th>
                <th className="py-2.5 px-4">Cadastro</th>
                <th className="py-2.5 px-4 text-right">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-3 px-4 font-medium text-slate-900">{u.nome}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{u.email}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">{u.cargo}</td>
                  <td className="py-3 px-4 text-xs font-semibold uppercase">{u.role}</td>
                  <td className="py-3 px-4 text-xs">
                    <span className={u.ativo ? 'text-emerald-700 font-medium' : 'text-red-700'}>
                      {u.ativo ? 'Ativo' : 'Desativado'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                    {formatDateTimeBR(u.criadoEm)}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => handleToggleActive(u)}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      {u.ativo ? 'Desativar' : 'Reativar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
