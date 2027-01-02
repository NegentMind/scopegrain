// Typed client for the Scopegrain JSON API (src/api/server.mjs):
// the viewer is read-only except for the governed project-config editor
// (PUT /api/config, only when the server was started with
// --allow-config-write), the governed project-data editor
// (PUT /api/data, only with --allow-data-write) and the governed global
// user-config editor (PUT /api/global-config, only with
// --allow-global-config-write); the catalog PUT is not used here.
// Every payload shape mirrors the endpoint contract; error bodies are
// {error:{code,message}} and surface as ApiError instances.

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export interface Health {
  status: 'ok';
  api: string;
  schemaVersion: number;
  serverTime: string;
  // Freshness fields are optional: a server predating the reload
  // supervisor does not send them, and the banner/restart watcher
  // degrades silently.
  startedAt?: string;
  stamp?: string;
  stale?: boolean;
  reloadMode?: 'supervised' | 'manual';
}

export interface WorkspaceArea {
  id: string;
  key: string;
  name: string;
}

export interface WorkspaceSummary {
  project: {
    name: string;
    configPath: string;
    methodology: string;
    locale: string;
    hosts: string[];
    paths: Record<string, string>;
    experimental?: { viewer?: { repo?: boolean } };
  };
  workspace: {
    workspaceId: string;
    projectId: string;
    repositoryId: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
    areas: WorkspaceArea[];
  } | null;
  counts: {
    tasks: number;
    tasksByState: Record<string, number>;
    malformedTasks: number;
    plans: number;
    artifacts: Record<string, number | null>;
    captures: number | string | null;
    journalOperations: number | string | null;
  };
}

export interface TaskDisposition {
  kind: string;
  reason?: string | null;
  at?: string | null;
  by?: string | null;
}

export interface TaskBlastRadius {
  summary: string;
  affectedPaths: string[];
  riskNote?: string;
}

export interface MalformedEntry {
  file?: string;
  error?: { code: string; message: string };
  code?: string;
  line?: string;
  id?: string | null;
  // 366 (4) additive origin marker (graph payloads): lets the viewer
  // select goal malformed by origin instead of the file literal alone.
  origin?: string;
}

export interface TaskSummary {
  id: string;
  schemaVersion: number;
  title: string;
  titleTruncated: boolean;
  state: string;
  revision: number;
  scopeCount: number;
  methodologyRoute: string | null;
  specId: string | null;
  designId: string | null;
  planKey: string | null;
  scenarioRefCount: number;
  // Derived by the summary emitter from verification.checks (the stored
  // verification record never carries a status key): 'pass' when every
  // declared check is pass, 'fail' when any check is not (fail|error
  // collapse here; task detail keeps exact per-check statuses), null
  // when the task carries no checks.
  verificationStatus: 'pass' | 'fail' | null;
  reviewVerdict: string | null;
  createdAt: string;
  updatedAt: string;
  backlog: string | null;
  disposition: TaskDisposition | null;
  priority: string | null;
  type: string | null;
  effort: string | null;
  source: string | null;
  dependsOn: string[];
  relations: Record<string, string[]>;
  goalIds: string[];
  stepsTotal: number;
  stepsDone: number;
  uncertainty: { uphill?: number; downhill?: number } | null;
  tags: string[] | null;
  blastRadius: TaskBlastRadius | null;
  // V3 semantic layer (src/api/queries taskSummary): null/absent on V1/V2.
  allowedTools: string[] | null;
  requiredCapabilities: string[] | null;
  agentRole: string | null;
  expectedOutputs: TaskExpectedOutput[] | null;
  sideEffects: 'none' | 'reversible' | 'irreversible' | null;
  executionType: 'atomic' | 'delegated' | 'hitl' | null;
  outputContract: string | null;
  reviewRubric: string | null;
  fallback: { onFail: 'stall' | 'abandon' | 'needs-human'; note?: string } | null;
  contextInheritance: 'isolated' | 'summary' | 'full' | null;
  modelTier: 'fast' | 'standard' | 'reasoning' | null;
  directives: string[] | null;
  sharedContext: Record<string, string> | null;
  dataClassification: 'public' | 'internal' | 'confidential' | 'pii' | null;
}

export interface TaskExpectedOutput {
  path: string;
  mustExist?: boolean;
  mustBeNonEmpty?: boolean;
}

export interface TaskCheck {
  command: string;
  cwd: string;
  status: string;
  evidence: string;
  verifyRun?: {
    runId: string;
    commandId: string;
    operationId: string;
    eventId: string;
    sourceHash: string;
  };
}

// Shapes mirror src/core/evidence.mjs validators field by field. The
// validators also enforce cross-field combinations (fresh vs waived
// review fields, schemaVersion-gated verifyRun/context ids); those
// invariants are server-enforced and this read-only view renders
// conditionally, so mode/verdict stay plain strings here.
export interface TaskVerification {
  schemaVersion?: 1 | 2;
  checks?: TaskCheck[];
  coverage?: {
    requirementId: string;
    scenarioId: string;
    checkIndexes: number[];
  }[];
  outcomeEvidenceId?: string;
}

export interface TaskReview {
  schemaVersion?: 1 | 2;
  mode?: string;
  verdict?: string;
  reviewer?: string;
  authorContext?: string;
  reviewerContext?: string;
  authorContextId?: string;
  reviewerContextId?: string;
  owner?: string;
  reference?: string;
  reason?: string;
}

export interface TaskMethodology {
  // Stored form (src/core/methodology-data.mjs validateMethodologyData
  // with stored=true): every assessment key is required; authorization
  // actor/reference are null exactly when status is 'missing'.
  schemaVersion: 1;
  request: string;
  intent: 'change' | 'read-only';
  authorization: {
    status: 'authorized' | 'missing' | 'declined';
    actor: string | null;
    reference: string | null;
  };
  understanding: 'sufficient' | 'insufficient';
  uncertainty: 'resolved' | 'unresolved';
  risk: 'contained' | 'named' | 'unknown';
  riskCategories: string[];
  continuity: 'diff-sufficient' | 'record-required';
  evidence: string[];
  preferredRoute: 'auto' | 'sdd';
}

export interface TaskHistoryEntry {
  at: string;
  event: string;
  state?: string;
  // transition entries (src/core/transition.mjs): from -> to are lifecycle
  // states + runId, plus stallClearance {by, reason} when leaving STALL
  // by clearance. On reassessed entries the same keys carry methodology
  // ROUTES (light|sdd|blocked, null-from on pre-methodology records), so
  // both keys are nullable.
  from?: string | null;
  to?: string | null;
  // reassessed (task 263): prior/new risk levels alongside the route pair.
  riskFrom?: string | null;
  riskTo?: string | null;
  // meta-update / evidence-repair entries: changed field names, with
  // actor/reason audited on repairs.
  fields?: string[];
  actor?: string;
  reason?: string;
  // authorized entries: the authorization reference beside the actor.
  reference?: string;
  runId?: string;
  stallClearance?: { by: string; reason: string };
  revision?: number;
  // formal-binding-migration entries (src/core/migrations.mjs): the
  // approved artifact/approval lineage behind the binding.
  migrationKey?: string;
  artifactId?: string;
  artifactDigest?: string;
  approvalId?: string;
  methodologyChange?: string;
  beforeStaticDigest?: string;
  afterStaticDigest?: string;
  journalOperationId?: string;
  [key: string]: unknown;
}

