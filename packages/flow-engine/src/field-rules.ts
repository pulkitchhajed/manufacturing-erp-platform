import type { JsonLogicExpr } from './index.ts';

export type FieldType = 'text' | 'number' | 'qty' | 'date' | 'dropdown' | 'photo' | 'signature';
export type RoleAccessLevel = 'EDIT' | 'VIEW' | 'HIDDEN';
export type LookupSource = 'ITEMS' | 'SUPPLIERS' | 'CUSTOMERS' | 'JOB_WORKERS' | 'BINS' | 'PREV_STEP';
export type FormulaOp = '+' | '-' | '*' | '/' | 'pct' | 'min' | 'max' | 'round';

export type FormulaAst =
  | number
  | { var: string; label?: string }
  | { op: FormulaOp; args: FormulaAst[]; decimals?: number };

export interface FieldFormatSpec {
  kind: 'plain' | 'currency' | 'percent';
  symbol?: string;
  decimals?: number;
}

export interface LookupCopyMapping {
  sourceAttr: string;
  targetFieldKey: string;
}

export interface LookupSpec {
  source: LookupSource;
  sourceNodeId?: string;
  copyMap?: LookupCopyMapping[];
}

export interface FieldValidationRule {
  min?: number;
  max?: number;
  maxFromField?: string;
  minFromField?: string;
  noNegative?: boolean;
  errorMessage?: string;
}

export interface FieldTriggerSpec {
  id?: string;
  when: JsonLogicExpr;
  action: 'SHOW_WARNING' | 'SEND_ALERT' | 'REQUIRE_APPROVAL';
  approverRole?: string;
  message: string;
}

export interface ShowCalculationSpec {
  onScreen: boolean;
  onPdf: boolean;
}

export interface FieldRuleSpec {
  defaultValue?: string | number | null;
  helperText?: string;
  format?: FieldFormatSpec;
  formula?: FormulaAst | null;
  formulaReadOnly?: boolean;
  showCalculation?: ShowCalculationSpec;
  lookup?: LookupSpec | null;
  validation?: FieldValidationRule | null;
  visibleWhen?: JsonLogicExpr | null;
  roleAccess?: Record<string, RoleAccessLevel>;
  triggers?: FieldTriggerSpec[];
  carryForward?: boolean;
  printOnPdf?: boolean;
  includeInReports?: boolean;
}

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
  rules?: FieldRuleSpec;
}

export interface FormulaResult {
  value: number | null;
  formulaText: string;
  breakdownText: string;
  error?: string;
}

export interface StepEntrySnapshot {
  nodeId: string;
  label: string;
  values: Record<string, unknown>;
}

const OP_SYMBOL: Record<FormulaOp, string> = {
  '+': '+',
  '-': '−',
  '*': '×',
  '/': '÷',
  pct: '% of',
  min: 'min',
  max: 'max',
  round: 'round',
};

export function resolveFieldVar(ref: string, ctx: Record<string, unknown>): unknown {
  if (ref in ctx) return ctx[ref];
  return ref.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, ctx);
}

export function buildFieldContext(
  currentValues: Record<string, unknown>,
  priorEntries: readonly StepEntrySnapshot[] = [],
): Record<string, unknown> {
  const stepBag: Record<string, Record<string, unknown>> = {};
  const ctx: Record<string, unknown> = {};
  for (const entry of priorEntries) {
    stepBag[entry.nodeId] = { ...(entry.values ?? {}) };
  }
  ctx['step'] = stepBag;
  for (const [k, v] of Object.entries(currentValues)) {
    ctx[k] = v;
  }
  return ctx;
}

export function formatNumberValue(val: number | null | undefined, format?: FieldFormatSpec): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const decimals = format?.decimals ?? (format?.kind === 'currency' ? 2 : Number.isInteger(val) ? 0 : 2);
  const formatted = val.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  if (format?.kind === 'currency') return `${format.symbol || '₹'}${formatted}`;
  if (format?.kind === 'percent') return `${formatted}%`;
  return formatted;
}

