export type NavModule =
  | 'portfolio'
  | 'companies'
  | 'gamification'
  | 'operations'
  | 'initial_analysis'
  | 'dashboard'
  | 'indicators'
  | 'entries'
  | 'diagnostics'
  | 'mindmap'
  | 'simulations'
  | 'strategy'
  | 'bsc'
  | 'goals'
  | 'actions'
  | 'meetings'
  | 'reports'
  | 'integrations'
  | 'settings';

export type BscPerspectiveKey =
  | 'financeira'
  | 'clientes'
  | 'processos'
  | 'aprendizado';

export type IndicatorType =
  | 'manual'
  | 'calculated'
  | 'accumulated'
  | 'comparative'
  | 'progress';

export type IndicatorUnit =
  | 'currency'
  | 'percent'
  | 'integer'
  | 'decimal'
  | 'days'
  | 'hours'
  | 'units'
  | 'index'
  | 'custom';

export type IndicatorDirection =
  | 'higher_better'
  | 'lower_better'
  | 'target_range';

export type AggregationType =
  | 'sum'
  | 'avg'
  | 'last'
  | 'min'
  | 'max'
  | 'formula_recalc';

export type ActionStatus =
  | 'backlog'
  | 'todo'
  | 'in_progress'
  | 'waiting'
  | 'done';

export interface UserProfile {
  id: number;
  name: string;
  email: string;
  role: 'ADMIN' | 'CONSULTANT' | 'CLIENT' | 'VIEWER';
  title?: string;
  phone?: string;
  clientCompanyId?: number | null;
  clientCompanyName?: string | null;
  isActive?: boolean;
  createdAt: string;
}

export interface Company {
  id: number;
  ownerId: number;
  legalName: string;
  tradeName: string;
  cnpj: string;
  logoUrl: string;
  segment: string;
  taxRegime: string;
  contactName: string;
  phone: string;
  email: string;
  city: string;
  state: string;
  consultingStartDate: string;
  consultingTypes: string[];
  monitoringFrequency: string;
  description: string;
  notes: string;
  status: 'ativo' | 'implantacao' | 'atencao' | 'pausado' | 'arquivado';
  isDemo: boolean;
  usarBsc: boolean;
  mission?: string;
  vision?: string;
  valuesText?: string;
  archivedAt?: string | null;
  createdAt: string;
}

export interface Department {
  id: number;
  companyId: number;
  name: string;
  manager: string;
}

export interface IndicatorCategory {
  id: number;
  companyId: number;
  name: string;
  color: string;
}

export interface PerformanceBand {
  criticalMax?: number;
  warningMax?: number;
  targetMin?: number;
  targetMax?: number;
}

export interface Indicator {
  id: number;
  companyId: number;
  code: string;
  name: string;
  description: string;
  category: string;
  department: string;
  perspective: BscPerspectiveKey;
  objectiveId: number | null;
  unit: IndicatorUnit;
  customUnit: string;
  type: IndicatorType;
  formula: string;
  aggregation: AggregationType;
  frequency: 'mensal' | 'semanal' | 'trimestral' | 'anual';
  source: string;
  ownerName: string;
  referenceValue: number | null;
  targetValue: number | null;
  targetRangeMin: number | null;
  targetRangeMax: number | null;
  performanceBands: PerformanceBand;
  direction: IndicatorDirection;
  decimals: number;
  notes: string;
  status: 'ativo' | 'inativo';
  sortOrder: number;
}

export interface MonthlyEntry {
  id: number;
  companyId: number;
  indicatorId: number;
  year: number;
  month: number; // 1..12
  value: number | null;
  source: string;
  notes: string;
  isCalculated: boolean;
  updatedAt: string;
}

export interface EntryHistoryItem {
  id: number;
  companyId: number;
  indicatorId: number;
  indicatorName?: string;
  year: number;
  month: number;
  oldValue: number | null;
  newValue: number | null;
  changedBy: string;
  notes: string;
  createdAt: string;
}

export type WidgetType =
  | 'kpi_card'
  | 'line_chart'
  | 'area_chart'
  | 'bar_chart'
  | 'column_chart'
  | 'donut_chart'
  | 'comparative_chart'
  | 'evolution_chart'
  | 'progress_bar'
  | 'gauge'
  | 'dynamic_table'
  | 'heatmap'
  | 'realized_vs_target'
  | 'goals_comparison'
  | 'financial_composition';

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  subtitle?: string;
  color: string;
  colSpan: 3 | 4 | 6 | 8 | 12;
  rowHeight: 'sm' | 'md' | 'lg';
  indicatorIds: number[];
  periodMode: 'selected_month' | 'ytd' | 'last_6m' | 'full_year' | 'yoy';
  showTarget?: boolean;
  order: number;
}

export interface DashboardConfig {
  id: number;
  companyId: number;
  name: string;
  department: string;
  description: string;
  widgets: DashboardWidget[];
  isDefault: boolean;
  updatedAt: string;
}

export interface Diagnostic {
  id: number;
  companyId: number;
  title: string;
  description: string;
  kind: 'problema' | 'oportunidade' | 'atencao';
  area: string;
  perspective: BscPerspectiveKey;
  cause: string;
  impact: number; // 1..5
  gravity: number; // 1..5
  urgency: number; // 1..5
  priority: 'critica' | 'alta' | 'media' | 'baixa';
  evidences: string;
  notes: string;
  identifiedDate: string;
  status: 'aberto' | 'em_analise' | 'em_tratamento' | 'resolvido';
  attachments: { name: string; note: string }[];
  mindMapNodeId?: string | null;
  indicatorId?: number | null;
  createdAt: string;
}