export interface TaskDetail {
  id: string;
  // Human-readable identity slug (NNN-title) when the stored record
  // carries one; legacy records may omit it. Intentionally untyped
  // omissions: createKey (creation idempotency key) and
  // consecutiveStalls (planner bookkeeping) are internal record fields
  // with no viewer surface by design.
  slug?: string | null;
  schemaVersion: number;
  title: string;
  // Defensive skew fields: the summary emitter computes these, the
  // stored detail record does not carry them; rendered when present.
  titleTruncated?: boolean;
  contract: string;
  contractTruncated: boolean;
  authorContext: string;
  authorContextTruncated: boolean;
  scope: string[];
  state: string;
  revision: number;
  verification: TaskVerification | null;
  review: TaskReview | null;
  createdAt: string;
  updatedAt: string;
  history: TaskHistoryEntry[];
  methodology?: TaskMethodology | null;
  specId?: string | null;
  designId?: string | null;
  planKey?: string | null;
  scenarioRefs?: { requirementId: string; scenarioId: string }[];
  backlog?: string | null;
  disposition?: TaskDisposition | null;
  priority?: string | null;
  severity?: string | null;
  type?: string | null;
  effort?: string | null;
  estimate?: { turns?: number; appetite?: string } | null;
  source?: string | null;
  dependsOn?: string[];
  relations?: Record<string, string[]>;
  goalIds?: string[];
  tags?: string[] | null;
  blastRadius?: TaskBlastRadius | null;
  // V3 semantic layer, optional on detail (spread of the stored record).
  allowedTools?: string[] | null;
  requiredCapabilities?: string[] | null;
  agentRole?: string | null;
  expectedOutputs?: TaskExpectedOutput[] | null;
  sideEffects?: 'none' | 'reversible' | 'irreversible' | null;
  executionType?: 'atomic' | 'delegated' | 'hitl' | null;
  outputContract?: string | null;
  reviewRubric?: string | null;
  fallback?: { onFail: 'stall' | 'abandon' | 'needs-human'; note?: string } | null;
  contextInheritance?: 'isolated' | 'summary' | 'full' | null;
  modelTier?: 'fast' | 'standard' | 'reasoning' | null;
  directives?: string[] | null;
  sharedContext?: Record<string, string> | null;
  dataClassification?: 'public' | 'internal' | 'confidential' | 'pii' | null;
  budget?: PlanBudget | null;
  analysis?: {
    blastRadius?: string; impact?: string; invariants?: string[];
    debt?: string; debugEvidence?: string; security?: string;
    performance?: string; [k: string]: unknown;
  } | null;
  steps?: {
    name?: string; text?: string; status: StepStatus;
    verify?: string; files?: string[]; action?: string;
  }[];
  notes?: ({ text: string; at?: string; by?: string } | string)[];
  skills?: string[];
  // String form is legacy/skew-defensive: the current validator admits
  // only the object form or null (src/core/tasks.mjs uncertainty check).
  uncertainty?: { uphill?: number; downhill?: number } | string | null;
  // Defensive skew field (see titleTruncated above): computed by the
  // summary emitter, not carried by the stored detail record.
  methodologyRoute?: string | null;
}

export interface TaskDoc {
  id: string;
  doc: string | null;
  docTruncated?: boolean | null;
  bytes?: number;
  updatedAt?: string;
}

export interface PlanDocSummary {
  name: string;
  title?: string;
  status?: string | null;
  kind?: string | null;
  date?: string | null;
  bytes: number;
  updatedAt: string;
}

export interface PlanDoc {
  name: string;
  doc: string;
  docTruncated?: boolean | null;
  bytes: number;
  updatedAt: string;
}

export interface ArtifactDocSummary {
  name: string;
  dir: string;
  title: string;
  status?: string | null;
  date?: string | null;
  bytes: number;
  updatedAt: string;
}

export interface ArtifactDoc {
  kind: ArtifactKind;
  name: string;
  dir: string;
  doc: string;
  docTruncated?: boolean | null;
  bytes: number;
  updatedAt: string;
}

export interface TaskList {
  tasks: TaskSummary[];
  malformed: MalformedEntry[];
  total?: number;
  truncated: boolean;
  scanTruncated?: boolean;
}

export type PlanMemberOrigin =
  | { kind: 'original' }
  | { kind: 'residual'; cause: string; discoveredAt: string };

export interface PlanMemberBlocking {
  class: 'owner-decision';
  reason: string;
  since: string | null;
  decisionRef: string | null;
  status: 'pending' | 'resolved';
  resolution: string | null;
}

// Closed V3 unions/shapes mirroring the core validators in
// src/core/plans/index.mjs (TRIAGE_DECISIONS, CYNEFIN_DOMAINS, RISK_GRADES,
// APPETITES, PLAN_TYPES, validateRiskRegister, validateIoBindings).
export type PlanTriageDecision = 'do' | 'defer' | 'skip' | 'blocked';
export type PlanCynefinDomain =
  | 'clear' | 'complicated' | 'complex' | 'chaotic' | 'confused';
export type PlanRiskGrade = 'low' | 'medium' | 'high';
export type PlanAppetite = 'hours' | 'day' | 'days' | 'weeks';
export type PlanType = 'static' | 'dynamic' | 'hybrid';

export interface PlanRiskRegisterEntry {
  risk: string;
  likelihood?: PlanRiskGrade | null;
  impact?: PlanRiskGrade | null;
  mitigation?: string | null;
  trigger?: string | null;
}

export interface PlanIoBinding {
  to: string;
  input: string;
  from: string;
  output: string;
}

// Per-member brief (PLAN_MEMBER_BRIEF_KEYS) plus the two ext annotations
// named by task 515 (PLAN_MEMBER_EXT_KEYS subset), per
// validatePlanMemberBrief/validatePlanMemberExt in the core. Absent or null
// means "not declared" — never invented content.
export interface PlanMemberBriefFields {
  premortem?: string | null;
  stopConditions?: string[] | null;
  cynefin?: PlanCynefinDomain | null;
  riskRegister?: PlanRiskRegisterEntry[] | null;
  gateJustification?: string | null;
  verifiedEvidence?: string | null;
  isItNow?: string | null;
  parameterOverrides?: Record<string, string | number | boolean> | null;
  instructionPatches?: string[] | null;
}

// Direction metadata is additive V3 data. On legacy plans these fields are
// absent; on V3 members they may be explicitly null. Both mean "not declared"
// for rendering purposes.
export interface PlanDirectionFields {
  wave?: string | null;
  lane?: string | null;
  origin?: PlanMemberOrigin | null;
  blocking?: PlanMemberBlocking | null;
}

export interface PlanReadiness extends PlanDirectionFields {
  key: string;
  id: string;
  state: string;
  status: 'closed' | 'ready' | 'blocked' | 'active' | 'triaged' | 'abandoned';
  blockedBy: string[];
}

export interface PlanMemberTask extends PlanMemberBriefFields {
  key: string;
  id: string;
  dependsOn: string[];
  title: string | null;
  state: string | null;
  disposition: TaskDisposition | null;
  triage: PlanTriageDecision | null;
  triageReason: string | null;
  rationale?: string | null;
  error?: { code: string; message: string } | null;
  // Present when the member was resolved from archive/tasks (terminal
  // record moved out of the live task store).
  archived?: boolean;
}

export type PlanStatus = 'empty' | 'pending' | 'in_progress' | 'completed';

// GET /api/plans/:key/status is API-only: the viewer detail consumes
// /api/plans/:key directly, so no typed client method exists here.
export type PlanDerivedStatus =
  'empty' | 'draft' | 'active' | 'blocked' | 'partial' | 'completed'
  | 'failed';

export interface PlanBreakdown {
  tasks: PlanMemberTask[];
  done: number;
  total: number;
  active: number;
  progress: number | null;
  status: PlanStatus;
  derivedStatus?: PlanDerivedStatus;
}

export interface PlanWaveTask extends PlanDirectionFields, PlanMemberBriefFields {
  key: string;
  id?: string;
  state?: string;
  status?: string;
  triage?: PlanTriageDecision;
}

export interface PlanWaveCounts {
  total: number;
  ready: number;
  blocked: number;
  active: number;
  closed: number;
  abandoned: number;
  triaged: number;
  residual: number;
  ownerDecision: number;
}

export interface PlanWaveLane {
  lane: string | null;
  laneMode: string;
  tasks: string[];
  counts?: PlanWaveCounts;
}

export interface PlanDeclaredWaveMember extends PlanDirectionFields {
  key: string;
  id: string;
  state: string | null;
  status: string;
  blockedBy: string[];
  triage: PlanTriageDecision | null;
  triageReason: string | null;
}

