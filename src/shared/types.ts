export type UserRole = 'administrador' | 'pesquisador' | 'revisor';

export type ResearchStatus =
  | 'rascunho'
  | 'mapeada'
  | 'pesquisando'
  | 'em_revisao'
  | 'concluida'
  | 'erro';

export type PriceType =
  | 'estimado'
  | 'adjudicado'
  | 'homologado'
  | 'registrado_ata'
  | 'contratado'
  | 'efetivamente_contratado'
  | 'sitio_eletronico';

export type CompatibilityClass = 'A' | 'B' | 'C' | 'D';

export type QuoteValidationStatus = 'pendente' | 'aprovado' | 'rejeitado';

export type StatisticalMethodology =
  | 'mediana'
  | 'media'
  | 'menor_preco'
  | 'media_saneada';

export interface UserProfile {
  id: number;
  email: string;
  nome: string;
  cargo: string;
  role: UserRole;
  ativo: boolean;
  criadoEm: string;
}

export interface OrgSettings {
  id: number;
  nomeOrgao: string;
  cnpjOrgao: string;
  ufPadrao: string;
  municipioPadrao: string;
  logoBase64: string | null;
  normativoPadrao: string;
  metodologiaPadrao: StatisticalMethodology;
  atualizadoEm: string;
}

export interface ColumnMapping {
  sheetName: string;
  selectedSheets?: string[];
  headerRowIndex: number;
  numeroItem: string;
  descricao: string;
  especificacao: string;
  unidade: string;
  quantidade: string;
  valorReferencia: string;
  catmatCatser: string;
}

export interface SheetSummary {
  name: string;
  headerRowIndex: number;
  headers: string[];
  totalRows: number;
  looksLikeSummary: boolean;
  recommendedForImport: boolean;
}

export interface SpreadsheetPreview {
  fileName: string;
  fileSize: number;
  sheets: string[];
  sheetSummaries: SheetSummary[];
  selectedSheet: string;
  selectedSheets: string[];
  headers: string[];
  previewRows: Record<string, string | number | null>[];
  totalRows: number;
  suggestedMapping: ColumnMapping;
}

export interface SearchParameters {
  ufList: string[];
  priorizarNorte: boolean;
  permitirNacional: boolean;
  municipio: string;
  orgaoCnpj: string;
  dataInicial: string; // YYYY-MM-DD
  dataFinal: string; // YYYY-MM-DD
  modalidades: number[];
  categoria: 'todos' | 'material' | 'servico';
  incluirAtas: boolean;
  incluirContratos: boolean;
  catmatCatser: string;
  maxResultadosPorItem: number;
}

export interface ExtractedSpecs {
  categoria: string;
  marcaReferencia?: string;
  modeloReferencia?: string;
  unidadeNormalizada: string;
  atributosObrigatorios: Record<string, string | number>;
  palavrasChaveBusca: string[];
  anchorTerms?: string[];
  fonteExtracao: 'deterministica' | 'gemini+deterministica';
}

export interface ItemStatistics {
  totalEncontrados: number;
  totalValidos: number;
  totalRejeitados: number;
  totalPendentes: number;
  media: number | null;
  mediana: number | null;
  menorPreco: number | null;
  maiorPreco: number | null;
  desvioPadrao: number | null;
  coeficienteVariacao: number | null;
  valorReferenciaSugerido: number | null;
  metodologiaAplicada: StatisticalMethodology;
  criterioOutliers: string;
  discrepantesDetectados: number;
}

export interface ResearchItem {
  id: number;
  researchId: number;
  abaOrigem?: string;
  numeroItem: string;
  descricaoOriginal: string;
  especificacaoTecnica: string;
  unidade: string;
  quantidade: number;
  valorReferenciaPrevio: number | null;
  catmatCatser: string;
  atributosExtraidos: ExtractedSpecs | null;
  statusPesquisa: 'pendente' | 'pesquisando' | 'concluido' | 'sem_resultados' | 'erro';
  metodologiaSelecionada: StatisticalMethodology;
  estatisticas: ItemStatistics | null;
  valorReferenciaFinal: number | null;
  totalCotacoes: number;
  observacaoErro?: string | null;
}

export interface PriceQuote {
  id: number;
  itemId: number;
  orgaoNome: string;
  orgaoCnpj: string;
  uf: string;
  municipio: string;
  numeroProcesso: string;
  numeroEdital: string | null;
  numeroItemPncp: string;
  descricaoPncp: string;
  quantidade: number | null;
  unidadeFornecimento: string;
  valorUnitario: number;
  valorTotal: number | null;
  dataContratacao: string;
  modalidade: string;
  situacaoContratacao: string;
  tipoPreco: PriceType;
  fonteEndpoint: string;
  linkPncp: string;
  compatibilidadeClasse: CompatibilityClass;
  similaridadeScore: number;
  divergencias: string[];
  atributosComparados: { atributo: string; esperado: string; encontrado: string; compativel: boolean }[];
  statusValidacao: QuoteValidationStatus;
  discrepanteFlag: boolean;
  criterioDiscrepancia: string | null;
  justificativaRevisao: string | null;
  revisadoPorEmail: string | null;
  revisadoEm: string | null;
}

export interface Research {
  id: number;
  codigo: string;
  titulo: string;
  objeto: string;
  responsavelNome: string;
  responsavelEmail: string;
  status: ResearchStatus;
  parametros: SearchParameters;
  arquivoOriginalNome: string | null;
  mapeamentoColunas: ColumnMapping | null;
  totalItens: number;
  totalCotacoes: number;
  criadoEm: string;
  atualizadoEm: string;
}

export interface ResearchJob {
  id: number;
  researchId: number;
  status: 'aguardando' | 'executando' | 'concluido' | 'erro';
  totalItens: number;
  itensProcessados: number;
  mensagemAtual: string;
  erroDetalhe: string | null;
  iniciadoEm: string;
  concluidoEm: string | null;
}

export interface AuditLog {
  id: number;
  userId: number | null;
  userEmail: string;
  acao: string;
  entidade: string;
  entidadeId: string;
  antesJson: string | null;
  depoisJson: string | null;
  justificativa: string | null;
  criadoEm: string;
}

export interface DashboardMetrics {
  totalPesquisas: number;
  totalItensPesquisados: number;
  itensPendentes: number;
  pesquisasConcluidas: number;
  quantidadePrecosEncontrados: number;
  precosAprovados: number;
  ultimasPesquisas: Research[];
  serieMensal: { mes: string; pesquisas: number; precos: number }[];
  distribuicaoTiposPreco: { tipo: string; total: number }[];
}