export type MindMapNodeCategory =
  | 'root'
  | 'perspective'
  | 'problema'
  | 'causa'
  | 'consequencia'
  | 'oportunidade'
  | 'hipotese'
  | 'solucao'
  | 'custom';

export type MindMapLayoutType =
  | 'radial'
  | 'right'
  | 'left'
  | 'bilateral'
  | 'vertical'
  | 'org'
  | 'tree'
  | 'free';

export type MindMapNodeShape = 'rounded' | 'pill' | 'rect' | 'diamond' | 'note' | 'text' | 'frame';

export type WhiteboardElementKind =
  | 'mindmap'
  | 'card'
  | 'text'
  | 'sticky'
  | 'image'
  | 'frame'
  | 'sequence_step'
  | 'shape'
  | 'sheet'
  | 'calc_card';

export type GeometricShapeType = 'rectangle' | 'ellipse' | 'diamond' | 'triangle';

export type CalcFormat = 'auto' | 'currency' | 'percent' | 'number' | 'text';

export interface SheetCellData {
  raw: string;
  format?: CalcFormat;
  decimals?: number;
  bold?: boolean;
  sourceIndicatorId?: number | null;
  sourceLabel?: string;
  sourcePeriod?: string;
  sourceValue?: number | null;
}

export interface SheetNodeData {
  rows: number;
  cols: number;
  colHeaders?: string[];
  cells: Record<string, SheetCellData>;
  template?: 'blank' | 'dre' | 'meta' | 'pricing';
}

export type CalcCardOperation =
  | 'manual'
  | 'sum'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'percent_of'
  | 'percent_change'
  | 'formula';

export interface CalcCardData {
  code: string;
  mode?: 'card' | 'scientific';
  value: number | null;
  operation: CalcCardOperation;
  formula?: string;
  expression?: string;
  angleMode?: 'deg' | 'rad';
  history?: { expr: string; result: number; formatted: string }[];
  format: Exclude<CalcFormat, 'auto' | 'text'>;
  decimals?: number;
  stepPct?: number;
  sourceIndicatorId?: number | null;
  sourceLabel?: string;
  sourcePeriod?: string;
  sourceValue?: number | null;
}

export interface CompanyIndicatorSnapshot {
  id: number;
  code: string;
  name: string;
  unit: IndicatorUnit;
  latestValue: number | null;
  latestPeriod: string;
  decimals: number;
}

export type MindMapFontFamily = 'sans' | 'display' | 'hand' | 'serif' | 'mono';

export type MindMapNodeClassification =
  | 'problema'
  | 'causa'
  | 'consequencia'
  | 'oportunidade'
  | 'ideia'
  | 'solucao'
  | 'objetivo_estrategico'
  | 'indicador'
  | 'meta'
  | 'iniciativa'
  | 'acao'
  | 'informacao_livre';

export interface ImageTextAnnotation {
  id: string;
  kind: 'text';
  xPct: number;
  yPct: number;
  text: string;
  color: string;
  bgColor?: string;
  fontSize?: number;
  bold?: boolean;
}

export interface ImagePinAnnotation {
  id: string;
  kind: 'pin';
  xPct: number;
  yPct: number;
  number: number;
  label: string;
  color: string;
}

export interface ImageStrokeAnnotation {
  id: string;
  kind: 'stroke';
  points: { xPct: number; yPct: number }[];
  color: string;
  width: number;
  highlighter?: boolean;
}

export type ImageAnnotationItem =
  | ImageTextAnnotation
  | ImagePinAnnotation
  | ImageStrokeAnnotation;

export interface ImageNodeData {
  refCode: string;
  sourceNote?: string;
  originalImageUrl?: string;
  rotation?: 0 | 90 | 180 | 270;
  flipX?: boolean;
  flipY?: boolean;
  opacity?: number;
  brightness?: number;
  contrast?: number;
  objectFit?: 'contain' | 'cover';
  lockedAsBackground?: boolean;
  showAnnotations?: boolean;
  annotations: ImageAnnotationItem[];
}

export interface MindMapLinkItem {
  id: string;
  label: string;
  url: string;
}

export interface MindMapNode {
  id: string;
  label: string;
  description: string;
  category: MindMapNodeCategory;
  elementKind?: WhiteboardElementKind;
  geometricShape?: GeometricShapeType;
  lockAspectRatio?: boolean;
  sheetData?: SheetNodeData;
  calcData?: CalcCardData;
  imageData?: ImageNodeData;
  referencedImageIds?: string[];
  classification?: MindMapNodeClassification | null;
  perspective?: BscPerspectiveKey | null;
  color: string;
  bgColor?: string;
  textColor?: string;
  shape?: MindMapNodeShape;
  borderStyle?: 'solid' | 'dashed' | 'dotted' | 'none';
  borderWidth?: number;
  size?: 'sm' | 'md' | 'lg';
  fontFamily?: MindMapFontFamily;
  fontSize?: number; // px (12, 14, 16, 20, 24, 32)
  fontWeight?: 'normal' | 'semibold' | 'bold';
  textAlign?: 'left' | 'center' | 'right';
  width?: number;
  height?: number;
  showDescription?: boolean;
  stepNumber?: number;
  icon: string;
  emoji?: string;
  imageUrl?: string;
  tags?: string[];
  priority?: 'critica' | 'alta' | 'media' | 'baixa' | null;
  status?: 'rascunho' | 'em_analise' | 'prioritario' | 'concluido' | null;
  ownerName?: string;
  dueDate?: string;
  notes?: string;
  links?: MindMapLinkItem[];
  evidences?: string;
  isNote?: boolean;
  isGroup?: boolean;
  locked?: boolean;
  layerOrder?: MindMapLayerOrder;
  manualPosition?: boolean;
  x: number;
  y: number;
  collapsed?: boolean;
  parentId?: string | null;
  diagnosticId?: number | null;
  objectiveIds?: number[];
  linkedIndicatorIds?: number[];
  linkedGoalIds?: number[];
  linkedActionIds?: number[];
}

