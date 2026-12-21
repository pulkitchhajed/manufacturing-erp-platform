// Browser mirror of packages/flow-engine/src/field-rules.ts (zero-build ES module, zero eval()).

const OP_SYMBOL = { '+': '+', '-': '−', '*': '×', '/': '÷', pct: '% of', min: 'min', max: 'max', round: 'round' };

export function evaluateExpr(expr, ctx) {
  if (expr === null || typeof expr !== 'object') return expr;
  if ('var' in expr) return resolveFieldVar(expr.var, ctx);
  if ('>' in expr) return Number(evaluateExpr(expr['>'][0], ctx)) > Number(evaluateExpr(expr['>'][1], ctx));
  if ('>=' in expr) return Number(evaluateExpr(expr['>='][0], ctx)) >= Number(evaluateExpr(expr['>='][1], ctx));
  if ('<' in expr) return Number(evaluateExpr(expr['<'][0], ctx)) < Number(evaluateExpr(expr['<'][1], ctx));
  if ('<=' in expr) return Number(evaluateExpr(expr['<='][0], ctx)) <= Number(evaluateExpr(expr['<='][1], ctx));
  if ('==' in expr) return String(evaluateExpr(expr['=='][0], ctx) ?? '') === String(evaluateExpr(expr['=='][1], ctx) ?? '');
  if ('!=' in expr) return String(evaluateExpr(expr['!='][0], ctx) ?? '') !== String(evaluateExpr(expr['!='][1], ctx) ?? '');
  if ('and' in expr) return expr.and.every((sub) => Boolean(evaluateExpr(sub, ctx)));
  if ('or' in expr) return expr.or.some((sub) => Boolean(evaluateExpr(sub, ctx)));
  if ('!' in expr) return !Boolean(evaluateExpr(expr['!'][0], ctx));
  return false;
}

export function resolveFieldVar(ref, ctx) {
  if (ref in ctx) return ctx[ref];
  return String(ref).split('.').reduce((acc, key) => {
    if (acc && typeof acc === 'object' && key in acc) return acc[key];
    return undefined;
  }, ctx);
}

export function buildFieldContext(currentValues = {}, priorEntries = []) {
  const stepBag = {};
  for (const entry of priorEntries) {
    if (entry && entry.nodeId) stepBag[entry.nodeId] = { ...(entry.values || {}) };
  }
  return { step: stepBag, ...currentValues };
}

export function formatNumberValue(val, format) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  const n = Number(val);
  const decimals = format?.decimals ?? (format?.kind === 'currency' ? 2 : Number.isInteger(n) ? 0 : 2);
  const formatted = n.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  if (format?.kind === 'currency') return `${format.symbol || '₹'}${formatted}`;
  if (format?.kind === 'percent') return `${formatted}%`;
  return formatted;
}

function toNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function evalAstNode(ast, ctx, labelMap) {
  if (typeof ast === 'number') return { value: ast, formulaText: String(ast), breakdownText: String(ast) };
  if (!ast || typeof ast !== 'object') return { value: null, formulaText: '', breakdownText: '' };
  if ('var' in ast) {
    const lbl = ast.label || labelMap[ast.var] || ast.var;
    const num = toNum(resolveFieldVar(ast.var, ctx));
    return { value: num, formulaText: lbl, breakdownText: `${lbl} (${num === null ? '?' : num})` };
  }
  const parts = (ast.args || []).map((a) => evalAstNode(a, ctx, labelMap));
  const firstErr = parts.find((p) => p.error)?.error;
  const op = ast.op;
  if (op === 'round') {
    const d = ast.decimals ?? 2;
    const inner = parts[0];
    const formulaText = `round(${inner?.formulaText ?? ''}, ${d})`;
    const breakdownText = inner?.breakdownText ?? '';
    if (firstErr || !inner || inner.value === null) return { value: null, formulaText, breakdownText, error: firstErr };
    const f = 10 ** d;
    return { value: Math.round(inner.value * f) / f, formulaText, breakdownText };
  }
  if (op === 'min' || op === 'max') {
    const formulaText = `${op}(${parts.map((p) => p.formulaText).join(', ')})`;
    const breakdownText = `${op}(${parts.map((p) => p.breakdownText).join(', ')})`;
    if (firstErr || parts.some((p) => p.value === null)) return { value: null, formulaText, breakdownText, error: firstErr };
    const nums = parts.map((p) => p.value);
    return { value: op === 'min' ? Math.min(...nums) : Math.max(...nums), formulaText, breakdownText };
  }
  if (op === 'pct') {
    const [a, b] = parts;
    const formulaText = `${a?.formulaText ?? ''} × ${b?.formulaText ?? ''}%`;
    const breakdownText = `${a?.breakdownText ?? ''} × ${b?.breakdownText ?? ''}%`;
    if (firstErr || !a || !b || a.value === null || b.value === null) return { value: null, formulaText, breakdownText, error: firstErr };
    return { value: Math.round(a.value * (b.value / 100) * 10000) / 10000, formulaText, breakdownText };
  }
  const sym = OP_SYMBOL[op] || op;
  const needsParens = (child) => child && typeof child === 'object' && 'op' in child && (op === '*' || op === '/') && (child.op === '+' || child.op === '-');
  const fText = parts.map((p, idx) => (needsParens(ast.args[idx]) ? `(${p.formulaText})` : p.formulaText)).join(` ${sym} `);
  const bText = parts.map((p, idx) => (needsParens(ast.args[idx]) ? `(${p.breakdownText})` : p.breakdownText)).join(` ${sym} `);
  if (firstErr || parts.some((p) => p.value === null)) return { value: null, formulaText: fText, breakdownText: bText, error: firstErr };
  const nums = parts.map((p) => p.value);
  let res = nums[0] ?? 0;
  for (let i = 1; i < nums.length; i++) {
    const rhs = nums[i];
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

export function evaluateFormula(ast, ctx, labelMap = {}, format) {
  const out = evalAstNode(ast, ctx, labelMap);
  if (out.value !== null && !out.error) {
    return { value: out.value, formulaText: out.formulaText, breakdownText: `${out.breakdownText} = ${formatNumberValue(out.value, format)}` };
  }
  return out;
}

export function countActiveRules(rules) {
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

export function getFieldAccessForRole(field, roleName) {
  if (!field?.rules?.roleAccess || !roleName) return 'EDIT';
  if (roleName === 'TENANT_OWNER' || roleName === 'Tenant Owner') {
    return field.rules.roleAccess['TENANT_OWNER'] === 'VIEW' ? 'VIEW' : 'EDIT';
  }
  return field.rules.roleAccess[roleName] ?? 'EDIT';
}

export function buildAllFieldRefs(flow, currentNodeIdx) {
  const refs = [];
  const nodes = flow?.nodes || [];
  const labelMap = {};
  for (let i = 0; i <= currentNodeIdx && i < nodes.length; i++) {
    const n = nodes[i];
    const flds = Array.isArray(n.fieldDefs) ? n.fieldDefs : [];
    for (const fld of flds) {
      if (i === currentNodeIdx) {
        refs.push({ ref: fld.key, label: fld.label, group: 'This step' });
        labelMap[fld.key] = fld.label;
      } else {
        const qualified = `step.${n.id}.${fld.key}`;
        const nice = `Step ${i + 1} · ${fld.label}`;
        refs.push({ ref: qualified, label: nice, group: `Step ${i + 1}: ${n.label}` });
        labelMap[qualified] = nice;
      }
    }
  }
  return { refs, labelMap };
}

export function describeFormula(ast, labelMap = {}) {
  if (!ast) return '';
  return evalAstNode(ast, {}, labelMap).formulaText;
}

export function evaluateStepRules(fields, rawValues, priorEntries, roleName, labelMap = {}) {
  const values = { ...rawValues };
  const mergedLabels = { ...labelMap };
  for (const f of fields) mergedLabels[f.key] = f.label;

  for (const f of fields) {
    const empty = values[f.key] === undefined || values[f.key] === null || values[f.key] === '';
    if (empty && f.rules?.carryForward) {
      for (let i = priorEntries.length - 1; i >= 0; i--) {
        const prevVal = priorEntries[i]?.values?.[f.key];
        if (prevVal !== undefined && prevVal !== null && prevVal !== '') { values[f.key] = prevVal; break; }
      }
    }
    if ((values[f.key] === undefined || values[f.key] === null || values[f.key] === '') && f.rules?.defaultValue !== undefined && f.rules?.defaultValue !== null && f.rules?.defaultValue !== '') {
      values[f.key] = f.rules.defaultValue === '__TODAY__' ? new Date().toISOString().slice(0, 10) : f.rules.defaultValue;
    }
  }

  const formulaResults = {};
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
  const visibleMap = {};
  const accessMap = {};
  const errors = [];
  const warnings = [];
  const alerts = [];
  const approvals = [];

  for (const f of fields) {
    const access = getFieldAccessForRole(f, roleName);
    accessMap[f.key] = access;
    let vis = access !== 'HIDDEN';
    if (vis && f.rules?.visibleWhen) vis = Boolean(evaluateExpr(f.rules.visibleWhen, ctx));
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
        if (vRule.noNegative && n < 0) errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" cannot be negative.` });
        if (vRule.min !== undefined && n < vRule.min) errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" must be at least ${vRule.min}.` });
        if (vRule.max !== undefined && n > vRule.max) errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" cannot be more than ${vRule.max}.` });
        if (vRule.minFromField) {
          const bound = toNum(resolveFieldVar(vRule.minFromField, ctx));
          if (bound !== null && n < bound) errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" must be at least ${mergedLabels[vRule.minFromField] || vRule.minFromField} (${bound}).` });
        }
        if (vRule.maxFromField) {
          const bound = toNum(resolveFieldVar(vRule.maxFromField, ctx));
          if (bound !== null && n > bound) errors.push({ fieldKey: f.key, label: f.label, message: vRule.errorMessage || `"${f.label}" cannot be more than ${mergedLabels[vRule.maxFromField] || vRule.maxFromField} (${bound}).` });
        }
      }
    }
    for (const trig of f.rules?.triggers || []) {
      if (Boolean(evaluateExpr(trig.when, ctx))) {
        if (trig.action === 'SHOW_WARNING') warnings.push({ fieldKey: f.key, message: trig.message });
        else if (trig.action === 'SEND_ALERT') alerts.push({ fieldKey: f.key, message: trig.message });
        else if (trig.action === 'REQUIRE_APPROVAL') approvals.push({ fieldKey: f.key, approverRole: trig.approverRole || 'TENANT_OWNER', message: trig.message });
      }
    }
  }
  return { values, formulaResults, visibleMap, accessMap, errors, warnings, alerts, approvals };
}

export function getLookupOptions(source, appData, priorEntries = [], sourceNodeId) {
  if (source === 'ITEMS') return (appData.items || []).map((i) => ({ value: i.name, label: `${i.name} (${i.sku})`, attrs: { name: i.name, sku: i.sku, uom: i.primaryUom, hsn: i.hsnSacCode || '', rate: i.standardCostInr ?? 0, gstRatePct: i.gstRatePct ?? 0 } }));
  if (source === 'SUPPLIERS') return (appData.parties || []).filter((p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH').map((p) => ({ value: p.name, label: p.name, attrs: { name: p.name, gstin: p.gstin || '', city: p.city || '', paymentTermsDays: p.paymentTermsDays ?? 0 } }));
  if (source === 'CUSTOMERS') return (appData.parties || []).filter((p) => p.partyType === 'CUSTOMER' || p.partyType === 'BOTH').map((p) => ({ value: p.name, label: p.name, attrs: { name: p.name, gstin: p.gstin || '', city: p.city || '', paymentTermsDays: p.paymentTermsDays ?? 0 } }));
  if (source === 'JOB_WORKERS') return (appData.parties || []).filter((p) => p.partyType === 'JOB_WORKER' || p.partyType === 'BOTH').map((p) => ({ value: p.name, label: p.name, attrs: { name: p.name, gstin: p.gstin || '', city: p.city || '' } }));
  if (source === 'BINS') return (appData.locations || []).map((l) => ({ value: l.name, label: `${l.name} (${l.code})`, attrs: { name: l.name, code: l.code, stageBucket: l.stageBucket } }));
  if (source === 'PREV_STEP') {
    const entry = sourceNodeId ? priorEntries.find((e) => e.nodeId === sourceNodeId) : priorEntries[priorEntries.length - 1];
    if (!entry) return [];
    return Object.entries(entry.values || {}).filter(([k]) => !k.startsWith('_')).map(([k, v]) => ({ value: String(v ?? ''), label: `${k.replace(/_/g, ' ')}: ${v}`, attrs: entry.values }));
  }
  return [];
}

export const LOOKUP_SOURCES = [
  { value: 'ITEMS', label: 'Items list', attrs: ['sku', 'uom', 'hsn', 'rate', 'gstRatePct'] },
  { value: 'SUPPLIERS', label: 'Suppliers list', attrs: ['gstin', 'city', 'paymentTermsDays'] },
  { value: 'CUSTOMERS', label: 'Customers list', attrs: ['gstin', 'city', 'paymentTermsDays'] },
  { value: 'JOB_WORKERS', label: 'Job workers list', attrs: ['gstin', 'city'] },
  { value: 'BINS', label: 'Stores & bins', attrs: ['code', 'stageBucket'] },
  { value: 'PREV_STEP', label: 'Previous step above', attrs: [] },
];
