import { esc, toast } from './ui.js';
import {
  LOOKUP_SOURCES,
  buildAllFieldRefs,
  describeFormula,
} from '../lib/field-rules.js';

const ROLES = ['Store Keeper', 'Quality Inspector', 'Purchase Manager', 'Accountant', 'Sales Exec', 'TENANT_OWNER'];
const COMPARE_OPS = [
  { v: '>', l: 'is more than' },
  { v: '>=', l: 'is at least' },
  { v: '<', l: 'is less than' },
  { v: '<=', l: 'is at most' },
  { v: '==', l: 'equals' },
  { v: '!=', l: 'does not equal' },
];

function exprToTriple(expr) {
  if (!expr || typeof expr !== 'object') return { field: '', op: '==', val: '' };
  const op = Object.keys(expr)[0];
  if (!['>', '>=', '<', '<=', '==', '!='].includes(op)) return { field: '', op: '==', val: '' };
  const [lhs, rhs] = expr[op] || [];
  return { field: lhs?.var || '', op, val: rhs === undefined || rhs === null ? '' : String(rhs) };
}

function tripleToExpr(field, op, rawVal) {
  if (!field) return null;
  const trimmed = String(rawVal ?? '').trim();
  const val = trimmed !== '' && !Number.isNaN(Number(trimmed)) && !['==', '!='].includes(op)
    ? Number(trimmed)
    : trimmed !== '' && !Number.isNaN(Number(trimmed)) && op === '==' && /^[\d.]+$/.test(trimmed)
      ? Number(trimmed)
      : trimmed;
  return { [op]: [{ var: field }, val] };
}

function cloneFormulaOrInit(ast) {
  if (!ast) return null;
  return structuredClone(ast);
}

/**
 * Opens a calm 4-tab popup to configure rules/actions for one field inside Design your flow.
 * Supports:
 * 1. Basics & Checks (default, helper text, format, min/max/from-field/custom error)
 * 2. Auto-Fill & Math (lookup OR visual pill formula builder w/ steps above + showCalculation toggle)
 * 3. Show, Hide & Roles (visibleWhen + Edit / View / Hidden per role)
 * 4. Alerts & Reuse (triggers for Warning / Alert / Approval + carryForward, printOnPdf, includeInReports)
 */