export type MindMapLayerOrder = 'back' | 'normal' | 'front';

export type MindMapEdgeStyle = 'bezier' | 'straight' | 'step' | 'zigzag';

export interface MindMapEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  color?: string;
  strokeWidth?: number;
  edgeStyle?: MindMapEdgeStyle;
  dashed?: boolean;
  dotted?: boolean;
  arrowEnd?: boolean;
  arrowStart?: boolean;
  isCrossLink?: boolean;
}

export interface MindMapViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface MindMapData {
  id: number;
  companyId: number;
  name: string;
  description?: string;
  purpose?: string;
  layoutMode?: 'auto' | 'free';
  layoutType?: MindMapLayoutType;
  viewport?: MindMapViewport;
  nodes: MindMapNode[];
  edges: MindMapEdge[];
  archivedAt?: string | null;
  createdAt?: string;
  updatedAt: string;
}

export interface MindMapVersion {
  id: number;
  mindMapId: number;
  companyId: number;
  label: string;
  nodes: MindMapNode[];
  edges: MindMapEdge[];
  viewport?: MindMapViewport;
  createdAt: string;
}

// =============================
// CORPORATE SCENARIO SIMULATOR TYPES
// =============================
export type BasePeriodMode =
  | 'month'
  | 'last_filled'
  | 'avg_3m'
  | 'avg_6m'
  | 'avg_12m'
  | 'ytd'
  | 'custom_range'
  | 'saved_scenario';

export type ScenarioModelType =
  | 'conservador'
  | 'realista'
  | 'otimista'
  | 'pessimista'
  | 'reducao_custos'
  | 'crescimento_vendas'
  | 'melhoria_rentabilidade'
  | 'reestruturacao_financeira'
  | 'personalizado';

export type VariableAdjustmentType =
  | 'pct_increase'
  | 'pct_decrease'
  | 'abs_increase'
  | 'abs_decrease'
  | 'replace'
  | 'pp_increase'
  | 'pp_decrease'
  | 'proportion_of'
  | 'target_value';

export type VariableBehaviorType =
  | 'fixed'
  | 'prop_revenue'
  | 'prop_volume'
  | 'prop_indicator'
  | 'independent'
  | 'calculated'
  | 'custom';

export type ProjectionBehavior =
  | 'constant'
  | 'compound_pct'
  | 'linear_step'
  | 'seasonal'
  | 'one_time_shock'
  | 'progressive_ramp';

export interface VariableBehaviorRule {
  indicatorCode: string;
  behavior: VariableBehaviorType;
  referenceIndicatorCode?: string;
  factor?: number; // default 1.0 elasticity
}

export interface SimulationVariable {
  id: string;
  indicatorId: number;
  indicatorCode: string;
  adjustmentType: VariableAdjustmentType;
  value: number | null;
  referenceIndicatorCode?: string;
  active: boolean;
  note?: string;
  projectionBehavior?: ProjectionBehavior;
  shockMonthIndex?: number;
  customMonthlyValues?: Record<number, number>;
}

export interface SimulationConflict {
  id: string;
  severity: 'error' | 'warning' | 'info';
  type:
    | 'duplicate_variable'
    | 'calculated_and_upstream_conflict'
    | 'calculated_override'
    | 'invalid_formula';
  indicatorCode: string;
  relatedCodes?: string[];
  message: string;
}

export interface SimulationIndicatorResult {
  indicatorId: number;
  code: string;
  name: string;
  unit: IndicatorUnit;
  customUnit: string;
  decimals: number;
  direction: IndicatorDirection;
  isCalculated: boolean;
  isFormulaOverridden: boolean;
  isPositionIndicator: boolean;
  baseValue: number | null;
  projectedValue: number | null;
  absDelta: number | null;
  pctDelta: number | null;
  ppDelta: number | null;
  monthlyImpact: number | null;
  annualizedImpact: number | null;
  targetValue: number | null;
  targetGapProjected: number | null;
  variationSentiment: 'positive' | 'warning' | 'critical' | 'neutral';
  baseTargetSentiment: 'positive' | 'warning' | 'critical' | 'neutral';
  projectedTargetSentiment: 'positive' | 'warning' | 'critical' | 'neutral';
  hitTargetInProjection: boolean;
  formulaError: string | null;
}

export interface SimulationRunResult {
  resultsByCode: Record<string, SimulationIndicatorResult>;
  resultsList: SimulationIndicatorResult[];
  conflicts: SimulationConflict[];
}

export interface DreLineConfig {
  id: string;
  indicatorCode: string;
  label: string;
  kind: 'revenue' | 'deduction' | 'cost' | 'expense' | 'subtotal' | 'margin';
  sign: 1 | -1;
  isBold?: boolean;
}

