import {
  ErrorCode,
  LOCKED_STATUTORY_FIELDS,
  PostingTrigger,
  STOCK_MOVING_TRIGGERS,
} from '../../shared-types/src/index.ts';
import {
  collectExprVars,
  collectFormulaVars,
  findCircularFormulaFields,
  type FieldDef,
} from './field-rules.ts';

export * from './field-rules.ts';

export type FlowNodeType =
  | 'DOCUMENT'
  | 'IN_HOUSE_OPERATION'
  | 'OUTSIDE_OPERATION'
  | 'OUTSIDE_OPERATION_RETURN'
  | 'QC_CHECK'
  | 'APPROVAL'
  | 'CONDITION'
  | 'SPLIT_PARTIAL'
  | 'REWORK_LOOP'
  | 'NOTIFICATION'
  | 'CUSTOM_STEP';

export type QrPolicy = 'MANDATORY_SCAN_AND_QTY' | 'SCAN_WITH_SUPERVISOR_OVERRIDE' | 'PRINT_NEW_LABELS' | 'NONE';

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  label: string;
  roleRef?: string;
  postingTrigger?: PostingTrigger;
  qrPolicy?: QrPolicy;
  stageKey?: string;
  customFields?: string[];
  fieldDefs?: FieldDef[];
  expr?: JsonLogicExpr;
  maxRetries?: number;
  allowPartial?: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  branch?: 'TRUE' | 'FALSE' | 'PASS' | 'FAIL' | 'IN_HOUSE' | 'OUTSIDE';
}

export interface FlowGraph {
  schemaVersion: number;
  docType: string;
  entryNodeId: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface SavedReportDep {
  reportName: string;
  requiredFields: string[];
}

export interface ValidationIssue {
  severity: 'ERROR' | 'WARNING';
  code: string;
  nodeId?: string;
  message: string;
}

export type JsonLogicExpr =
  | number
  | string
  | boolean
  | null
  | { var: string }
  | { '>': [JsonLogicExpr, JsonLogicExpr] }
  | { '>=': [JsonLogicExpr, JsonLogicExpr] }
  | { '<': [JsonLogicExpr, JsonLogicExpr] }
  | { '<=': [JsonLogicExpr, JsonLogicExpr] }
  | { '==': [JsonLogicExpr, JsonLogicExpr] }
  | { '!=': [JsonLogicExpr, JsonLogicExpr] }
  | { and: JsonLogicExpr[] }
  | { or: JsonLogicExpr[] }
  | { '!': [JsonLogicExpr] };

/** Safe JSON Logic evaluator — ZERO eval(), strictly typed finite operators. */
export function evaluateExpr(expr: JsonLogicExpr, ctx: Record<string, unknown>): unknown {
  if (expr === null || typeof expr !== 'object') return expr;
  if ('var' in expr) {
    return expr.var.split('.').reduce<unknown>((acc, key) => {
      if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
        return (acc as Record<string, unknown>)[key];
      }
      return undefined;
    }, ctx);
  }
  if ('>' in expr) return Number(evaluateExpr(expr['>'][0], ctx)) > Number(evaluateExpr(expr['>'][1], ctx));
  if ('>=' in expr) return Number(evaluateExpr(expr['>='][0], ctx)) >= Number(evaluateExpr(expr['>='][1], ctx));
  if ('<' in expr) return Number(evaluateExpr(expr['<'][0], ctx)) < Number(evaluateExpr(expr['<'][1], ctx));
  if ('<=' in expr) return Number(evaluateExpr(expr['<='][0], ctx)) <= Number(evaluateExpr(expr['<='][1], ctx));
  if ('==' in expr) return evaluateExpr(expr['=='][0], ctx) === evaluateExpr(expr['=='][1], ctx);
  if ('!=' in expr) return evaluateExpr(expr['!='][0], ctx) !== evaluateExpr(expr['!='][1], ctx);
  if ('and' in expr) return expr.and.every((sub) => Boolean(evaluateExpr(sub, ctx)));
  if ('or' in expr) return expr.or.some((sub) => Boolean(evaluateExpr(sub, ctx)));
  if ('!' in expr) return !Boolean(evaluateExpr(expr['!'][0], ctx));
  throw new Error('Unsupported JSON Logic operator');
}