export function openFieldRulesModal(flow, nodeIdx, fieldIdx, onSave) {
  const node = flow.nodes[nodeIdx];
  const fld = node.fieldDefs[fieldIdx];
  const rules = structuredClone(fld.rules || {});
  if (!rules.showCalculation) rules.showCalculation = { onScreen: true, onPdf: false };
  if (!rules.format) rules.format = { kind: 'plain', symbol: '₹', decimals: 2 };
  if (!rules.validation) rules.validation = {};
  if (!rules.roleAccess) rules.roleAccess = {};
  if (!Array.isArray(rules.triggers)) rules.triggers = [];
  if (rules.formulaReadOnly === undefined) rules.formulaReadOnly = true;

  const { refs, labelMap } = buildAllFieldRefs(flow, nodeIdx);
  const otherRefs = refs.filter((r) => r.ref !== fld.key);

  // Simple visual formula state: builder tokens OR direct AST
  let tab = 'basics';
  let formulaMode = rules.formula ? 'custom' : 'none';
  // Left/op/right builder (supports chaining simple 2 or 3 operand expressions easily!)
  let fParts = unpackFormulaParts(rules.formula);

  function unpackFormulaParts(ast) {
    if (!ast) return { a: '', op1: '*', b: '', op2: '', c: '', pctBase: '' };
    if (ast.op === 'pct' && Array.isArray(ast.args)) {
      return { a: refOrNum(ast.args[0]), op1: 'pct', b: refOrNum(ast.args[1]), op2: '', c: '' };
    }
    if (ast.op && Array.isArray(ast.args) && ast.args.length === 2) {
      const [lhs, rhs] = ast.args;
      if (lhs && lhs.op && Array.isArray(lhs.args) && lhs.args.length === 2) {
        return { a: refOrNum(lhs.args[0]), op1: lhs.op, b: refOrNum(lhs.args[1]), op2: ast.op, c: refOrNum(rhs) };
      }
      return { a: refOrNum(lhs), op1: ast.op, b: refOrNum(rhs), op2: '', c: '' };
    }
    return { a: '', op1: '*', b: '', op2: '', c: '' };
  }

  function refOrNum(x) {
    if (typeof x === 'number') return String(x);
    if (x && typeof x === 'object' && 'var' in x) return x.var;
    return '';
  }

  function tokenToAst(tok) {
    const t = String(tok ?? '').trim();
    if (!t) return null;
    if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
    return { var: t, label: labelMap[t] || t };
  }

  function buildFormulaFromParts() {
    const a = tokenToAst(fParts.a);
    const b = tokenToAst(fParts.b);
    if (!a || !b) return null;
    const base = { op: fParts.op1 || '*', args: [a, b] };
    if (fParts.op2 && fParts.c) {
      const c = tokenToAst(fParts.c);
      if (c) return { op: fParts.op2, args: [base, c] };
    }
    return base;
  }

  const visTriple = exprToTriple(rules.visibleWhen);
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  document.body.appendChild(bg);

  const refOptions = (selected) =>
    `<option value="">— pick a field —</option>` +
    otherRefs.map((r) => `<option value="${esc(r.ref)}" ${selected === r.ref ? 'selected' : ''}>${esc(r.label)}</option>`).join('');

  const close = () => bg.remove();

  const render = () => {
    const liveFormulaAst = formulaMode === 'none' ? null : buildFormulaFromParts();
    const formulaSummary = liveFormulaAst ? describeFormula(liveFormulaAst, labelMap) : 'Not set yet';
    const lookupSourceMeta = LOOKUP_SOURCES.find((s) => s.value === rules.lookup?.source);

    bg.innerHTML = `
      <div class="modal" style="max-width:680px">
        <div class="between">
          <div>
            <h3>Rules for "${esc(fld.label)}"</h3>
            <p class="sm mu">Make this field calculate, auto-fill, check mistakes, hide itself, or ask approval.</p>
          </div>
          <button class="btn sm" id="fr-close">✕</button>
        </div>

        <div class="tabs">
          <button class="${tab === 'basics' ? 'on' : ''}" data-t="basics">Basics &amp; Checks</button>
          <button class="${tab === 'math' ? 'on' : ''}" data-t="math">Auto-Fill &amp; Math</button>
          <button class="${tab === 'vis' ? 'on' : ''}" data-t="vis">Show, Hide &amp; Roles</button>
          <button class="${tab === 'trig' ? 'on' : ''}" data-t="trig">Alerts &amp; Reuse</button>
        </div>

        ${tab === 'basics' ? `
          <div class="rule-box">
            <div class="g c2">
              <div>
                <label>Starting value (default)</label>
                <input id="fr-def" value="${esc(rules.defaultValue ?? '')}" placeholder="Leave blank, or type __TODAY__ for today"/>
              </div>
              <div>
                <label>Number display style</label>
                <select id="fr-fmt">
                  <option value="plain" ${rules.format.kind === 'plain' ? 'selected' : ''}>Plain number (120)</option>
                  <option value="currency" ${rules.format.kind === 'currency' ? 'selected' : ''}>Rupees (₹1,200.00)</option>
                  <option value="percent" ${rules.format.kind === 'percent' ? 'selected' : ''}>Percent (12.50%)</option>
                </select>
              </div>
            </div>
            <div>
              <label>Small helper note shown under this box</label>
              <input id="fr-help" value="${esc(rules.helperText || '')}" placeholder="e.g., Check the printed challan weight before typing"/>
            </div>
            <div class="g c3">
              <div><label>Minimum allowed</label><input id="fr-min" type="number" step="any" value="${esc(rules.validation.min ?? '')}" placeholder="Any"/></div>
              <div><label>Maximum allowed</label><input id="fr-max" type="number" step="any" value="${esc(rules.validation.max ?? '')}" placeholder="Any"/></div>
              <div><label>Decimals</label><input id="fr-dec" type="number" min="0" max="4" value="${esc(rules.format.decimals ?? 2)}"/></div>
            </div>
            <div class="g c2">
              <div>
                <label>Cannot be more than field (incl. steps above)</label>
                <select id="fr-maxf">${refOptions(rules.validation.maxFromField || '')}</select>
              </div>
              <div style="display:flex;align-items:flex-end;padding-bottom:6px">
                <label style="margin:0;font-weight:500"><input type="checkbox" id="fr-noneg" ${rules.validation.noNegative ? 'checked' : ''}/> Block negative numbers</label>
              </div>
            </div>
            <div>
              <label>Custom error message (plain English)</label>
              <input id="fr-err" value="${esc(rules.validation.errorMessage || '')}" placeholder="e.g., Good qty cannot be more than issued qty"/>
            </div>
          </div>` : ''}

        ${tab === 'math' ? `
          <div class="rule-box">
            <b>1. Auto-calculate this field (Formula)</b>
            <div class="row">
              <label style="margin:0;font-weight:500"><input type="radio" name="fm" value="none" ${formulaMode === 'none' ? 'checked' : ''}/> Typed by staff</label>
              <label style="margin:0;font-weight:500"><input type="radio" name="fm" value="custom" ${formulaMode !== 'none' ? 'checked' : ''}/> Auto-calculate</label>
            </div>
            ${formulaMode !== 'none' ? `
              <div class="g c3">
                <div><label>First value</label><input list="fr-refs" id="fm-a" value="${esc(fParts.a)}" placeholder="Pick field or number"/></div>
                <div><label>Operation</label>
                  <select id="fm-op1">
                    <option value="+" ${fParts.op1 === '+' ? 'selected' : ''}>+ Add</option>
                    <option value="-" ${fParts.op1 === '-' ? 'selected' : ''}>− Subtract</option>
                    <option value="*" ${fParts.op1 === '*' ? 'selected' : ''}>× Multiply</option>
                    <option value="/" ${fParts.op1 === '/' ? 'selected' : ''}>÷ Divide</option>
                    <option value="pct" ${fParts.op1 === 'pct' ? 'selected' : ''}>% of (e.g. tax/discount)</option>
                  </select>
                </div>
                <div><label>Second value</label><input list="fr-refs" id="fm-b" value="${esc(fParts.b)}" placeholder="Pick field or number"/></div>
              </div>
              <div class="g c2">
                <div><label>Optional extra step</label>
                  <select id="fm-op2">
                    <option value="" ${!fParts.op2 ? 'selected' : ''}>None</option>
                    <option value="+" ${fParts.op2 === '+' ? 'selected' : ''}>then + Add</option>
                    <option value="-" ${fParts.op2 === '-' ? 'selected' : ''}>then − Subtract</option>
                    <option value="*" ${fParts.op2 === '*' ? 'selected' : ''}>then × Multiply</option>
                    <option value="/" ${fParts.op2 === '/' ? 'selected' : ''}>then ÷ Divide</option>
                  </select>
                </div>
                <div><label>Third value (if used)</label><input list="fr-refs" id="fm-c" value="${esc(fParts.c)}" placeholder="Pick field or number"/></div>
              </div>
              <div>
                <div class="sm mu" style="margin-bottom:4px">Click any field below (including <b>steps above</b>) to put it in the box:</div>
                <div class="row" style="gap:5px">
                  ${otherRefs.map((r) => `<button type="button" class="pill-btn" data-pill="${esc(r.ref)}">${esc(r.label)}</button>`).join('') || '<span class="sm mu">Add more fields first to use them in formulas.</span>'}
                </div>
              </div>
              <datalist id="fr-refs">
                ${otherRefs.map((r) => `<option value="${esc(r.ref)}">${esc(r.label)}</option>`).join('')}
              </datalist>
              <div class="calc-line"><b>Formula preview:</b> ${esc(formulaSummary)}</div>
              <div class="row" style="gap:16px">
                <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-ro" ${rules.formulaReadOnly ? 'checked' : ''}/> Lock box (read-only)</label>
                <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-show-scr" ${rules.showCalculation?.onScreen !== false ? 'checked' : ''}/> Show calculation on screen</label>
                <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-show-pdf" ${rules.showCalculation?.onPdf ? 'checked' : ''}/> Show calculation on PDF</label>
              </div>
            ` : ''}
          </div>

          <div class="rule-box">
            <b>2. Auto-fill dropdown from a saved list (Lookup)</b>
            <div>
              <select id="lk-src">
                <option value="">No list lookup (normal input)</option>
                ${LOOKUP_SOURCES.map((s) => `<option value="${s.value}" ${rules.lookup?.source === s.value ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}
              </select>
            </div>
            ${rules.lookup?.source && lookupSourceMeta?.attrs?.length ? `
              <div class="sm mu">When someone picks from <b>${esc(lookupSourceMeta.label)}</b>, also copy these details into another field (optional):</div>
              <div class="g c2">
                ${lookupSourceMeta.attrs.map((attr) => {
                  const mapped = (rules.lookup.copyMap || []).find((m) => m.sourceAttr === attr)?.targetFieldKey || '';
                  return `<div><label>Copy <b>${esc(attr)}</b> into:</label><select data-lkmap="${esc(attr)}">${refOptions(mapped)}</select></div>`;
                }).join('')}
              </div>` : ''}
          </div>` : ''}

        ${tab === 'vis' ? `
          <div class="rule-box">
            <b>Show this field only when…</b>
            <div class="g c3">
              <select id="vs-f">${refOptions(visTriple.field)}</select>
              <select id="vs-op">${COMPARE_OPS.map((o) => `<option value="${o.v}" ${visTriple.op === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>
              <input id="vs-val" value="${esc(visTriple.val)}" placeholder="value (e.g. Fail or 100)"/>
            </div>
            <span class="sm mu">Leave the first dropdown blank to always show this field.</span>
          </div>
          <div class="rule-box">
            <b>Who can see or edit this field?</b>
            <table>
              <thead><tr><th>Role</th><th>Access</th></tr></thead>
              <tbody>
                ${ROLES.map((r) => {
                  const cur = rules.roleAccess[r] || 'EDIT';
                  return `<tr><td>${esc(r === 'TENANT_OWNER' ? 'Owner (TENANT_OWNER)' : r)}</td><td>
                    <select data-roleacc="${esc(r)}">
                      <option value="EDIT" ${cur === 'EDIT' ? 'selected' : ''}>Can edit</option>
                      <option value="VIEW" ${cur === 'VIEW' ? 'selected' : ''}>View only (locked)</option>
                      ${r !== 'TENANT_OWNER' ? `<option value="HIDDEN" ${cur === 'HIDDEN' ? 'selected' : ''}>Hidden</option>` : ''}
                    </select>
                  </td></tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : ''}

        ${tab === 'trig' ? `
          <div class="rule-box">
            <div class="between">
              <b>Alerts, warnings &amp; approval rules</b>
              <button type="button" class="btn sm p" id="tr-add">+ Add rule</button>
            </div>
            ${rules.triggers.length ? rules.triggers.map((tr, idx) => {
              const t3 = exprToTriple(tr.when);
              return `
                <div class="trig-row">
                  <div class="between">
                    <b class="sm">Rule #${idx + 1}</b>
                    <button type="button" class="btn sm d" data-trdel="${idx}">Remove</button>
                  </div>
                  <div class="g c3">
                    <select data-trf="${idx}">
                      <option value="${esc(fld.key)}" ${!t3.field || t3.field === fld.key ? 'selected' : ''}>This field (${esc(fld.label)})</option>
                      ${otherRefs.map((r) => `<option value="${esc(r.ref)}" ${t3.field === r.ref ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
                    </select>
                    <select data-trop="${idx}">${COMPARE_OPS.map((o) => `<option value="${o.v}" ${t3.op === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>
                    <input data-trval="${idx}" value="${esc(t3.val)}" placeholder="e.g., 10"/>
                  </div>
                  <div class="g c2">
                    <select data-tract="${idx}">
                      <option value="SHOW_WARNING" ${tr.action === 'SHOW_WARNING' ? 'selected' : ''}>Show warning (staff can continue)</option>
                      <option value="SEND_ALERT" ${tr.action === 'SEND_ALERT' ? 'selected' : ''}>Send alert note</option>
                      <option value="REQUIRE_APPROVAL" ${tr.action === 'REQUIRE_APPROVAL' ? 'selected' : ''}>Ask approval (pause flow)</option>
                    </select>
                    <select data-trrole="${idx}" ${tr.action !== 'REQUIRE_APPROVAL' ? 'disabled' : ''}>
                      ${ROLES.map((r) => `<option value="${esc(r)}" ${(tr.approverRole || 'TENANT_OWNER') === r ? 'selected' : ''}>Approver: ${esc(r === 'TENANT_OWNER' ? 'Owner' : r)}</option>`).join('')}
                    </select>
                  </div>
                  <input data-trmsg="${idx}" value="${esc(tr.message || '')}" placeholder="Plain-English message (e.g., High discount — Owner approval needed)"/>
                </div>`;
            }).join('') : '<p class="sm mu">No alerts or approval rules yet. Click <b>+ Add rule</b> to add one.</p>'}
          </div>

          <div class="rule-box">
            <b>Reuse this field in other places</b>
            <label style="margin:0;font-weight:500"><input type="checkbox" id="ru-cf" ${rules.carryForward ? 'checked' : ''}/> Carry forward automatically to later steps with the same field name</label>
            <label style="margin:0;font-weight:500"><input type="checkbox" id="ru-pdf" ${rules.printOnPdf ? 'checked' : ''}/> Print this field on PDF / Challan summary</label>
            <label style="margin:0;font-weight:500"><input type="checkbox" id="ru-rpt" ${rules.includeInReports ? 'checked' : ''}/> Include this field in Reports &amp; CSV exports</label>
          </div>` : ''}

        <div class="between" style="border-top:1px solid var(--line);padding-top:12px">
          <button class="btn" id="fr-clear">Clear all rules</button>
          <div class="row">
            <button class="btn" id="fr-cancel">Cancel</button>
            <button class="btn p" id="fr-save">Save rules</button>
          </div>
        </div>
      </div>`;

    const flushVisibleInputs = () => {
      if (tab === 'basics') {
        const def = bg.querySelector('#fr-def')?.value?.trim();
        rules.defaultValue = def === '' ? null : def;
        rules.format.kind = bg.querySelector('#fr-fmt')?.value || 'plain';
        rules.format.decimals = Math.min(4, Math.max(0, Number(bg.querySelector('#fr-dec')?.value ?? 2)));
        rules.helperText = bg.querySelector('#fr-help')?.value?.trim() || '';
        const mn = bg.querySelector('#fr-min')?.value;
        const mx = bg.querySelector('#fr-max')?.value;
        rules.validation = {
          ...(mn !== '' && mn !== undefined ? { min: Number(mn) } : {}),
          ...(mx !== '' && mx !== undefined ? { max: Number(mx) } : {}),
          ...(bg.querySelector('#fr-maxf')?.value ? { maxFromField: bg.querySelector('#fr-maxf').value } : {}),
          ...(bg.querySelector('#fr-noneg')?.checked ? { noNegative: true } : {}),
          ...(bg.querySelector('#fr-err')?.value?.trim() ? { errorMessage: bg.querySelector('#fr-err').value.trim() } : {}),
        };
      } else if (tab === 'math') {
        if (formulaMode !== 'none') {
          fParts.a = bg.querySelector('#fm-a')?.value ?? fParts.a;
          fParts.op1 = bg.querySelector('#fm-op1')?.value ?? fParts.op1;
          fParts.b = bg.querySelector('#fm-b')?.value ?? fParts.b;
          fParts.op2 = bg.querySelector('#fm-op2')?.value ?? fParts.op2;
          fParts.c = bg.querySelector('#fm-c')?.value ?? fParts.c;
          rules.formula = buildFormulaFromParts();
          rules.formulaReadOnly = Boolean(bg.querySelector('#fm-ro')?.checked);
          rules.showCalculation = {
            onScreen: Boolean(bg.querySelector('#fm-show-scr')?.checked),
            onPdf: Boolean(bg.querySelector('#fm-show-pdf')?.checked),
          };
        } else {
          rules.formula = null;
        }
        const lkSrc = bg.querySelector('#lk-src')?.value || '';
        if (lkSrc) {
          const copyMap = [];
          bg.querySelectorAll('[data-lkmap]').forEach((sel) => {
            if (sel.value) copyMap.push({ sourceAttr: sel.dataset.lkmap, targetFieldKey: sel.value });
          });
          rules.lookup = { source: lkSrc, copyMap };
        } else {
          rules.lookup = null;
        }
      } else if (tab === 'vis') {
        const vf = bg.querySelector('#vs-f')?.value || '';
        visTriple.field = vf;
        visTriple.op = bg.querySelector('#vs-op')?.value || '==';
        visTriple.val = bg.querySelector('#vs-val')?.value ?? '';
        rules.visibleWhen = vf ? tripleToExpr(vf, visTriple.op, visTriple.val) : null;
        const ra = {};
        bg.querySelectorAll('[data-roleacc]').forEach((sel) => {
          if (sel.value !== 'EDIT') ra[sel.dataset.roleacc] = sel.value;
        });
        rules.roleAccess = ra;
      } else if (tab === 'trig') {
        rules.triggers = rules.triggers.map((tr, idx) => {
          const rf = bg.querySelector(`[data-trf="${idx}"]`)?.value || fld.key;
          const op = bg.querySelector(`[data-trop="${idx}"]`)?.value || '>';
          const val = bg.querySelector(`[data-trval="${idx}"]`)?.value ?? '';
          const act = bg.querySelector(`[data-tract="${idx}"]`)?.value || 'SHOW_WARNING';
          return {
            when: tripleToExpr(rf, op, val) || { '>': [{ var: fld.key }, 0] },
            action: act,
            approverRole: act === 'REQUIRE_APPROVAL' ? (bg.querySelector(`[data-trrole="${idx}"]`)?.value || 'TENANT_OWNER') : undefined,
            message: bg.querySelector(`[data-trmsg="${idx}"]`)?.value?.trim() || 'Rule triggered',
          };
        });
        rules.carryForward = Boolean(bg.querySelector('#ru-cf')?.checked);
        rules.printOnPdf = Boolean(bg.querySelector('#ru-pdf')?.checked);
        rules.includeInReports = Boolean(bg.querySelector('#ru-rpt')?.checked);
      }
    };

    bg.querySelector('#fr-close').onclick = close;
    bg.querySelector('#fr-cancel').onclick = close;
    bg.querySelectorAll('[data-t]').forEach((b) => {
      b.onclick = () => { flushVisibleInputs(); tab = b.dataset.t; render(); };
    });

    bg.querySelectorAll('input[name="fm"]').forEach((r) => {
      r.onchange = () => { flushVisibleInputs(); formulaMode = r.value; render(); };
    });
    bg.querySelectorAll('#fm-a, #fm-b, #fm-c, #fm-op1, #fm-op2').forEach((el) => {
      el.onchange = () => { flushVisibleInputs(); render(); };
    });
    bg.querySelectorAll('[data-pill]').forEach((pb) => {
      pb.onclick = () => {
        flushVisibleInputs();
        if (!fParts.a) fParts.a = pb.dataset.pill;
        else if (!fParts.b) fParts.b = pb.dataset.pill;
        else fParts.c = pb.dataset.pill;
        rules.formula = buildFormulaFromParts();
        render();
      };
    });
    const lkEl = bg.querySelector('#lk-src');
    if (lkEl) lkEl.onchange = () => { flushVisibleInputs(); render(); };

    const trAdd = bg.querySelector('#tr-add');
    if (trAdd) trAdd.onclick = () => {
      flushVisibleInputs();
      rules.triggers.push({ when: { '>': [{ var: fld.key }, 10] }, action: 'SHOW_WARNING', message: '' });
      render();
    };
    bg.querySelectorAll('[data-trdel]').forEach((b) => {
      b.onclick = () => { flushVisibleInputs(); rules.triggers.splice(+b.dataset.trdel, 1); render(); };
    });
    bg.querySelectorAll('[data-tract]').forEach((s) => {
      s.onchange = () => { flushVisibleInputs(); render(); };
    });

    bg.querySelector('#fr-clear').onclick = () => {
      onSave(undefined);
      toast(`Cleared rules for "${fld.label}".`);
      close();
    };
    bg.querySelector('#fr-save').onclick = () => {
      flushVisibleInputs();
      if (formulaMode !== 'none' && !rules.formula) {
        return toast('Pick both a First value and Second value for your formula, or switch to Typed by staff.', true);
      }
      onSave(rules);
      toast(`Saved rules for "${fld.label}".`);
      close();
    };
  };

  render();
}