export interface WaterfallStep {
  id: string;
  label: string;
  kind: 'base' | 'delta' | 'total';
  delta: number;
  cumulativeStart: number;
  cumulativeEnd: number;
  indicatorCode?: string;
}

export interface SensitivityConfig {
  targetIndicatorCode: string;
  xIndicatorCode: string;
  xMode: 'pct' | 'abs' | 'pp' | 'replace';
  xMin: number;
  xMax: number;
  xSteps: number;
  yIndicatorCode?: string;
  yMode?: 'pct' | 'abs' | 'pp' | 'replace';
  yMin?: number;
  yMax?: number;
  ySteps?: number;
}

export interface SensitivityCell {
  xValue: number;
  yValue: number | null;
  resultValue: number | null;
  delta: number | null;
  isDeficit: boolean;
  hitsTarget: boolean;
  sentiment: 'positive' | 'warning' | 'critical' | 'neutral';
}

export interface SensitivityMatrixResult {
  xValues: number[];
  yValues: number[];
  cells: SensitivityCell[][];
  bestCell: SensitivityCell | null;
  worstCell: SensitivityCell | null;
  targetIndicatorCode: string;
}

export interface GoalSeekConfig {
  targetIndicatorCode: string;
  desiredTargetValue: number;
  adjustableIndicatorCode: string;
  minBound?: number | null;
  maxBound?: number | null;
}

export interface GoalSeekResult {
  status: 'SOLVED' | 'OUT_OF_BOUNDS' | 'NO_DEPENDENCY' | 'NO_SOLUTION' | 'MISSING_DATA';
  message: string;
  requiredValue: number | null;
  currentAdjustableValue: number | null;
  absDelta: number | null;
  pctDelta: number | null;
  achievedTargetValue: number | null;
}

export interface ProjectionConfig {
  horizonMonths: number;
  startYear: number;
  startMonth: number;
  defaultBehavior: ProjectionBehavior;
  seasonalWeights?: number[];
}

export interface ProjectionMonthPoint {
  index: number;
  year: number;
  month: number;
  label: string;
  valuesByCode: Record<string, number | null>;
}

export interface ProjectionIndicatorSummary {
  indicatorCode: string;
  isPositionIndicator: boolean;
  isFlowIndicator: boolean;
  accumulatedTotal: number | null;
  averageMonthly: number | null;
  finalMonthValue: number | null;
  simpleAnnualized: number | null;
}

export interface ProjectionResult {
  horizonMonths: number;
  months: ProjectionMonthPoint[];
  summariesByCode: Record<string, ProjectionIndicatorSummary>;
}