export interface PlanDeclaredWave {
  wave: string;
  counts: PlanWaveCounts;
  lanes: PlanWaveLane[];
  tasks: PlanDeclaredWaveMember[];
}

export interface PlanWaveReadiness {
  semantics: string;
  ordering: string[];
  waves: PlanDeclaredWave[];
  unassigned: Omit<PlanDeclaredWave, 'wave'> & { wave: null };
  counts: PlanWaveCounts;
}

export interface PlanWaves {
  plan: string | { key: string; title: string };
  waves: {
    wave?: number;
    parallel: boolean;
    lanes?: PlanWaveLane[];
    laneParallelWidth?: number;
    tasks: (string | PlanWaveTask)[];
  }[];
  waveReadiness?: PlanWaveReadiness | null;
  triaged?: { key: string; triage: PlanTriageDecision; reason?: string }[];
  unscheduled?: (string | PlanWaveTask)[];
  closed?: string[];
}

export interface PlanRunCheckpoint {
  at: string;
  waveCount: number;
  closed: string[];
  remaining: string[];
  completedTasks: number;
  totalTasks: number;
  percent: number;
}

export interface PlanRunState {
  persisted: boolean;
  path: string;
  run: {
    schemaVersion: number;
    planKey: string;
    revision: number;
    createdAt: string;
    updatedAt: string;
    checkpoints: PlanRunCheckpoint[];
    latest: PlanRunCheckpoint;
  } | null;
  resume: {
    totalTasks: number;
    completedTasks: number;
    remainingTasks: string[];
    remainingWaves: number;
    percent: number;
    completedSinceLastCheckpoint: string[];
    complete: boolean;
  };
}

export interface PlanSummary extends PlanBreakdown {
  key: string;
  schemaVersion: number;
  title: string;
  authorContext: string;
  inputDigest: string;
  createdAt: string;
  specId: string | null;
  designId: string | null;
  taskCount: number;
  readiness: PlanReadiness[] | null;
  readinessError: { code: string; message: string } | null;
  // V3 ext fields the list endpoint already emits (parity with
  // PlanDetail.plan); optional because legacy payloads omit them.
  request?: string | null;
  planType?: PlanType | null;
  trigger?: PlanDetail['plan']['trigger'];
  acceptanceCriteria?: string[] | null;
  deliverables?: PlanDetail['plan']['deliverables'];
  synthesisStrategy?: PlanDetail['plan']['synthesisStrategy'];
  replanPolicy?: PlanDetail['plan']['replanPolicy'];
  executiveSummary?: string | null;
  autonomyPolicy?: PlanDetail['plan']['autonomyPolicy'];
  concurrencyPolicy?: PlanDetail['plan']['concurrencyPolicy'];
  ttlSeconds?: number | null;
  supersedes?: string | null;
  version?: number | null;
  ioBindings?: PlanIoBinding[] | null;
  directives?: string[] | null;
  sharedContext?: Record<string, string> | null;
  dataClassification?: PlanDetail['plan']['dataClassification'];
}

export interface PlanList {
  plans: PlanSummary[];
  malformed: MalformedEntry[];
  /** Present when the list was paged (BC-VI-007); absent on legacy payloads. */
  total?: number;
  truncated?: boolean;
  scanTruncated?: boolean;
}

// GET /api/graph/files: Meta -> Plan -> Task crossed with the structure
// index and recorded file paths. `indexed:null`/`matched:null` means
// absent data, never invented metadata.
export interface GraphFileImpact {
  path: string;
  // 'scope' is intentionally absent: scope regions are a separate
  // section, never a `via` source.
  via: ('step' | 'progress' | 'activity')[];
  // Index sentinels: lines/bytes may be -1 and lang '-' (not measured).
  indexed: { lang: string; bytes: number; lines: number } | null;
}

export interface GraphTaskNode {
  id: string;
  title: string | null;
  state: string;
  planKey: string | null;
  goalIds: string[] | null;
  scope: { region: string; matched: number | null; sample: string[] }[];
  files: GraphFileImpact[];
  filesTruncated: boolean;
}

export interface GraphFiles {
  schemaVersion: number;
  index: {
    present: boolean;
    generatedAt?: string | null;
    statOnly?: boolean | null;
    filesTruncated?: boolean;
    // 707: persisted import-resolution bias from the structure index
    // (276) — `unresolvedLanguages` are the external-only ones.
    // Optional: absent on legacy payloads / when no index is present.
    graph?: {
      languages: Record<string, { importResolution: string }>;
      unresolvedLanguages: string[];
    };
  };
  goals: {
    id: string;
    title: string | null;
    status: string;
    linkedPlanKeys: string[] | null;
  }[];
  plans: {
    key: string;
    title: string;
    members: { key: string; id: string }[];
  }[];
  // Tail window applied to each recorded log; `truncated:true` means
  // older recorded paths exist beyond this view.
  worklogTail: Record<'progress' | 'activity',
    { tail: number; truncated: boolean; malformed: number }>;
  malformed: MalformedEntry[];
  tasks: GraphTaskNode[];
  tasksTotal: number;
  truncated: boolean;
  scanTruncated?: boolean;
}

export interface LinkSuggestion {
  sourceId: string;
  targetId: string;
  kind: 'dependsOn' | 'see' | 'supersedes' | 'duplicateOf' | 'blocks';
  reason: 'plan-dag' | 'title-sim';
  evidence: Record<string, unknown>;
  sourceRevision: number | null;
  sourceTitle: string | null;
  targetTitle: string | null;
}

export interface LinkSuggestions {
  suggestions: LinkSuggestion[];
  tasksTotal: number;
}

export interface PlanAggregateRisk {
  level: 'low' | 'medium' | 'high';
  rationale: string;
  assessedAt: string | null;
  assessedBy: string | null;
}

export interface PlanCloseContract {
  appliesTo: 'all-members';
  verification: 'required' | 'optional' | null;
  review: 'independent-required' | 'owner-waiver-allowed' | null;
  outcome: 'required' | 'optional' | null;
  requirements: string[] | null;
  notes: string | null;
}

export interface PlanStandingAuthorization {
  id: string;
  actor: string;
  reference: string;
  approvalId: string | null;
  scope: 'plan';
  issuedAt: string;
  expiresAt: string | null;
  note: string | null;
}

export interface PlanBudget {
  turns?: number | null;
  notes?: string | null;
  maxIterations?: number | null;
  maxRecordedOperations?: number | null;
  maxSubAgentDispatches?: number | null;
  maxConsecutiveFails?: number | null;
  maxDurationMinutes?: number | null;
}

export interface PlanDetail extends PlanBreakdown {
  plan: {
    schemaVersion: number;
    key: string;
    title: string;
    authorContext: string;
    inputDigest: string;
    tasks: ({ key: string; id: string; dependsOn: string[] }
      & PlanDirectionFields & PlanMemberBriefFields)[];
    createdAt: string;
    specId?: string | null;
    designId?: string | null;
    appetite?: PlanAppetite | null;
    cynefin?: PlanCynefinDomain | null;
    // V3 keys (PLAN_V3_KEYS required + PLAN_V3_EXT_KEYS additive in
    // src/core/plans/index.mjs). createKey is deliberately NOT surfaced:
    // it is the creation idempotency token, not plan content. trigger /
    // deliverables / policies mirror the closed core validators.
    triage?: Record<string,
      { decision: PlanTriageDecision; reason?: string | null }> | null;
    premortem?: string | null;
    riskRegister?: PlanRiskRegisterEntry[] | null;
    request?: string | null;
    planType?: PlanType | null;
    trigger?: {
      kind: 'manual' | 'scheduled' | 'event' | 'derived';
      ref: string | null;
    } | null;
    acceptanceCriteria?: string[] | null;
    deliverables?: {
      path: string; mustExist?: boolean; mustBeNonEmpty?: boolean;
    }[] | null;
    executiveSummary?: string | null;
    synthesisStrategy?: 'last-task' | 'aggregate' | 'summarizer' | 'manual' | null;
    replanPolicy?: 'strict-abort' | 'insert-remediation' | 'prune-branch' | 'manual' | null;
    autonomyPolicy?: 'full-auto' | 'approve-first' | 'gate-on-critical' | null;
    concurrencyPolicy?: 'allow-parallel' | 'queue' | 'cancel-replace' | null;
    ioBindings?: PlanIoBinding[] | null;
    directives?: string[] | null;
    sharedContext?: Record<string, string> | null;
    dataClassification?: 'public' | 'internal' | 'confidential' | 'pii' | null;
    ttlSeconds?: number | null;
    supersedes?: string | null;
    version?: number | null;
    stopConditions?: string[] | null;
    waveOrder?: string[] | null;
    aggregateRisk?: PlanAggregateRisk | null;
    closeContract?: PlanCloseContract | null;
    standingAuthorizations?: PlanStandingAuthorization[] | null;
    budget?: PlanBudget | null;
  };
  readiness: PlanReadiness[];
  readinessError?: { code: string; message: string } | null;
  waves: PlanWaves | null;
  wavesError: { code: string; message: string } | null;
  runState?: PlanRunState | null;
  runStateError?: { code: string; message: string } | null;
}

