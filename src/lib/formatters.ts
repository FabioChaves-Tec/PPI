export const TIMEZONE_BOA_VISTA = 'America/Boa_Vista';

export function formatBRL(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatNumberBR(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatDateBR(isoOrDate: string | null | undefined): string {
  if (!isoOrDate) return '—';
  const trimmed = isoOrDate.trim();
  // Match YYYY-MM-DD directly to avoid timezone drift on pure dates
  const pureDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (pureDate) {
    return `${pureDate[3]}/${pureDate[2]}/${pureDate[1]}`;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return trimmed;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIMEZONE_BOA_VISTA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function formatDateTimeBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIMEZONE_BOA_VISTA,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatPriceTypeLabel(tipo: string): string {
  const map: Record<string, string> = {
    estimado: 'Preço Estimado',
    adjudicado: 'Preço Adjudicado',
    homologado: 'Preço Homologado',
    registrado_ata: 'Registrado em Ata',
    contratado: 'Preço Contratado',
    efetivamente_contratado: 'Efetivamente Contratado',
    sitio_eletronico: 'Sítio Eletrônico (Varejo)',
  };
  return map[tipo] ?? tipo;
}

export function formatCompatibilityLabel(classe: string): string {
  const map: Record<string, string> = {
    A: 'A · Equivalente técnico',
    B: 'B · Provavelmente equivalente',
    C: 'C · Necessita revisão humana',
    D: 'D · Incompatível',
  };
  return map[classe] ?? classe;
}

export function formatResearchStatus(status: string): string {
  const map: Record<string, string> = {
    rascunho: 'Rascunho',
    mapeada: 'Planilha mapeada',
    pesquisando: 'Pesquisando no PNCP',
    em_revisao: 'Em revisão',
    concluida: 'Concluída',
    erro: 'Erro na pesquisa',
  };
  return map[status] ?? status;
}

export function formatMethodologyLabel(m: string): string {
  const map: Record<string, string> = {
    mediana: 'Mediana (IN 65/2021)',
    media: 'Média aritmética',
    menor_preco: 'Menor preço',
    media_saneada: 'Média saneada (sem discrepantes aprovados/rejeitados)',
  };
  return map[m] ?? m;
}