export interface SimulationScenario {
  id: number;
  companyId: number;
  name: string;
  modelType: ScenarioModelType;
  description: string;
  objective: string;
  basePeriodMode: BasePeriodMode;
  baseYear: number;
  baseMonth: number;
  baseCustomStart: string;
  baseCustomEnd: string;
  baselineSnapshot: Record<string, number | null>;
  variables: SimulationVariable[];
  behaviorRules: VariableBehaviorRule[];
  dreConfig: DreLineConfig[];
  projectionConfig: ProjectionConfig;
  conflictMode: 'keep_formula' | 'override_calculated';
  notes: string;
  status: 'rascunho' | 'ativo' | 'aprovado' | 'arquivado';
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyResponsible {
  id: number;
  companyId: number;
  name: string;
  roleTitle: string;
  department: string;
  email: string;
  phone: string;
  avatarColor: string;
  isActive: boolean;
  createdAt: string;
}

export type GoalProgressSource = 'metric' | 'activities';

export type GoalType =
  | 'increase'
  | 'decrease'
  | 'task_indicator'
  | 'target_percent'
  | 'target_range';

export type GoalStatus = 'no_prazo' | 'atencao' | 'em_atraso' | 'atingida';

export interface GoalLinkedActionsSummary {
  total: number;
  done: number;
  avgPercent: number;
  progressPercent: number;
  status: GoalStatus;
}

export interface StrategicObjective {
  id: number;
  companyId: number;
  name: string;
  description: string;
  perspective: BscPerspectiveKey | '';
  department: string;
  justification: string;
  ownerName: string;
  responsibleId?: number | null;
  progressPercent?: number;
  startDate: string;
  dueDate: string;
  priority: 'critica' | 'alta' | 'media' | 'baixa';
  status: 'nao_iniciado' | 'em_andamento' | 'em_risco' | 'concluido';
  weight: number;
  diagnosticId?: number | null;
  mindMapNodeId?: string | null;
  parentObjectiveId?: number | null;
  initiatives: string[];
  createdAt: string;
}

export interface ObjectiveRelation {
  id: number;
  companyId: number;
  sourceObjectiveId: number;
  targetObjectiveId: number;
  description: string;
}

export type GoalTrackingMode = 'cumulative' | 'snapshot' | 'average';

export interface GoalMonthlyProgress {
  id: number;
  goalId: number;
  companyId: number;
  year: number;
  month: number; // 1..12
  value: number | null;
  notes: string;
  updatedBy: string;
  updatedAt: string;
}

export interface Goal {
  id: number;
  companyId: number;
  name: string;
  objectiveId: number | null;
  indicatorId: number | null;
  initialValue: number;
  currentValue: number | null;
  targetValue: number;
  rangeMin: number | null;
  rangeMax: number | null;
  tolerancePercent: number;
  startDate: string;
  dueDate: string;
  monthlyTargets: Record<string, number>; // "2026-01": 100000
  trackingMode: GoalTrackingMode;
  progressSource?: GoalProgressSource;
  goalType?: GoalType | null;
  targetPercent?: number | null;
  targetTaskCount?: number | null;
  targetActionId?: number | null;
  linkedActionsSummary?: GoalLinkedActionsSummary;
  responsibleId?: number | null;
  ownerName: string;
  priority: 'critica' | 'alta' | 'media' | 'baixa';
  direction: IndicatorDirection;
  status: GoalStatus;
  notes: string;
  updatedAt: string;
}

export interface GoalHistoryItem {
  id: number;
  goalId: number;
  companyId: number;
  previousTarget: number;
  newTarget: number;
  previousCurrent: number | null;
  newCurrent: number | null;
  reason: string;
  createdAt: string;
}

export interface ActionChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface ActionPlan {
  id: number;
  companyId: number;
  title: string;
  what: string;
  why: string;
  whereText: string;
  whenDate: string;
  who: string;
  responsibleId?: number | null;
  how: string;
  howMuch: number;
  objectiveId: number | null;
  indicatorId: number | null;
  baselineIndicatorValue?: number | null;
  baselinePeriodLabel?: string;
  currentIndicatorValue?: number | null;
  currentIndicatorPeriod?: string;
  goalId: number | null;
  diagnosticId: number | null;
  meetingId: number | null;
  priority: 'critica' | 'alta' | 'media' | 'baixa';
  startDate: string;
  dueDate: string;
  completionPercent: number;
  checklist: ActionChecklistItem[];
  attachments: { name: string; url?: string }[];
  notes: string;
  status: ActionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface Meeting {
  id: number;
  companyId: number;
  meetingDate: string;
  title: string;
  participants: string;
  agenda: string;
  resultsAnalyzed: string;
  positives: string;
  problemsIdentified: string;
  decisions: string;
  pendingItems: string;
  recommendations: string;
  nextSteps: string;
  nextMeetingDate: string;
  createdAt: string;
}

export interface ReportMeetingBlocks {
  meetingDate?: string;
  meetingTitle?: string;
  participants?: string;
  agenda?: string;
  decisions?: string;
  pendingItems?: string;
  nextSteps?: string;
  nextMeetingDate?: string;
}

export interface SavedReport {
  id: number;
  companyId: number;
  title: string;
  reportType:
    | 'mensal'
    | 'reuniao'
    | 'financeiro'
    | 'comercial'
    | 'estoque'
    | 'estrategico'
    | 'metas'
    | 'planos_acao';
  year: number;
  month: number;
  selectedIndicatorIds: number[];
  includeCharts: boolean;
  includeObjectives: boolean;
  includeGoals: boolean;
  includeActions: boolean;
  includeDiagnostics: boolean;
  observations: string;
  consultantConclusion: string;
  meetingId?: number | null;
  meetingBlocks?: ReportMeetingBlocks | null;
  createdAt: string;
}

export interface ReusableTemplate {
  id: number;
  ownerId: number;
  name: string;
  category: string;
  description: string;
  isSystem: boolean;
  payload: {
    indicators?: Partial<Indicator>[];
    dashboardWidgets?: Partial<DashboardWidget>[];
    objectives?: Partial<StrategicObjective>[];
    actionTemplates?: Partial<ActionPlan>[];
  };
  createdAt: string;
}

export interface PortfolioSummary {
  totalCompanies: number;
  activeCompanies: number;
  monitoringCompanies: number;
  pendingEntriesCompanies: number;
  criticalIndicatorsCount: number;
  overdueGoalsCount: number;
  pendingActionsCount: number;
  goalsAchievedPercent: number;
  upcomingMeetings: {
    id: number;
    companyId: number;
    companyName: string;
    isDemo: boolean;
    title: string;
    date: string;
  }[];
  attentionCompanies: {
    id: number;
    tradeName: string;
    isDemo: boolean;
    status: string;
    pendingEntries: number;
    overdueGoals: number;
    pendingActions: number;
    reasons: string[];
  }[];
  recentActivities: {
    id: number;
    companyId: number | null;
    companyName: string;
    action: string;
    entity: string;
    summary: string;
    createdAt: string;
  }[];
  alerts: PortfolioCompanyAlert[];
}

// =============================
// INITIAL FINANCIAL DISCOVERY & TAX PLANNING
// =============================
export type BusinessActivityType = 'comercio' | 'servicos' | 'industria' | 'misto';

export type TaxRegimeKey =
  | 'simples_nacional'
  | 'lucro_presumido'
  | 'lucro_real'
  | 'mei';

export interface InitialAnalysisInput {
  activityType: BusinessActivityType;
  currentTaxRegime: TaxRegimeKey;
  monthlyRevenue: number;
  rbt12: number | null; // if null/0, defaults to monthlyRevenue * 12
  monthlySalesCount: number;
  salesDeductionsPct: number; // devoluções/descontos %
  customEffectiveTaxPct: number | null; // optional override of current tax %
  issRatePct: number; // 2..5%
  icmsEffectivePct: number; // effective net ICMS % for Presumido/Real
  cmvOrDirectCost: number;
  cardAndMarketplaceFees: number;
  salesCommissions: number;
  otherVariableCosts: number;
  fixedExpenses: number;
  payrollTotal: number;
  proLabore: number;
  debtServiceMonthly: number;
  desiredProfit: number;
  pmrDays: number;
  pmeDays: number;
  pmpDays: number;
  currentCashBalance: number;
  accountsReceivable: number | null;
  inventoryValue: number | null;
  accountsPayable: number | null;
  notes: string;
}

export interface TaxRegimeComparisonItem {
  regime: TaxRegimeKey;
  label: string;
  anexoLabel?: string;
  eligible: boolean;
  ineligibilityReason?: string;
  monthlySalesTax: number;
  monthlyProfitTax: number;
  monthlyPayrollInssEstimate: number;
  monthlyTotalBurden: number;
  annualTotalBurden: number;
  effectiveSalesTaxPct: number;
  effectiveTotalBurdenPct: number;
  annualSavingsVsCurrent: number;
  notes: string;
}

export interface InitialAnalysisFinding {
  id: string;
  severity: 'critica' | 'alta' | 'media' | 'oportunidade';
  perspective: BscPerspectiveKey;
  title: string;
  description: string;
  cause: string;
  metricLabel: string;
  recommendedAction: string;
}

export interface InitialAnalysisResult {
  monthlyRevenue: number;
  rbt12Effective: number;
  ticketMedio: number | null;
  deductionsValue: number;
  estimatedTaxValue: number;
  effectiveTaxRatePct: number;
  netRevenue: number;
  totalVariableCosts: number; // CMV + card + commissions + otherVar (ex-taxes)
  totalVariableWithTaxes: number;
  grossProfit: number;
  grossMarginPct: number;
  contributionMargin: number;
  contributionMarginPct: number;
  totalFixedCosts: number; // fixedExpenses + payrollTotal + proLabore
  ebitda: number;
  ebitdaMarginPct: number;
  netProfit: number;
  netMarginPct: number;
  freeCashFlowAfterDebt: number;
  breakEvenOperational: number | null;
  breakEvenFinancial: number | null;
  breakEvenEconomic: number | null;
  breakEvenSalesCount: number | null;
  safetyMarginPct: number | null;
  suggestedMarkupMultiplier: number | null;
  suggestedMarkupDivisor: number | null;
  operationalCycleDays: number;
  financialCycleDays: number;
  acoEstimated: number;
  pcoEstimated: number;
  ncgValue: number;
  ncgPctRevenue: number;
  treasuryBalance: number; // currentCashBalance - ncgValue
  cashRunwayMonths: number | null;
  fixedCostRatioPct: number;
  payrollRatioPct: number;
  fatorRPct: number;
  fatorRApplicable: boolean;
  fatorRAdditionalPayrollNeeded: number;
  fatorRAnnualNetSavings: number;
  taxComparison: TaxRegimeComparisonItem[];
  bestRegime: TaxRegimeComparisonItem | null;
  currentRegimeSummary: TaxRegimeComparisonItem | null;
  potentialAnnualTaxSavings: number;
  findings: InitialAnalysisFinding[];
}

export interface InitialAnalysisRecord {
  companyId: number;
  input: InitialAnalysisInput;
  lastAppliedAt: string | null;
  appliedYear: number | null;
  appliedMonth: number | null;
  updatedAt: string | null;
}

export interface CompanyJourneyStage {
  id: string;
  module: NavModule;
  label: string;
  shortLabel: string;
  completed: boolean;
  metricText: string;
  description: string;
}

export interface CompanyJourneySummary {
  companyId: number;
  completedStages: number;
  totalStages: number;
  hasInitialAnalysis: boolean;
  lastAppliedAt: string | null;
  indicatorsCount: number;
  filledMonthsCount: number;
  diagnosticsCount: number;
  mindMapNodesCount: number;
  objectivesCount: number;
  simulationsCount: number;
  goalsCount: number;
  actionsCount: number;
  meetingsCount: number;
  reportsCount: number;
  stages: CompanyJourneyStage[];
  nextRecommendedModule: NavModule;
}

// =============================
// EXECUTIVE GAMIFICATION & COMMERCIAL/SUPPORT FLOWS
// =============================
export interface LevelProgressInfo {
  level: number;
  title: string;
  currentXp: number;
  tierMinXp: number;
  nextLevelXp: number | null;
  xpIntoLevel: number;
  xpNeededForNext: number;
  progressPct: number;
}

export interface GamificationSquad {
  id: number;
  companyId: number;
  name: string;
  department: 'Comercial' | 'Atendimento' | 'Financeiro' | 'Operações';
  xp: number;
  targetXp: number;
  goalAttainmentPct: number;
  memberCount: number;
  activeChallengesCount: number;
}

export interface GamificationMember {
  id: number;
  companyId: number;
  squadId: number;
  squadName: string;
  name: string;
  role: string;
  initials: string;
  xp: number;
  streakDays: number;
  quotaAttainmentPct: number;
  dealsWonCount: number;
  ticketsResolvedCount: number;
  slaRatePct: number;
}

export interface GamificationChallenge {
  id: number;
  companyId: number;
  title: string;
  description: string;
  scope: 'individual' | 'equipe';
  category: 'comercial' | 'atendimento' | 'financeiro' | 'disciplina';
  squadId: number | null;
  ownerMemberId: number | null;
  ownerName: string;
  metricUnit: string;
  currentValue: number;
  targetValue: number;
  xpReward: number;
  dueDate: string;
  status: 'ativo' | 'concluido';
  updatedAt: string;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: 'comercial' | 'atendimento' | 'disciplina' | 'equipe';
  tier: 'prata' | 'ouro' | 'platina';
  xpValue: number;
  currentProgress: number;
  targetProgress: number;
  unlocked: boolean;
  metricLabel: string;
}

export interface GamificationActivityEvent {
  id: number;
  companyId: number;
  memberId: number | null;
  memberName: string;
  squadName: string;
  eventType: 'deal_won' | 'deal_stage' | 'ticket_resolved' | 'challenge_completed' | 'challenge_step' | 'kudos' | 'checkin';
  title: string;
  xpDelta: number;
  createdAt: string;
}

export type DealStage =
  | 'prospeccao'
  | 'qualificacao'
  | 'proposta'
  | 'negociacao'
  | 'ganho'
  | 'perdido';

export interface CommercialDeal {
  id: number;
  companyId: number;
  title: string;
  clientName: string;
  stage: DealStage;
  value: number;
  probability: number;
  ownerMemberId: number | null;
  ownerName: string;
  expectedCloseDate: string;
  nextAction: string;
  updatedAt: string;
}

export type TicketStatus = 'aberto' | 'em_atendimento' | 'aguardando_cliente' | 'resolvido';
export type TicketPriority = 'critica' | 'alta' | 'media' | 'normal';

export interface SupportTicket {
  id: number;
  companyId: number;
  protocol: string;
  clientName: string;
  subject: string;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
  ownerMemberId: number | null;
  ownerName: string;
  slaTargetMinutes: number;
  firstResponseMinutes: number;
  withinSla: boolean;
  csatScore: number | null;
  updatedAt: string;
}

export interface OperationsSummary {
  activePipelineValue: number;
  weightedPipelineValue: number;
  wonRevenue: number;
  wonCount: number;
  lostCount: number;
  activeDealsCount: number;
  conversionRatePct: number;
  avgTicketWon: number;
  openTicketsCount: number;
  resolvedTicketsCount: number;
  slaCompliancePct: number;
  slaBreachedOpenCount: number;
  avgCsat: number;
  avgFirstResponseMinutes: number;
}

export interface GamificationOverviewPayload {
  companyId: number;
  seasonLabel: string;
  totalCompanyXp: number;
  squads: GamificationSquad[];
  members: GamificationMember[];
  challenges: GamificationChallenge[];
  achievements: AchievementDefinition[];
  events: GamificationActivityEvent[];
  operationsSummary: OperationsSummary;
  deals: CommercialDeal[];
  tickets: SupportTicket[];
  dailyCheckinDone: boolean;
}

// =============================
// PHASE 2: CLIENT DASHBOARD & CLIENT PORTAL (READ-ONLY)
// =============================

export type ClientBlockType =
  | 'kpi_card'
  | 'evolution_chart'
  | 'goals_vs_realized'
  | 'action_plans'
  | 'consultant_note';

export interface ClientMonthlyNoteContent {
  title?: string;
  happened: string;
  why: string;
  nextStep: string;
}

export interface ClientDashboardBlock {
  id: string;
  type: ClientBlockType;
  order: number;
  /** Friendly display title shown to the client (overrides technical indicator name) */
  friendlyName?: string;
  /** Short plain-language explanation shown as a tooltip (?) in the Client Portal */
  shortExplanation?: string;
  /** Indicator ID for kpi_card or evolution_chart */
  indicatorId?: number | null;
  /** Selected goal IDs for goals_vs_realized */
  goalIds?: number[];
  /** Selected action plan IDs for action_plans */
  actionPlanIds?: number[];
  /** Monthly consultant notes keyed by YYYY-MM (plus optional fallback defaultNote) */
  monthlyNotes?: Record<string, ClientMonthlyNoteContent>;
  defaultNote?: ClientMonthlyNoteContent;
}

export interface ClientDashboardConfig {
  companyId: number;
  draftBlocks: ClientDashboardBlock[];
  publishedBlocks: ClientDashboardBlock[];
  status: 'draft' | 'published';
  hasUnpublishedChanges: boolean;
  publishedAt: string | null;
  updatedAt: string | null;
}

export interface ClientPortalUser {
  id: number;
  name: string;
  email: string;
  companyId: number;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export type ClientSemaphoreStatus = 'good' | 'warning' | 'bad' | 'neutral';

export interface ResolvedClientKpiBlock {
  id: string;
  type: 'kpi_card';
  order: number;
  friendlyName: string;
  technicalName: string;
  shortExplanation: string;
  unit: IndicatorUnit;
  customUnit: string;
  direction: IndicatorDirection;
  value: number | null;
  previousValue: number | null;
  momPct: number | null;
  targetValue: number | null;
  targetAchievementPct: number | null;
  semaphore: ClientSemaphoreStatus;
  semaphoreLabel: string;
}

export interface ResolvedClientEvolutionBlock {
  id: string;
  type: 'evolution_chart';
  order: number;
  friendlyName: string;
  technicalName: string;
  shortExplanation: string;
  unit: IndicatorUnit;
  customUnit: string;
  direction: IndicatorDirection;
  targetValue: number | null;
  points: {
    year: number;
    month: number;
    label: string;
    value: number | null;
    target: number | null;
  }[];
}

export interface ResolvedClientGoalsBlock {
  id: string;
  type: 'goals_vs_realized';
  order: number;
  title: string;
  items: {
    id: number;
    name: string;
    unit: IndicatorUnit;
    customUnit: string;
    currentValue: number | null;
    targetValue: number;
    progressPct: number;
    dueDate: string;
    semaphore: ClientSemaphoreStatus;
    statusLabel: string;
  }[];
}

export interface ResolvedClientActionsBlock {
  id: string;
  type: 'action_plans';
  order: number;
  title: string;
  items: {
    id: number;
    title: string;
    responsible: string;
    dueDate: string;
    status: ActionStatus;
    statusLabel: string;
    progressPct: number;
  }[];
}

export interface ResolvedClientNoteBlock {
  id: string;
  type: 'consultant_note';
  order: number;
  periodKey: string;
  title: string;
  happened: string;
  why: string;
  nextStep: string;
  isFromRequestedPeriod: boolean;
}

export type ResolvedClientPortalBlock =
  | ResolvedClientKpiBlock
  | ResolvedClientEvolutionBlock
  | ResolvedClientGoalsBlock
  | ResolvedClientActionsBlock
  | ResolvedClientNoteBlock;

export interface ClientPortalPayload {
  company: {
    id: number;
    tradeName: string;
    segment: string;
  };
  period: {
    year: number;
    month: number;
    availableYears: number[];
  };
  consultant: {
    name: string;
    title: string;
  };
  isPublished: boolean;
  isPreview: boolean;
  publishedAt: string | null;
  blocks: ResolvedClientPortalBlock[];
}

// =============================
// PHASE 3 — WORKFLOW CONNECTIONS
// =============================
export type PortfolioAlertType =
  | 'missing_entries'
  | 'indicator_out_of_range'
  | 'goal_attention_or_overdue'
  | 'overdue_action_plan'
  | 'upcoming_meeting_7d'
  | 'closed_month_unpublished';

export type PortfolioAlertSeverity = 'critical' | 'warning' | 'info';

export interface PortfolioCompanyAlert {
  id: string;
  companyId: number;
  companyName: string;
  isDemo: boolean;
  type: PortfolioAlertType;
  severity: PortfolioAlertSeverity;
  title: string;
  detail: string;
  count: number;
  ctaLabel: string;
  targetModule: NavModule;
  targetDashboardTab?: 'executive' | 'goals' | 'client_portal';
}

export interface AutoMeetingAgendaResult {
  suggestedTitle: string;
  agenda: string;
  resultsAnalyzed: string;
  pendingItems: string;
  summary: {
    varyingIndicatorsCount: number;
    attentionGoalsCount: number;
    urgentActionsCount: number;
    previousPendingCount: number;
  };
}

export interface DiagnosticSuggestion {
  indicatorId: number;
  indicatorCode: string;
  indicatorName: string;
  category: string;
  perspective: BscPerspectiveKey;
  unit: IndicatorUnit;
  customUnit: string;
  decimals: number;
  direction: IndicatorDirection;
  monthsOutOfRange: {
    year: number;
    month: number;
    label: string;
    value: number;
    targetLabel: string;
    sentiment: 'warning' | 'critical';
  }[];
  suggestedDiagnostic: {
    title: string;
    description: string;
    kind: Diagnostic['kind'];
    area: string;
    perspective: BscPerspectiveKey;
    cause: string;
    evidences: string;
    priority: Diagnostic['priority'];
    gravity: number;
    urgency: number;
    impact: number;
    indicatorId: number;
  };
}

// =============================
// PHASE 4 — BACKUP & PRODUCTION READINESS
// =============================
export type BackupFileKind = 'daily' | 'manual' | 'migration';

export interface BackupFileInfo {
  filename: string;
  kind: BackupFileKind;
  sizeBytes: number;
  createdAt: string;
}

export interface BackupStatusResponse {
  engine: {
    dialect: 'sqlite' | 'postgres';
    engineLabel: string;
    journalMode: string;
    dalReadyForPostgres: boolean;
  };
  databaseSizeBytes: number;
  scheduler: {
    active: boolean;
    retentionCount: number;
    scheduledHour: number;
    lastCheckAt: string | null;
    lastDailyRunAt: string | null;
    lastDailyFilename: string | null;
  };
  dailyCount: number;
  totalCount: number;
  readiness: {
    nodeEnv: 'development' | 'production' | 'test';
    httpsAppUrlConfigured: boolean;
    sessionSecretConfigured: boolean;
    sessionSecretStrong: boolean;
    trustProxyEnabled: boolean;
    forceHttpsEnabled: boolean;
    corsRestricted: boolean;
    adminPasscodeEnvConfigured: boolean;
    dbClient: 'sqlite' | 'postgres';
    backupRetentionCount: number;
    dailyBackupHour: number;
  };
  backups: BackupFileInfo[];
}

// =============================
// ACCESS CONTROL & NOTIFICATIONS
// =============================
export interface AdminNotificationItem {
  id: number;
  accessRequestId: number | null;
  category: 'manual_request' | 'blocked_login' | 'blocked_setup' | 'blocked_portal' | 'test_email' | string;
  title: string;
  message: string;
  requesterEmail: string;
  isRead: boolean;
  emailSent: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface AccessRequestItem {
  id: number;
  requesterName: string;
  requesterEmail: string;
  companyName: string;
  reason: string;
  requestType: 'manual_request' | 'blocked_login' | 'blocked_setup' | 'blocked_portal' | string;
  status: 'pending' | 'approved' | 'rejected' | string;
  ipAddress: string;
  emailSent: boolean;
  emailError: string;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AdminNotificationsResponse {
  unreadCount: number;
  pendingCount: number;
  security: {
    singleUserMode: boolean;
    adminAllowedEmail: string;
    adminNotifyEmail: string;
    soleAdminEmail: string;
    effectiveRecipientEmail: string;
    resendConfigured: boolean;
    resendFromEmail: string;
  };
  notifications: AdminNotificationItem[];
  requests: AccessRequestItem[];
}