export interface ValidateFlowOptions {
  activeRoles?: ReadonlySet<string>;
  savedReports?: readonly SavedReportDep[];
  previousFields?: readonly string[];
  allowQrBypass?: boolean;
}

/**
 * Static Publish Validator for DAG flows (PRD v4.0 Sec 3.3).
 * - Blocks unbounded cycles, unreachable nodes, unbalanced Job Work/Dispatch triggers.
 * - Hard-blocks removing a field referenced by any saved report (Q19).
 * - Auto-routes orphaned approvers to immutable TENANT_OWNER (Q20).
 */
export function validateFlowGraph(graph: FlowGraph, opts: ValidateFlowOptions = {}): {
  valid: boolean;
  issues: ValidationIssue[];
  resolvedApprovers: Record<string, string>;
} {
  const issues: ValidationIssue[] = [];
  const nodeMap = new Map<string, FlowNode>();
  const resolvedApprovers: Record<string, string> = {};

  for (const node of graph.nodes) {
    if (nodeMap.has(node.id)) {
      issues.push({ severity: 'ERROR', code: 'DUPLICATE_NODE_ID', nodeId: node.id, message: `Duplicate node id '${node.id}'.` });
    }
    nodeMap.set(node.id, node);
  }

  if (!nodeMap.has(graph.entryNodeId)) {
    issues.push({ severity: 'ERROR', code: 'MISSING_ENTRY', message: `Entry node '${graph.entryNodeId}' does not exist.` });
    return { valid: false, issues, resolvedApprovers };
  }

  // Adjacency + edge checks
  const adj = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) {
      issues.push({ severity: 'ERROR', code: 'BROKEN_EDGE', message: `Edge '${edge.from}' -> '${edge.to}' references missing node.` });
      continue;
    }
    const list = adj.get(edge.from) ?? [];
    list.push(edge.to);
    adj.set(edge.from, list);
  }

  // Reachability
  const reachable = new Set<string>();
  const stack = [graph.entryNodeId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (reachable.has(id)) continue;
    reachable.add(id);
    for (const next of adj.get(id) ?? []) stack.push(next);
  }
  for (const node of graph.nodes) {
    if (!reachable.has(node.id)) {
      issues.push({ severity: 'ERROR', code: 'UNREACHABLE_NODE', nodeId: node.id, message: `Node '${node.label}' is unreachable.` });
    }
  }

  // Cycle check (cycles only allowed if touching bounded REWORK_LOOP with maxRetries)
  const color = new Map<string, 1 | 2>();
  const dfs = (u: string) => {
    color.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const c = color.get(v);
      if (c === 1) {
        const uNode = nodeMap.get(u);
        const vNode = nodeMap.get(v);
        const bounded =
          (uNode?.type === 'REWORK_LOOP' && (uNode.maxRetries ?? 0) > 0) ||
          (vNode?.type === 'REWORK_LOOP' && (vNode.maxRetries ?? 0) > 0);
        if (!bounded) {
          issues.push({ severity: 'ERROR', code: 'UNBOUNDED_CYCLE', nodeId: u, message: `Unbounded cycle detected at '${u}' -> '${v}'.` });
        }
      } else if (!c) {
        dfs(v);
      }
    }
    color.set(u, 2);
  };
  dfs(graph.entryNodeId);

  // Domain rules: Job Work balance, Sales Dispatch-before-Invoice, QR policy, Orphaned Approvers
  const hasJwOut = graph.nodes.some((n) => n.postingTrigger === PostingTrigger.ISSUE_TO_JOB_WORKER);
  const hasJwIn = graph.nodes.some((n) => n.postingTrigger === PostingTrigger.RECEIVE_FROM_JOB_WORKER);
  if (hasJwOut && !hasJwIn) {
    issues.push({
      severity: 'ERROR',
      code: 'UNBALANCED_JOB_WORK',
      message: 'Flow sends material to a Job Worker (ISSUE_TO_JOB_WORKER) but has no RECEIVE_FROM_JOB_WORKER step.',
    });
  }

  const hasInvoice = graph.nodes.some((n) => n.postingTrigger === PostingTrigger.POST_SALES_INVOICE_AR_COGS);
  const hasDispatch = graph.nodes.some((n) => n.postingTrigger === PostingTrigger.DISPATCH_STOCK_TO_TRANSIT);
  if (hasInvoice && !hasDispatch) {
    issues.push({
      severity: 'ERROR',
      code: 'INVOICE_WITHOUT_DISPATCH',
      message: 'POST_SALES_INVOICE_AR_COGS requires a DISPATCH_STOCK_TO_TRANSIT step (or atomic dispatch+invoice step).',
    });
  }

  const capturedFields = new Set<string>(LOCKED_STATUTORY_FIELDS);
  const priorFieldsQualified = new Set<string>();
  const nodeIndex = new Map(graph.nodes.map((n, idx) => [n.id, idx]));
  for (const node of graph.nodes) {
    for (const f of node.customFields ?? []) capturedFields.add(f);
    for (const fd of node.fieldDefs ?? []) capturedFields.add(fd.key);
  }

  for (const node of graph.nodes) {
    const flds = node.fieldDefs ?? [];
    const localKeys = new Set(flds.map((f) => f.key));
    const idx = nodeIndex.get(node.id) ?? 0;
    const isValidRef = (ref: string) => {
      if (localKeys.has(ref) || LOCKED_STATUTORY_FIELDS.includes(ref)) return true;
      if (ref.startsWith('step.')) {
        const [, targetNodeId, targetKey] = ref.split('.');
        if (!targetNodeId || !targetKey) return false;
        const targetNode = nodeMap.get(targetNodeId);
        const targetIdx = nodeIndex.get(targetNodeId) ?? 999999;
        if (!targetNode || targetIdx >= idx) return false;
        return Boolean(targetNode.fieldDefs?.some((fd) => fd.key === targetKey) || targetNode.customFields?.includes(targetKey));
      }
      return priorFieldsQualified.has(ref);
    };

    // Circular formula blocker (within same step)
    const cyclic = findCircularFormulaFields(flds);
    if (cyclic.length > 0) {
      issues.push({
        severity: 'ERROR',
        code: 'CIRCULAR_FORMULA',
        nodeId: node.id,
        message: `Circular calculation on step '${node.label}' involving field(s): ${cyclic.join(', ')}.`,
      });
    }

    // Deleted / missing field dependency check + orphaned approval triggers
    for (const fd of flds) {
      const r = fd.rules;
      if (!r) continue;
      const refs = [
        ...collectFormulaVars(r.formula),
        ...collectExprVars(r.visibleWhen),
        ...(r.validation?.minFromField ? [r.validation.minFromField] : []),
        ...(r.validation?.maxFromField ? [r.validation.maxFromField] : []),
        ...(r.triggers ?? []).flatMap((t) => collectExprVars(t.when)),
      ];
      for (const ref of refs) {
        if (!isValidRef(ref)) {
          issues.push({
            severity: 'ERROR',
            code: 'MISSING_FIELD_REF',
            nodeId: node.id,
            message: `Field '${fd.label}' on step '${node.label}' references missing field '${ref}'.`,
          });
        }
      }
      for (const t of r.triggers ?? []) {
        if (t.action === 'REQUIRE_APPROVAL') {
          const role = t.approverRole ?? '';
          if (opts.activeRoles && (!role || !opts.activeRoles.has(role))) {
            resolvedApprovers[`${node.id}:${fd.key}`] = 'TENANT_OWNER';
            issues.push({
              severity: 'WARNING',
              code: 'ORPHAN_APPROVER_FALLBACK',
              nodeId: node.id,
              message: `Approval rule on '${fd.label}' points to role '${role || 'unset'}' with no active users; routing to immutable TENANT_OWNER.`,
            });
          } else {
            resolvedApprovers[`${node.id}:${fd.key}`] = role || 'TENANT_OWNER';
          }
        }
      }
    }

    for (const fd of flds) priorFieldsQualified.add(`step.${node.id}.${fd.key}`);

    if (node.postingTrigger && STOCK_MOVING_TRIGGERS.has(node.postingTrigger)) {
      if (node.qrPolicy === 'NONE' && !opts.allowQrBypass) {
        issues.push({
          severity: 'ERROR',
          code: ErrorCode.QR_VERIFICATION_REQUIRED,
          nodeId: node.id,
          message: `Stock-moving step '${node.label}' cannot disable mandatory QR + typed qty verification.`,
        });
      }
    }

    if (node.type === 'APPROVAL') {
      const role = node.roleRef ?? '';
      if (opts.activeRoles && (!role || !opts.activeRoles.has(role))) {
        resolvedApprovers[node.id] = 'TENANT_OWNER';
        issues.push({
          severity: 'WARNING',
          code: 'ORPHAN_APPROVER_FALLBACK',
          nodeId: node.id,
          message: `Role '${role || 'unset'}' has no active users; routing automatically to immutable TENANT_OWNER.`,
        });
      } else {
        resolvedApprovers[node.id] = role || 'TENANT_OWNER';
      }
    }
  }

  // Q19: Hard block removing a field referenced by any saved report
  if (opts.savedReports && opts.previousFields) {
    const prevSet = new Set(opts.previousFields);
    for (const report of opts.savedReports) {
      for (const reqField of report.requiredFields) {
        if (prevSet.has(reqField) && !capturedFields.has(reqField)) {
          issues.push({
            severity: 'ERROR',
            code: ErrorCode.REPORT_FIELD_DEPENDENCY_BLOCK,
            message: `Cannot remove field '${reqField}' because saved report '${report.reportName}' depends on it.`,
          });
        }
      }
    }
  }

  return {
    valid: !issues.some((i) => i.severity === 'ERROR'),
    issues,
    resolvedApprovers,
  };
}