export type ArtifactKind =
  | 'spec' | 'design' | 'migration' | 'report' | 'research'
  | 'decision' | 'lesson' | 'handoff' | 'review';

export interface ArtifactSummary {
  id: string;
  kind: ArtifactKind;
  schemaVersion: number;
  title: string;
  body: string;
  bodyTruncated: boolean;
  references: string[];
  createdAt: string;
  data: unknown;
}

export interface ArtifactList {
  kind: ArtifactKind;
  artifacts: ArtifactSummary[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
}

export interface JournalEvent {
  schemaVersion: number;
  eventId: string;
  operationId: string;
  journalSequence: number;
  workspaceId: string;
  projectId: string;
  repositoryId: string;
  areaIds: string[];
  sourceKind: string;
  recordId: string;
  sourceRevision: number | null;
  sourceRel: string;
  previousHash: string | null;
  sourceHash: string;
  snapshotRef: string;
  operation: string;
  createdAt: string;
}

export interface JournalOperationSummary {
  operationId: string;
  state: 'prepared' | 'committed' | 'abandoned' | string;
  intentDigest: string;
  createdAt: string;
  eventCount: number;
  sourceKinds: string[];
  recordIds: string[];
  hasRecovery: boolean;
}

export interface JournalOperationList {
  operations: JournalOperationSummary[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
}

export interface JournalOperationDetail {
  operationId: string;
  state: string;
  intentDigest: string;
  intent: {
    schemaVersion: number;
    operationId: string;
    state: string;
    createdAt: string;
    events: JournalEvent[];
  };
  recovery: {
    action: string;
    reason: string;
    decidedAt: string;
    [key: string]: unknown;
  } | null;
  commitConfirmedAt?: string | null;
}

// Bounded journal snapshot content (527): hash-verified bytes resolved
// inside the journal by (operationId, eventId); `truncated`/`bytes`/
// `servedBytes`/`maxBytes` declare the cap honestly, and `contentType`/
// `encoding` describe the served bytes (utf8 text, or base64 binary).
export interface JournalSnapshotContent {
  operationId: string;
  eventId: string;
  snapshotRef: string;
  sourceHash: string;
  contentType: string;
  encoding: 'utf8' | 'base64' | string;
  content: string;
  truncated: boolean;
  bytes: number;
  servedBytes: number;
  maxBytes: number;
}

// Unacknowledged journal events awaiting remote ack (BC-VI-027).
export interface JournalPendingItem {
  operationId: string;
  eventId: string;
  journalSequence: number;
  state: string;
  intentDigest: string;
  sourceKind: string;
  recordId: string;
  operation: string;
}

export interface JournalPendingList {
  pending: JournalPendingItem[];
  nextAfterSequence: number | null;
}

export type CaptureStatus =
  | 'proved' | 'drifted' | 'unconfirmed' | 'unproved' | 'malformed' | 'error';

export interface CaptureItem {
  id: string;
  status: CaptureStatus;
  ownershipConfirmed: boolean;
  record: {
    kind: string;
    revision: number;
    category: string;
    title: string;
    summary: string;
    summaryTruncated: boolean;
    subjectId: string | null;
    supersedes: string | null;
    capturedAt: string;
    provenance: { basis: string; origin: string };
  } | null;
  scope: { areaIds: string[] } | null;
  locator: { operationId: string; eventId: string } | null;
  error?: { code: string; message: string };
}

export interface CaptureList {
  captures: CaptureItem[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
}

// GET /api/notes: the proven note store (read-only). `body` is capped by the
// API with bodyTruncated as the sole signal; `scope` carries the ownership
// area ids.
export interface NoteSummary {
  id: string;
  title: string;
  body: string;
  bodyTruncated: boolean;
  tags: string[];
  createdAt: string;
  scope?: { areaIds: string[] };
}

export interface NoteList {
  notes: NoteSummary[];
  malformed: MalformedEntry[];
  truncated: boolean;
}

export type MemoryLogName =
  | 'lessons' | 'outcomes' | 'progress' | 'goals' | 'activity';

export interface MemoryLogResult {
  log: MemoryLogName;
  entries: Record<string, unknown>[];
  malformed: MalformedEntry[];
  /** True when older entries exist beyond the returned tail window. */
  truncated?: boolean;
  /** Effective window size served (the requested tail, clamped). */
  tail?: number;
}

export interface GoalLinkedTask {
  id: string;
  title: string;
  state: string;
  disposition: TaskDisposition | null;
  priority: string | null;
  type: string | null;
  planKey?: string | null;
}

// Mirrors validateGoalMetric in src/core/worklog.mjs (closed keys).
export interface GoalMetric {
  name: string;
  operator: 'lt' | 'lte' | 'eq' | 'gte' | 'gt';
  target: number | string;
  current?: number | string | null;
  source?: string | null;
}

// The nine goal-status literals of the core GOAL_STATUSES universe
// (src/core/worklog.mjs): legacy open|achieved|dropped coexist with
// the V2 lifecycle, and listGoals returns them unfiltered.
export type GoalStatus =
  | 'open' | 'achieved' | 'dropped'
  | 'proposed' | 'active' | 'at-risk' | 'verifying' | 'stalled'
  | 'abandoned';

export interface Goal {
  id: string;
  title: string;
  description: string | null;
  status: GoalStatus;
  horizon: string | null;
  metrics: string | null;
  // V2 optional fields (validateGoalV2Fields in worklog.mjs): emitted
  // only when declared on the stored record; absent/null = V1 shape.
  priority?: 'p0' | 'p1' | 'p2' | 'p3' | null;
  deadline?: string | null;
  modality?: 'milestone' | 'continuous' | null;
  parentGoalId?: string | null;
  linkedPlanKeys?: string[] | null;
  successMetrics?: GoalMetric[] | null;
  guardrails?: (string | GoalMetric)[] | null;
  notes?: string | null;
  tasks: GoalLinkedTask[];
  taskCount: number;
  tasksDone: number;
  progress: number | null;
  [key: string]: unknown;
}

export interface GoalList {
  goals: Goal[];
  malformed: MalformedEntry[];
  /** Byte/archive degradation only: goals are read whole-log, so this
   * means older goal records may exist beyond the byte window. */
  truncated?: boolean;
  tail?: number;
}

// GET /api/goals/:id is API-only: the Goals view renders the goal list
// payload directly, so no typed client method exists here.

export type ChecklistItemStatus = 'pending' | 'pass' | 'fail' | 'na';

export type StepStatus = 'done' | 'skipped' | 'pending';

export interface ChecklistItem {
  id: string;
  status: ChecklistItemStatus;
  text: string;
  textTruncated: boolean;
  note: string | null;
}

export interface ChecklistSummary {
  id: string;
  taskId: string;
  title: string;
  titleTruncated: boolean;
  revision: number;
  createdAt: string;
  updatedAt: string;
  items: ChecklistItem[];
  counts: Record<ChecklistItemStatus, number>;
}

export interface ChecklistList {
  checklists: ChecklistSummary[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
}

export interface ConstitutionPrinciple {
  id: string;
  title: string;
  statement: string;
}

export interface Constitution {
  schemaVersion: number;
  version: string;
  principles: ConstitutionPrinciple[];
  complexity: {
    principles: number;
    historyEntries: number;
    statementChars: number;
  };
  history: { version: string; bump: string; at: string; summary: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface ConstitutionResponse { constitution: Constitution | null }

export interface ActiveTaskResponse {
  task: TaskSummary | null;
  source: 'env' | 'file' | null;
  error?: { code: string; message: string };
}

// Mirrors src/telemetry/sessions.mjs SessionConsumption. Optional on Metrics:
// the API attaches it from the declared session records.
export interface SessionConsumption {
  // For session aggregates this describes the declared-only `tokens`
  // figure; estimated presence rides in estimatedTokens/estimatedEvents.
  posture: 'real' | 'estimated' | 'unavailable' | 'declared';
  provider: string;
  sessionId: string | null;
  acu: { used: number; limit: number | null } | null;
  tokens: { prompt: number; completion: number; total: number } | null;
  source: 'api' | 'estimator' | 'none';
  estimator: 'utf8-bytes/4' | null;
  declaredEvents?: number;
  estimatedTokens?: { prompt: number; completion: number; total: number };
  estimatedEvents?: number;
  unavailableEvents?: number;
  sessions?: number;
  sessionsTruncated?: boolean;
  fetchedAt: string | null;
  reason: string | null;
}

export interface OutcomeMetrics {
  count: number;
  byTerminalState: Record<string, number>;
  coverage: { full: number; partial: number; unavailable: number };
  transiciones: { total: number; media: number | null };
  reworks: { total: number; tasa: number | null };
  duracionMs: { p50: number | null; p95: number | null; p99: number | null };
  estTok: { total: number | null; p50: number | null };
  intervenciones: { total: number; media: number | null };
  tokens: { realTotal: number | null; realCoverage: number | null };
  // Diagnostic coverage of the skills log behind skillOutcomes: the
  // heading keeps the truncated flag (BC-VD-009) and a muted line under
  // the skills table shows the entries/skipped/malformed magnitudes (486).
  skillOutcomeCoverage?: {
    entries: number; skipped: number; truncated: boolean; malformed: number;
  };
}

// Mirrors src/core/surface-usage.mjs (the `metrics --usage` report). The
// CLI assembles the catalog and the API forwards it as plain data, so the
// section is present only when the server process received one.
export interface SurfaceUsageRow {
  name: string;
  uses: number;
  activeDays: number;
  firstAt: string;
  lastAt: string;
  classification: 'core' | 'occasional' | 'never';
  criticality: 'declared-critical' | 'undeclared';
  signals: string[];
}

export interface SurfaceUsageSection {
  catalogSize: number;
  usedCount: number;
  neverCount: number;
  byClass: { core: number; occasional: number; never: number };
  top: SurfaceUsageRow[];
  neverUsed: string[];
  criticalNeverUsed: string[];
  orphans: SurfaceUsageRow[];
}

export interface SurfaceUsage {
  schemaVersion: number;
  window: {
    mode: 'all' | 'bounded';
    now: string;
    from: string | null;
    days: number | null;
    tail: number | null;
  };
  thresholds: { coreMinUses: number; coreMinActiveDays: number };
  coverage: {
    eventsTotal: number;
    skippedMalformed: number;
    afterNow: number;
    beforeWindow: number;
    droppedByTail: number;
    inWindow: number;
    signals: Record<string, number>;
  };
  cli: SurfaceUsageSection;
  mcp: SurfaceUsageSection;
  unknown: { bucketCount: number; buckets: SurfaceUsageRow[] };
  reader: {
    logs: Record<
      string,
      { entries: number; malformed: number; truncated: boolean }
    >;
    gateDecisions: {
      count: number; entries: number; malformed: number; truncated: boolean;
    };
    journal: {
      status: 'ok' | 'unavailable';
      reasonCode?: string;
      operations: number;
      committedOperations: number;
      skippedNonCommittedOperations: number;
      events: number;
    };
  };
  limits: string[];
}

export interface VerifyRunCommandMetrics {
  commandId: string;
  command: string;
  cwd: string;
  samples: number;
  durationMs: { p50: number | null; p95: number | null; last: number | null };
  results: { pass: number; fail: number; error: number };
  budget: {
    declared: boolean;
    baselineMs: number | null;
    thresholdMs: number | null;
    status: 'ok' | 'regression' | 'undeclared' | 'no-samples';
    regressed: boolean;
    lastOverBudget: boolean;
    p95OverBudget: boolean;
    deltaMs: number | null;
    ratio: number | null;
  };
}

export interface VerifyRunMetrics {
  schemaVersion: number;
  baseline: {
    declared: boolean;
    source: string | null;
    threshold: { multiplier: number; minSlackMs: number } | null;
    commandsDeclared: number;
  };
  coverage: {
    approvedCommands: number;
    commandsWithRuns: number;
    commandsWithoutRuns: number;
    artifactsScanned: number;
    validArtifacts: number;
    malformedArtifacts: number;
    unmatchedArtifacts: number;
    truncated: boolean;
  };
  commands: VerifyRunCommandMetrics[];
  undeclaredBudgetCommands: number;
  storeError?: { code: string; message: string };
}

// Local retention signals (task dd8f1293), derived on read from recorded
// state only: no external telemetry and no automatic upload. Mirrors
// src/core/metrics.mjs retentionSignals().
export interface RetentionSignals {
  schemaVersion: number;
  privacy: {
    localOnly: boolean;
    externalTelemetry: boolean;
    automaticUpload: boolean;
    aggregateOnly: boolean;
    recordedDataOnly: boolean;
  };
  conversion: {
    status: 'ok' | 'empty';
    issues: number;
    results: number;
    resultsFail: number;
    inProgress: number;
    abandoned: number;
    conversionRate: number | null;
    outcomeRate: number | null;
    coverage: { tasksConsidered: number };
    limits: string[];
  };
  repeatedTeams: {
    status: 'ok' | 'empty';
    contexts: number;
    recurringContexts: number;
    repeatRate: number | null;
    tasks: number;
    tasksWithDistinctReviewer: number;
    coverage: { tasks: number; withAuthorContext: number };
    limits: string[];
  };
  hosts: {
    status: 'ok' | 'empty';
    configured: string[];
    recorded: {
      host: string;
      configured: boolean;
      decisions: number;
      activeDays: number;
      returning: boolean;
      firstAt: string | null;
      lastAt: string | null;
    }[];
    untaggedDecisions: number;
    coverage: {
      decisionsRead: number;
      totalDecisions: number;
      malformed: number;
      truncated: boolean;
      segments: number;
      error?: string;
    };
    thresholds: { returningMinActiveDays: number };
    retentionRate: number | null;
    limits: string[];
  };
  defaultCost: {
    status: 'ok' | 'empty';
    posture: 'declared' | 'estimated' | 'unavailable';
    estimator: string;
    outcomeSnapshots: {
      outcomes: number;
      estimatedTokensTotal: number | null;
      estimatedTokensP50: number | null;
      coverage: { full: number; partial: number; unavailable: number };
    };
    sessionTokens: {
      sessions: number;
      posture: 'real' | 'declared' | 'estimated' | 'unavailable';
      declared: { prompt: number; completion: number; total: number; events: number };
      estimated: { prompt: number; completion: number; total: number; events: number };
      unavailableEvents: number;
      truncated: boolean;
    };
    contextBytes: {
      available: boolean;
      requests: number;
      bytesTotal: number;
      bytesMax: number;
    };
    limits: string[];
  };
  limits: string[];
}

export interface Metrics {
  outcomes?: OutcomeMetrics;
  verifyRuns?: VerifyRunMetrics;
  sessionConsumption?: SessionConsumption;
  surfaceUsage?: SurfaceUsage;
  retentionSignals?: RetentionSignals;
  sessionTokens?: { prompt: number; completion: number; total: number };
  schemaVersion: number;
  tasks: {
    total: number;
    byState: Record<string, number>;
    byBacklog: Record<string, number>;
    byType: Record<string, number>;
    byPriority: Record<string, number>;
    byDisposition: Record<string, number>;
  };
  verification: {
    checksTotal: number;
    checksPassed: number;
    passRate: number | null;
    firstTryTotal: number;
    firstTryPass: number;
    firstTryRate: number | null;
  };
  durationMs: { p50: number | null; p95: number | null; p99: number | null };
  skillOutcomes: Record<string, { ok: number; fail: number }>;
  malformed: MalformedEntry[];
}

export interface ReportList {
  reports: string[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
}

export interface ReportDetail {
  name: string;
  report: {
    schemaVersion: number;
    status: string;
    summary?: { ok: number; warnings: number; failures: number };
    checks?: { name: string; ok: boolean; detail: string; severity?: string }[];
    [key: string]: unknown;
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // fall through to the generic error below
  }
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)
      ?.error;
    throw new ApiError(
      res.status,
      err?.code ?? 'HTTP_ERROR',
      err?.message ?? `request failed with status ${res.status}`,
    );
  }
  return body as T;
}

/** Server-side list ordering (BC-VI-012): 'desc' = most recent first. */
export type ListOrder = 'asc' | 'desc';

export const api = {
  health: () => request<Health>('/api/health'),
  workspace: () => request<WorkspaceSummary>('/api/workspace'),
  tasks: (limit = 200, offset = 0, order?: ListOrder) =>
    request<TaskList>(
      `/api/tasks?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  task: (id: string) =>
    request<{ task: TaskDetail }>(`/api/tasks/${encodeURIComponent(id)}`),
  taskDoc: (id: string) =>
    request<TaskDoc>(`/api/tasks/${encodeURIComponent(id)}/doc`),
  taskLinkSuggestions: () =>
    request<LinkSuggestions>('/api/tasks/link-suggest'),
  // 405 P3: an explicit offset is never silently dropped. Without a
  // limit it travels on its own (?offset=) and the server applies its
  // default page limit; no limit and offset 0 sends no params at all
  // (the legacy unpaged full list).
  plans: (limit?: number, offset = 0) =>
    request<PlanList>('/api/plans' + (limit === undefined && offset === 0 ? ''
      : limit === undefined ? `?offset=${encodeURIComponent(offset)}`
      : `?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`)),
  graphFiles: (limit = 500, offset = 0) =>
    request<GraphFiles>(
      `/api/graph/files?limit=${encodeURIComponent(limit)}` +
      `&offset=${encodeURIComponent(offset)}`),
  // Same offset contract as plans() above (405 P3).
  planDocs: (limit?: number, offset = 0) =>
    request<{ docs: PlanDocSummary[]; truncated?: boolean; total?: number; scanTruncated?: boolean }>(
      '/api/plan-docs' + (limit === undefined && offset === 0 ? ''
        : limit === undefined ? `?offset=${encodeURIComponent(offset)}`
        : `?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`)),
  planDoc: (name: string) =>
    request<PlanDoc>(`/api/plan-docs/${encodeURIComponent(name)}`),
  plan: (key: string) =>
    request<PlanDetail>(`/api/plans/${encodeURIComponent(key)}`),
  artifactDocs: (kind: ArtifactKind) =>
    request<{
      kind: ArtifactKind;
      docs: ArtifactDocSummary[];
      truncated?: boolean;
      total?: number;
    }>(
      `/api/artifact-docs?kind=${encodeURIComponent(kind)}`),
  // 499: optional dir (from the doc's list entry) disambiguates
  // same-name docs in canonical vs legacy dirs; omitted = server
  // first-match, as before.
  artifactDoc: (kind: ArtifactKind, name: string, dir?: string) =>
    request<ArtifactDoc>(
      `/api/artifact-docs/${encodeURIComponent(kind)}/${encodeURIComponent(name)}` +
      (dir ? `?dir=${encodeURIComponent(dir)}` : '')),
  artifacts: (kind: ArtifactKind, limit = 200, offset = 0, order?: ListOrder) =>
    request<ArtifactList>(
      `/api/artifacts?kind=${encodeURIComponent(kind)}&limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  artifact: (kind: ArtifactKind, id: string) =>
    request<{ artifact: ArtifactSummary }>(
      `/api/artifacts/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`),
  journalOperations: (limit = 200, offset = 0, order?: ListOrder, archived = false) =>
    request<JournalOperationList>(
      `/api/journal/operations?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '') +
      (archived ? `&archived=1` : '')),
  journalOperation: (id: string) =>
    request<JournalOperationDetail>(
      `/api/journal/operations/${encodeURIComponent(id)}`),
  journalSnapshot: (operationId: string, eventId: string) =>
    request<JournalSnapshotContent>(
      `/api/journal/operations/${encodeURIComponent(operationId)}/events/${encodeURIComponent(eventId)}/snapshot`),
  journalPending: (limit = 50, afterSequence = 0) =>
    request<JournalPendingList>(
      `/api/journal/pending?limit=${encodeURIComponent(limit)}&afterSequence=${encodeURIComponent(afterSequence)}`),
  captures: (limit = 200, offset = 0, order?: ListOrder) =>
    request<CaptureList>(
      `/api/captures?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  // Read-only notes surface: optional text query (title/body/tags) and a
  // bounded page limit. No create/edit call exists in the viewer.
  notes: (q?: string, limit = 50) =>
    request<NoteList>(
      `/api/notes?limit=${encodeURIComponent(limit)}` +
      (q ? `&q=${encodeURIComponent(q)}` : '')),
  memory: (log: MemoryLogName, tail = 200, archives = false) =>
    request<MemoryLogResult>(
      `/api/memory?log=${encodeURIComponent(log)}&tail=${encodeURIComponent(tail)}` +
      (archives ? `&archives=1` : '')),
  goals: () => request<GoalList>('/api/goals'),
  checklists: (limit = 200, offset = 0, order?: ListOrder) =>
    request<ChecklistList>(
      `/api/checklists?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  constitution: () => request<ConstitutionResponse>('/api/constitution'),
  activeTask: () => request<ActiveTaskResponse>('/api/active-task'),
  metrics: () => request<Metrics>('/api/metrics'),
  reports: (limit = 200, offset = 0, order?: ListOrder) =>
    request<ReportList>(
      `/api/reports?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  report: (name: string) =>
    request<ReportDetail>(`/api/reports/${encodeURIComponent(name)}`),
  sessions: (limit = 200, offset = 0, order?: ListOrder) =>
    request<SessionList>(
      `/api/sessions?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  session: (id: string) =>
    request<{ session: SessionRecord; resumeContext?: SessionResumeContext }>(
      `/api/sessions/${encodeURIComponent(id)}`),
  approvals: (limit = 200, offset = 0, order?: ListOrder) =>
    request<ApprovalList>(
      `/api/approvals?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}` +
      (order ? `&order=${encodeURIComponent(order)}` : '')),
  approval: (id: string) =>
    request<{ approval: ApprovalRecord }>(`/api/approvals/${encodeURIComponent(id)}`),
  catalog: () => request<CatalogResponse>('/api/catalog'),
  catalogDoc: (kind: string, id: string, locale?: string) =>
    request<CatalogDocResponse>(
      `/api/catalog/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`
      + (locale ? `?locale=${encodeURIComponent(locale)}` : '')),
  // Governed project-config editor (f3-project-settings). Every PUT on the
  // write channel carries the per-startup token fetched same-origin; the
  // body is closed: {field, value} previews, {field, value, expectedDigest}
  // applies under CAS.
  config: () => request<ConfigResponse>('/api/config'),
  configPreview: (field: string, value: string, writeToken: string) =>
    request<ConfigEditPreview>('/api/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({ field, value }),
    }),
  configApply: (
    field: string,
    value: string,
    expectedDigest: string,
    writeToken: string,
  ) =>
    request<ConfigEditApplied>('/api/config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({ field, value, expectedDigest }),
    }),
  // Governed global user-config editor (f3-global-settings). Same closed
  // preview-then-CAS shape as the project-config editor, but the channel
  // only edits the user's global onboarding defaults and never a
  // workspace config.
  globalConfig: () => request<GlobalConfigResponse>('/api/global-config'),
  globalConfigPreview: (
    field: string,
    value: GlobalConfigValue,
    writeToken: string,
  ) =>
    request<GlobalConfigEditPreview>('/api/global-config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({ field, value }),
    }),
  globalConfigApply: (
    field: string,
    value: GlobalConfigValue,
    expectedDigest: string,
    writeToken: string,
  ) =>
    request<GlobalConfigEditApplied>('/api/global-config', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({ field, value, expectedDigest }),
    }),
  // Governed project-data editor (f3-project-data-edit): the same closed
  // body, preview-then-CAS shape. The CAS token is expectedDigest
  // (context.md, superseding note) or expectedRevision (task fields);
  // `target` names the note/task the field applies to.
  data: () => request<DataResponse>('/api/data'),
  dataPreview: (
    field: string,
    value: unknown,
    writeToken: string,
    target?: string,
  ) =>
    request<DataEditPreview>('/api/data', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({
        field, ...(target === undefined ? {} : { target }), value,
      }),
    }),
  dataApply: (
    field: string,
    value: unknown,
    cas: { expectedDigest?: string | null; expectedRevision?: number },
    writeToken: string,
    target?: string,
  ) =>
    request<DataEditApplied>('/api/data', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Scopegrain-Write-Token': writeToken,
      },
      body: JSON.stringify({
        field, ...(target === undefined ? {} : { target }), value, ...cas,
      }),
    }),
  writeToken: () => request<WriteTokenResponse>('/api/write-token'),
  verify: () => request<VerifyResponse>('/api/verify'),
  vantadb: () => request<VantaDBResponse>('/api/vantadb'),
  workflow: () => request<WorkflowResponse>('/api/workflow'),
  rulesIndex: () => request<RulesIndexResponse>('/api/rules'),
  // Read-only GitHub status (f1-pr-issues). No limit by default: the
  // server's bounded default (30) applies.
  repo: () => request<RepoStatus>('/api/repo'),
};

export interface SessionSummary {
  id: string;
  taskId: string;
  limit: number;
  used: number;
  revision: number;
  createdAt: string;
  updatedAt: string;
  events: number;
}
export interface SessionEvent {
  action: string;
  evidence: string;
  context: string;
  at: string;
  // Self-reported caller tokens (v2+ events); never observed metering.
  tokens?: { prompt: number; completion: number; total: number };
  // Stated per event by the v3 writer; absent on legacy v1/v2 events
  // (tokens there imply 'declared', tokenless implies 'unavailable').
  tokenPosture?: 'declared' | 'estimated' | 'unavailable';
}
export interface SessionRecord extends Omit<SessionSummary, 'events'> {
  events: SessionEvent[];
  // Writer schema is v3; stored v1 documents lack tokenLimit entirely.
  tokenLimit?: number | null;
}
export interface SessionResumeContext {
  task: {
    id: string;
    title: string;
    state: string;
    revision: number;
    scope: string[];
    planKey: string | null;
    specId: string | null;
    designId: string | null;
    goalIds: string[];
  } | null;
  budget: { used: number; limit: number; remaining: number; percent: number };
  tokenUsage?: {
    // Declared-posture total only (historical key); estimated tokens are
    // broken out below and never counted here or against the budget.
    reported: number;
    declared?: { prompt: number; completion: number; total: number; events: number };
    estimated?: { prompt: number; completion: number; total: number; events: number };
    unavailableEvents?: number;
    posture?: 'declared' | 'estimated' | 'unavailable' | 'mixed';
    limit: number | null;
    remaining: number | null;
    percent: number | null;
    measures: string;
  };
  lastEvent: SessionEvent | null;
  resumeCommand: string;
}
export interface SessionList { sessions: SessionSummary[]; malformed: MalformedEntry[]; truncated: boolean; scanTruncated?: boolean }

export interface ApprovalTarget {
  kind: string;
  id: string;
  digest: string;
  // Present only on artifact targets.
  artifactKind?: string;
}
// One stored history entry (src/core/approvals.mjs). history[0] is the
// `created` event (actor/answer/comment null); later entries are
// `answered` events whose `comment` is the answer's rationale.
export interface ApprovalHistoryEntry {
  at: string;
  event: string;
  revision: number;
  status: string;
  actor: string | null;
  answer: string | null;
  comment: string | null;
}
export interface ApprovalSummary {
  id: string;
  status: string;
  target: ApprovalTarget;
  // Derived by the API only for spec artifacts
  // (target.artifactKind === 'spec' -> target.id); null otherwise. The
  // stored record has no top-level specId field.
  specId: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  // Compat count for list consumers; always equals answersCount, which
  // counts history entries with event 'answered' (excludes `created`).
  answers: number;
  answersCount: number;
}
export interface ApprovalRecord extends Omit<ApprovalSummary, 'answers'> {
  schemaVersion: number;
  question: string;
  notice: string;
  scope: { paths: string[]; effects: string[] };
  options: { id: string; label: string; description: string }[];
  history: ApprovalHistoryEntry[];
  // Derived: the history entries with event 'answered' (same entry
  // shape as `history`, including `comment`).
  answers: ApprovalHistoryEntry[];
}
export interface ApprovalTelemetry {
  schemaVersion: number;
  source?: string;
  error?: { code: string; message: string };
  privacy?: {
    aggregateOnly: boolean;
    identitiesIncluded: boolean;
    commentsIncluded: boolean;
    targetsIncluded: boolean;
  };
  coverage?: { total: number; malformed: number; truncated: boolean };
  volume?: {
    total: number;
    byStatus: Record<string, number>;
    byTarget: Record<string, number>;
    answers: number;
    reAnswers: number;
  };
  latencyMs?: {
    firstResponseSample: number;
    firstResponseP50: number | null;
    firstResponseP95: number | null;
    firstResponseMax: number | null;
    pendingSample: number;
    pendingP50: number | null;
    pendingP95: number | null;
    pendingMax: number | null;
  };
  fatigue?: {
    scope: string;
    pendingBacklog: number;
    reAnswers: number;
    reAnswerRatio: number | null;
    observedWindow: {
      from: string;
      to: string;
      spanMs: number | null;
      spanDays: number | null;
    } | null;
    approvalsPerDay: number | null;
    decisionsPerDay: number | null;
    peakDayDecisions: { date: string; decisions: number } | null;
    interpretation: string;
  };
  bounds?: { sourceScan: string; note: string };
}
export interface ApprovalList {
  approvals: ApprovalSummary[];
  malformed: MalformedEntry[];
  truncated: boolean;
  scanTruncated?: boolean;
  telemetry?: ApprovalTelemetry;
}

export type CatalogDepKey =
  | 'agents' | 'skills' | 'rules' | 'references' | 'prompts' | 'mcps';
export interface CatalogEntry {
  id: string;
  description: string;
  path: string | null;
  modes?: string[];
  // Manifest bindings surfaced verbatim (only the keys the entry declares).
  agents?: string[];
  skills?: string[];
  rules?: string[];
  references?: string[];
  prompts?: string[];
  mcps?: string[];
}
export interface CatalogAlias {
  kind: string;
  id: string;
  target: string;
  mode?: string;
  default?: boolean;
  targetMode?: string;
  parameters?: Record<string, string>;
}
export interface CatalogResponse {
  catalog: {
    counts: Record<string, number>;
    entries: Record<string, CatalogEntry[]>;
    truncated?: boolean | null;
    // The API emits `c.aliases ?? {}` (queries.mjs): an array when the
    // catalog declares aliases, an empty object otherwise.
    aliases: CatalogAlias[] | Record<string, unknown>;
  };
}

export interface RuleIndexItem {
  id: string;
  status: 'active' | 'proposed' | 'archived' | null;
  origin: string | null;
  category: string | null;
  activation: {
    globs: string[];
    stacks: string[];
    languages: string[];
  } | null;
  enforcement: {
    level: string;
    verificationRef: string | null;
  } | null;
  path: string | null;
  // Present only on entries merged from the owner's rules/local overlay.
  overlay?: 'local';
}
export interface RulesIndexResponse {
  rules: {
    items: RuleIndexItem[];
    truncated?: boolean | null;
    // Entries whose pinned bytes drifted or whose meta failed closed —
    // surfaced with their code, never fabricated into the index.
    malformed?: { id: string; code: string }[] | null;
  };
}

export interface CatalogDocResponse {
  doc: {
    kind: string;
    id: string;
    path: string;
    sha256: string | null;
    // The server still reports this (API unchanged); the viewer no longer
    // edits documents, so it only reads the value for display/debugging.
    writable?: boolean;
    // Locale of the served body: 'en' = canonical projection (may be a
    // fallback), anything else = read-only resources/i18n/<locale>/ variant.
    locale?: string;
    body: string;
    truncated?: boolean | null;
    bytes: number;
    updatedAt: string;
  } | null;
  entry?: { kind: string; id: string; path: string | null };
}

export interface VerifyCommand {
  id: string; command: string; argv: string[]; cwd: string;
  source: string; approved: boolean; fingerprint: string;
  [k: string]: unknown;
}
export interface VerifyResponse { store: string; commands: VerifyCommand[]; truncated: boolean; malformed?: MalformedEntry[] }

export interface VantaDBStatus {
  configured: boolean;
  config?: { backendId: string; version: string; binaryPath: string; storagePath: string };
  binaryPresent?: boolean;
  storagePresent?: boolean;
  pendingCommittedEvents?: number | null;
  /** Page cap behind pendingCommittedEvents (single bounded page). */
  pendingCommittedEventsCap?: number;
  /** True when more unacked events exist beyond that page. */
  pendingTruncated?: boolean;
  warnings?: { signal: string; detail?: string }[];
  error?: { code: string; message: string };
}
export interface VantaDBResponse { vantadb: VantaDBStatus }

export interface WorkflowPolicy {
  schemaVersion: number;
  initial: string;
  transitions: Record<string, string[]>;
  actions: Record<string, string[]>;
  acceptance?: unknown;
  execution?: unknown;
}
export interface WorkflowResponse { workflow: WorkflowPolicy }

// GET /api/repo (f1-pr-issues): read-only GitHub status through gh.
// `available:false` means gh was not found; `errors[]` declares per-command
// failures (never thrown), and the aggregate counts cover at most the first
// `limit` entries of each section.
export interface RepoSummary {
  nameWithOwner: string;
  defaultBranch: string;
}
export interface RepoPullRequest {
  number: number | null;
  title: string;
  state: string;
  isDraft: boolean;
  author: string;
  headRefName: string;
  baseRefName: string;
  updatedAt: string;
  url: string;
}
export interface RepoIssue {
  number: number | null;
  title: string;
  state: string;
  labels: string[];
  author: string;
  updatedAt: string;
  url: string;
}
export interface RepoWorkflowRun {
  databaseId: number | null;
  name: string;
  workflowName: string;
  status: string;
  conclusion: string | null;
  headBranch: string;
  event: string;
  createdAt: string;
  url: string;
}
export interface RepoStatusError { code: string; detail: string }
export interface RepoStatus {
  available: boolean;
  repo: RepoSummary | null;
  pullRequests: RepoPullRequest[];
  issues: RepoIssue[];
  workflowRuns: RepoWorkflowRun[];
  aggregate: {
    prsOpen: number;
    issuesOpen: number;
    runsFailing: number;
    runsInProgress: number;
    lastRun: RepoWorkflowRun | null;
    limit: number;
  };
  errors: RepoStatusError[];
}

// --- Governed project-config editor (f3-project-settings) ----------------
export type ConfigFieldKind = 'enum' | 'path';

export interface ConfigField {
  id: string;
  kind: ConfigFieldKind;
  options?: string[];
  value: string;
}

export interface ConfigExcluded {
  id: string;
  reason: string;
}

export interface ConfigResponse {
  config: {
    path: string;
    digest: string;
    writable: boolean;
    fields: ConfigField[];
    excluded: ConfigExcluded[];
  };
}

export interface ConfigEditPreview {
  mode: 'dry-run';
  path: string;
  field: string;
  current: string;
  proposed: string;
  value: string;
  changed: boolean;
  digest: string;
  writable?: boolean;
}

export interface ConfigEditApplied {
  mode: 'applied';
  path: string;
  field: string;
  previous: string;
  current: string;
  value: string;
  changed: boolean;
  digest: string;
  backup: string | null;
}

export interface WriteTokenResponse { writeToken: string }

// --- Governed global user-config editor (f3-global-settings) -------------
export type GlobalConfigFieldKind = 'enum' | 'list' | 'text';
export type GlobalConfigValue = string | string[] | null;

export interface GlobalConfigField {
  id: string;
  kind: GlobalConfigFieldKind;
  options?: string[];
  value: GlobalConfigValue;
}

export interface GlobalConfigResponse {
  globalConfig: {
    path: string | null;
    source: string;
    available: boolean;
    exists: boolean;
    digest: string | null;
    writable: boolean;
    fields: GlobalConfigField[];
    excluded: ConfigExcluded[];
  };
}

export interface GlobalConfigEditPreview {
  mode: 'dry-run';
  path: string;
  source?: string;
  exists?: boolean;
  field: string;
  current: GlobalConfigValue;
  proposed: GlobalConfigValue;
  value: GlobalConfigValue;
  changed: boolean;
  digest: string;
  writable?: boolean;
}

export interface GlobalConfigEditApplied {
  mode: 'applied';
  path: string;
  field: string;
  previous: GlobalConfigValue;
  current: GlobalConfigValue;
  value: GlobalConfigValue;
  changed: boolean;
  digest: string;
  backup: string | null;
  exists?: boolean;
}

// --- Governed project-data editor (f3-project-data-edit) -----------------
export type DataFieldKind =
  'text' | 'note' | 'disposition' | 'enum' | 'object';
export type DataTargetKind = 'none' | 'note-id' | 'task-id';
export type DataMechanism = 'digest' | 'revision';
export interface DataMetaKey {
  id: string;
  kind: 'text' | 'enum' | 'list';
  options?: string[];
  nullable?: boolean;
}
export interface DataField {
  id: string;
  target: DataTargetKind;
  mechanism: DataMechanism;
  kind: DataFieldKind;
  options?: string[];
  nullable?: boolean;
  keys?: DataMetaKey[];
  // context-md only: where the owner file lives and its current bytes.
  path?: string;
  maxBytes?: number;
  current?: {
    exists: boolean;
    bytes: number;
    digest: string | null;
    content: string;
    // 878 (W-04): context.md unreadable (invalid UTF-8, too large, symlink
    // or non-file) degrades this field only; the rest of the catalog stays
    // operative. Present only on that degraded shape.
    error?: { code: string; message: string };
  };
}
export interface DataExcluded {
  id: string;
  reason: string;
}
export interface DataResponse {
  data: {
    writable: boolean;
    fields: DataField[];
    excluded: DataExcluded[];
  };
}
export interface DataDiffLine {
  op: 'context' | 'del' | 'add';
  text: string;
}
export interface DataEditPreview {
  mode: 'dry-run';
  field: string;
  target?: string;
  mechanism: DataMechanism;
  changed: boolean;
  writable?: boolean;
  // digest mechanism
  digest?: string | null;
  current?: unknown;
  proposed?: unknown;
  diff?: DataDiffLine[];
  diffTruncated?: boolean;
  path?: string;
  exists?: boolean;
  bytes?: { current: number; proposed: number };
  maxBytes?: number;
  // revision mechanism
  revision?: number;
  nextRevision?: number;
}
export interface DataEditApplied {
  mode: 'applied';
  field: string;
  target?: string;
  mechanism?: DataMechanism;
  changed: boolean;
  previous?: unknown;
  current?: unknown;
  digest?: string | null;
  backup?: string | null;
  revision?: number;
  supersedes?: string;
  note?: {
    id: string; title: string; tags: string[]; createdAt: string;
    sourceRel: string;
  };
  ownershipConfirmed?: boolean;
  task?: {
    id: string;
    revision: number;
    state: string;
    values: Record<string, unknown>;
  };
}
