import { useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  FilePlus2,
  FolderKanban,
  Database,
  History,
  FileText,
  Users,
  Settings,
  LogOut,
  Building2,
  Menu,
  X,
} from 'lucide-react';
import type { UserProfile } from './shared/types.ts';
import { createApiClient } from './lib/apiClient.ts';
import { AuthGate } from './components/AuthGate.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ResearchWizard } from './components/ResearchWizard.tsx';
import { ResearchesListView } from './components/ResearchesListView.tsx';
import { PriceBankView } from './components/PriceBankView.tsx';
import { AuditHistoryView } from './components/AuditHistoryView.tsx';
import { UsersView } from './components/UsersView.tsx';
import { SettingsView } from './components/SettingsView.tsx';

type NavSection =
  | 'dashboard'
  | 'nova_pesquisa'
  | 'minhas_pesquisas'
  | 'banco_precos'
  | 'historico'
  | 'relatorios'
  | 'usuarios'
  | 'configuracoes';

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'nova_pesquisa', label: 'Nova pesquisa', icon: FilePlus2 },
  { id: 'minhas_pesquisas', label: 'Minhas pesquisas', icon: FolderKanban },
  { id: 'banco_precos', label: 'Banco de preços', icon: Database },
  { id: 'historico', label: 'Histórico', icon: History },
  { id: 'relatorios', label: 'Relatórios', icon: FileText },
  { id: 'usuarios', label: 'Usuários', icon: Users },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [activeResearchId, setActiveResearchId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;

  const api = useMemo(
    () =>
      createApiClient(
        () => tokenRef.current,
        () => {
          setToken(null);
          setUser(null);
        }
      ),
    []
  );

  if (!token || !user) {
    return (
      <AuthGate
        onAuthenticated={(newToken, loggedUser) => {
          tokenRef.current = newToken;
          setToken(newToken);
          setUser(loggedUser);
        }}
      />
    );
  }

  function handleNavigate(section: NavSection) {
    setActiveNav(section);
    if (section === 'nova_pesquisa') {
      setActiveResearchId(null);
    }
    setMobileMenuOpen(false);
  }

  function handleOpenResearch(id: number) {
    setActiveResearchId(id);
    setActiveNav('nova_pesquisa');
    setMobileMenuOpen(false);
  }

  const currentLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label ?? 'Dashboard';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar Institucional */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-64 bg-[#0B1F3A] text-slate-100 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <Building2 className="w-5 h-5 text-sky-300 shrink-0" />
            <span className="font-bold text-sm tracking-tight text-white truncate">
              PPI · Roraima
            </span>
          </div>
          <button
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-300 hover:text-white"
            aria-label="Fechar menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 text-xs text-slate-300 space-y-2">
          <div>
            <div className="font-semibold text-white truncate">{user.nome}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {user.email} · {user.role}
            </div>
          </div>
          <button
            onClick={() => {
              setToken(null);
              setUser(null);
            }}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/20 rounded transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Encerrar sessão</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded"
              aria-label="Abrir menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-500 whitespace-nowrap">
                Preço Público Inteligente
              </span>
              <span className="text-slate-300">/</span>
              <span className="font-bold text-slate-900 truncate">{currentLabel}</span>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-3 text-xs text-slate-500 shrink-0">
            <span>PNCP · IN SEGES/ME nº 65/2021</span>
            <span>·</span>
            <span>Boa Vista/RR</span>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <DashboardView
              api={api}
              onStartNewResearch={() => handleNavigate('nova_pesquisa')}
              onOpenResearch={handleOpenResearch}
            />
          )}
          {activeNav === 'nova_pesquisa' && (
            <ResearchWizard
              api={api}
              initialResearchId={activeResearchId}
              onResearchCreated={(id) => setActiveResearchId(id)}
            />
          )}
          {activeNav === 'minhas_pesquisas' && (
            <ResearchesListView
              api={api}
              mode="researches"
              onOpenResearch={handleOpenResearch}
              onStartNewResearch={() => handleNavigate('nova_pesquisa')}
            />
          )}
          {activeNav === 'relatorios' && (
            <ResearchesListView
              api={api}
              mode="reports"
              onOpenResearch={handleOpenResearch}
              onStartNewResearch={() => handleNavigate('nova_pesquisa')}
            />
          )}
          {activeNav === 'banco_precos' && <PriceBankView api={api} />}
          {activeNav === 'historico' && <AuditHistoryView api={api} />}
          {activeNav === 'usuarios' && <UsersView api={api} currentUser={user} />}
          {activeNav === 'configuracoes' && <SettingsView api={api} currentUser={user} />}
        </main>
      </div>
    </div>
  );
}