function toNum(v: unknown): number | null {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function evalAstNode(
  ast: FormulaAst,
  ctx: Record<string, unknown>,
  labelMap: Record<string, string>,
): { value: number | null; formulaText: string; breakdownText: string; error?: string } {
  if (typeof ast === 'number') {
    const t = String(ast);
    return { value: ast, formulaText: t, breakdownText: t };
  }
  if ('var' in ast) {
    const lbl = ast.label || labelMap[ast.var] || ast.var;
    const num = toNum(resolveFieldVar(ast.var, ctx));
    return {
      value: num,
      formulaText: lbl,
      breakdownText: `${lbl} (${num === null ? '?' : num})`,
    };
  }
  const parts = ast.args.map((a) => evalAstNode(a, ctx, labelMap));
  const firstErr = parts.find((p) => p.error)?.error;
  const op = ast.op;

  if (op === 'round') {
    const d = ast.decimals ?? 2;
    const inner = parts[0];
    const formulaText = `round(${inner?.formulaText ?? ''}, ${d})`;
    const breakdownText = inner?.breakdownText ?? '';
    if (firstErr || !inner || inner.value === null) {
      return { value: null, formulaText, breakdownText, error: firstErr };
    }
    const f = 10 ** d;
    return { value: Math.round(inner.value * f) / f, formulaText, breakdownText };
  }
  if (op === 'min' || op === 'max') {
    const formulaText = `${op}(${parts.map((p) => p.formulaText).join(', ')})`;
    const breakdownText = `${op}(${parts.map((p) => p.breakdownText).join(', ')})`;
    if (firstErr || parts.some((p) => p.value === null)) {
      return { value: null, formulaText, breakdownText, error: firstErr };
    }
    const nums = parts.map((p) => p.value as number);
    return { value: op === 'min' ? Math.min(...nums) : Math.max(...nums), formulaText, breakdownText };
  }
  if (op === 'pct') {
    const a = parts[0];
    const b = parts[1];
    const formulaText = `${a?.formulaText ?? ''} × ${b?.formulaText ?? ''}%`;
    const breakdownText = `${a?.breakdownText ?? ''} × ${b?.breakdownText ?? ''}%`;
    if (firstErr || !a || !b || a.value === null || b.value === null) {
      return { value: null, formulaText, breakdownText, error: firstErr };
    }
    return { value: Math.round(a.value * (b.value / 100) * 10000) / 10000, formulaText, breakdownText };
  }

  const sym = OP_SYMBOL[op];
  const needsParens = (child: FormulaAst) =>
    typeof child === 'object' && child !== null && 'op' in child && (op === '*' || op === '/') && (child.op === '+' || child.op === '-');
  const fText = parts.map((p, idx) => (needsParens(ast.args[idx]!) ? `(${p.formulaText})` : p.formulaText)).join(` ${sym} `);
  const bText = parts.map((p, idx) => (needsParens(ast.args[idx]!) ? `(${p.breakdownText})` : p.breakdownText)).join(` ${sym} `);

  if (firstErr || parts.some((p) => p.value === null)) {
    return { value: null, formulaText: fText, breakdownText: bText, error: firstErr };
  }

  const nums = parts.map((p) => p.value as number);
  let res = nums[0] ?? 0;
  for (let i = 1; i < nums.length; i++) {
    const rhs = nums[i]!;
    if (op === '+') res += rhs;
    else if (op === '-') res -= rhs;
    else if (op === '*') res *= rhs;
    else if (op === '/') {
      if (rhs === 0) return { value: null, formulaText: fText, breakdownText: bText, error: 'Cannot divide by zero' };
      res /= rhs;
    }
  }
  return { value: Math.round(res * 10000) / 10000, formulaText: fText, breakdownText: bText };
}

/** Safe zero-eval() formula evaluator returning BOTH computed value and human-readable breakdown. */
export function evaluateFormula(
  ast: FormulaAst,
  ctx: Record<string, unknown>,
  labelMap: Record<string, string> = {},
  format?: FieldFormatSpec,
): FormulaResult {
  const out = evalAstNode(ast, ctx, labelMap);
  if (out.value !== null && !out.error) {
    return {
      value: out.value,
      formulaText: out.formulaText,
      breakdownText: `${out.breakdownText} = ${formatNumberValue(out.value, format)}`,
    };
  }
  return out;
}

export function collectFormulaVars(ast: FormulaAst | null | undefined, out: string[] = []): string[] {
  if (!ast || typeof ast !== 'object') return out;
  if ('var' in ast) {
    if (!out.includes(ast.var)) out.push(ast.var);
    return out;
  }
  for (const a of ast.args) collectFormulaVars(a, out);
  return out;
}

export function collectExprVars(expr: JsonLogicExpr | null | undefined, out: string[] = []): string[] {
  if (!expr || typeof expr !== 'object') return out;
  if ('var' in expr) {
    if (!out.includes(expr.var)) out.push(expr.var);
    return out;
  }
  if ('and' in expr) expr.and.forEach((s) => collectExprVars(s, out));
  else if ('or' in expr) expr.or.forEach((s) => collectExprVars(s, out));
  else if ('!' in expr) collectExprVars(expr['!'][0], out);
  else {
    const pair = (expr as Record<string, unknown>)[Object.keys(expr)[0]!];
    if (Array.isArray(pair)) {
      for (const s of pair) collectExprVars(s as JsonLogicExpr, out);
    }
  }
  return out;
}

export function countActiveRules(rules?: FieldRuleSpec | null): number {
  if (!rules) return 0;
  let n = 0;
  if (rules.formula) n++;
  if (rules.lookup) n++;
  if (rules.defaultValue !== undefined && rules.defaultValue !== null && rules.defaultValue !== '') n++;
  if (rules.validation && (rules.validation.min !== undefined || rules.validation.max !== undefined || rules.validation.maxFromField || rules.validation.minFromField || rules.validation.noNegative)) n++;
  if (rules.visibleWhen) n++;
  if (rules.roleAccess && Object.keys(rules.roleAccess).length > 0) n++;
  if (rules.triggers && rules.triggers.length > 0) n += rules.triggers.length;
  if (rules.carryForward) n++;
  if (rules.printOnPdf) n++;
  if (rules.includeInReports) n++;
  return n;
}

export function getFieldAccessForRole(field: FieldDef, roleName?: string): RoleAccessLevel {
  if (!field.rules?.roleAccess || !roleName) return 'EDIT';
  if (roleName === 'TENANT_OWNER' || roleName === 'Tenant Owner') {
    return field.rules.roleAccess['TENANT_OWNER'] === 'VIEW' ? 'VIEW' : 'EDIT';
  }
  return field.rules.roleAccess[roleName] ?? 'EDIT';
}

/** Detect circular references among formulas on the same step. */
export function findCircularFormulaFields(fields: readonly FieldDef[]): string[] {
  const deps = new Map<string, string[]>();
  const keySet = new Set(fields.map((f) => f.key));
  for (const f of fields) {
    if (f.rules?.formula) {
      deps.set(f.key, collectFormulaVars(f.rules.formula).filter((v) => keySet.has(v)));
    }
  }
  const color = new Map<string, 1 | 2>();
  const cyclic = new Set<string>();
  const dfs = (u: string) => {
    color.set(u, 1);
    for (const v of deps.get(u) ?? []) {
      if (color.get(v) === 1) {
        cyclic.add(u);
        cyclic.add(v);
      } else if (!color.get(v)) {
        dfs(v);
      }
    }
    color.set(u, 2);
  };
  for (const k of deps.keys()) {
    if (!color.get(k)) dfs(k);
  }
  return [...cyclic];
}

export interface StepEvalResult {
  values: Record<string, unknown>;
  formulaResults: Record<string, FormulaResult>;
  visibleMap: Record<string, boolean>;
  accessMap: Record<string, RoleAccessLevel>;
  errors: Array<{ fieldKey: string; label: string; message: string }>;
  warnings: Array<{ fieldKey: string; message: string }>;
  alerts: Array<{ fieldKey: string; message: string }>;
  approvals: Array<{ fieldKey: string; approverRole: string; message: string }>;
}

/** Evaluate all rules for one step (shared logic mirrored in browser ES module). */
export function evaluateStepRules(
  fields: readonly FieldDef[],
  rawValues: Record<string, unknown>,
  priorEntries: readonly StepEntrySnapshot[],
  evalCondition: (expr: JsonLogicExpr, ctx: Record<string, unknown>) => unknown,
  roleName?: string,
  labelMap: Record<string, string> = {},
): StepEvalResult {
  const values: Record<string, unknown> = { ...rawValues };
  const mergedLabels: Record<string, string> = { ...labelMap };
  for (const f of fields) mergedLabels[f.key] = f.label;

  // Defaults + carry-forward from most recent prior step with same key
  for (const f of fields) {
    const cur = values[f.key];
    const empty = cur === undefined || cur === null || cur === '';
    if (empty && f.rules?.carryForward) {
      for (let i = priorEntries.length - 1; i >= 0; i--) {
        const prevVal = priorEntries[i]!.values[f.key];
        if (prevVal !== undefined && prevVal !== null && prevVal !== '') {
          values[f.key] = prevVal;
          break;
        }
      }
    }
    if ((values[f.key] === undefined || values[f.key] === null || values[f.key] === '') && f.rules?.defaultValue !== undefined && f.rules?.defaultValue !== null) {
      values[f.key] = f.rules.defaultValue === '__TODAY__'
        ? new Date().toISOString().slice(0, 10)
        : f.rules.defaultValue;
    }
  }

  // Evaluate formulas up to 3 passes so chained formulas resolve smoothly
  const formulaResults: Record<string, FormulaResult> = {};
  for (let pass = 0; pass < 3; pass++) {
    const ctx = buildFieldContext(values, priorEntries);
    for (const f of fields) {
      if (!f.rules?.formula) continue;
      const allowManual = f.rules.formulaReadOnly === false;
      const res = evaluateFormula(f.rules.formula, ctx, mergedLabels, f.rules.format);
      formulaResults[f.key] = res;
      if (!allowManual || values[f.key] === undefined || values[f.key] === null || values[f.key] === '') {
        if (res.value !== null) values[f.key] = res.value;
      }
    }
  }

  const ctx = buildFieldContext(values, priorEntries);
  const visibleMap: Record<string, boolean> = {};
  const accessMap: Record<string, RoleAccessLevel> = {};
  const errors: StepEvalResult['errors'] = [];
  const warnings: StepEvalResult['warnings'] = [];
  const alerts: StepEvalResult['alerts'] = [];
  const approvals: StepEvalResult['approvals'] = [];

  for (const f of fields) {
    const access = getFieldAccessForRole(f, roleName);
    accessMap[f.key] = access;
    let vis = access !== 'HIDDEN';
    if (vis && f.rules?.visibleWhen) {
      vis = Boolean(evalCondition(f.rules.visibleWhen, ctx));
    }
    visibleMap[f.key] = vis;
    if (!vis) continue;

    const val = values[f.key];
    const empty = val === undefined || val === null || String(val).trim() === '';
    if (f.required && empty && access === 'EDIT') {
      errors.push({ fieldKey: f.key, label: f.label, message: `Please fill "${f.label}".` });
      continue;
    }

    const vRule = f.rules?.validation;
    if (vRule && !empty) {
      const n = toNum(val);
      if (n !== null) {
        if (vRule.noNegative && n < 0) {
          errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" cannot be negative.` });
        }
        if (vRule.min !== undefined && n < vRule.min) {
          errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" must be at least ${vRule.min}.` });
        }
        if (vRule.max !== undefined && n > vRule.max) {
          errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" cannot be more than ${vRule.max}.` });
        }
        if (vRule.minFromField) {
          const bound = toNum(resolveFieldVar(vRule.minFromField, ctx));
          if (bound !== null && n < bound) {
            errors.push({
              fieldKey: f.key,
              label: f.label,
              message: vRule.errorMessage || `"${f.label}" must be at least ${mergedLabels[vRule.minFromField] || vRule.minFromField} (${bound}).`,
            });
          }
        }
        if (vRule.maxFromField) {
          const bound = toNum(resolveFieldVar(vRule.maxFromField, ctx));
          if (bound !== null && n > bound) {
            errors.push({
              fieldKey: f.key,
              label: f.label,
              message: vRule.errorMessage || `"${f.label}" cannot be more than ${mergedLabels[vRule.maxFromField] || vRule.maxFromField} (${bound}).`,
            });
          }
        }
      }
    }

    for (const trig of f.rules?.triggers ?? []) {
      if (Boolean(evalCondition(trig.when, ctx))) {
        if (trig.action === 'SHOW_WARNING') warnings.push({ fieldKey: f.key, message: trig.message });
        else if (trig.action === 'SEND_ALERT') alerts.push({ fieldKey: f.key, message: trig.message });
        else if (trig.action === 'REQUIRE_APPROVAL') {
          approvals.push({
            fieldKey: f.key,
            approverRole: trig.approverRole || 'TENANT_OWNER',
            message: trig.message,
          });
        }
      }
    }
  }

  return { values, formulaResults, visibleMap, accessMap, errors, warnings, alerts, approvals };
}