/** Sandbox dry-run simulator: walks the DAG on a synthetic sample document. */
export function simulateFlowPath(graph: FlowGraph, sampleContext: Record<string, unknown>): {
  visitedNodeIds: string[];
  postingTriggers: PostingTrigger[];
  qrCheckpoints: string[];
} {
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));
  const visitedNodeIds: string[] = [];
  const postingTriggers: PostingTrigger[] = [];
  const qrCheckpoints: string[] = [];

  let curId: string | undefined = graph.entryNodeId;
  const guard = new Set<string>();

  while (curId && !guard.has(curId)) {
    guard.add(curId);
    const node = nodeMap.get(curId);
    if (!node) break;
    visitedNodeIds.push(node.id);
    if (node.postingTrigger) postingTriggers.push(node.postingTrigger);
    if (node.qrPolicy && node.qrPolicy !== 'NONE') qrCheckpoints.push(node.id);

    const outgoing = graph.edges.filter((e) => e.from === node.id);
    if (outgoing.length === 0) break;
    if (node.type === 'CONDITION' && node.expr) {
      const outcome = Boolean(evaluateExpr(node.expr, sampleContext)) ? 'TRUE' : 'FALSE';
      curId = (outgoing.find((e) => e.branch === outcome) ?? outgoing[0])?.to;
    } else {
      curId = outgoing[0]?.to;
    }
  }

  return { visitedNodeIds, postingTriggers, qrCheckpoints };
}
