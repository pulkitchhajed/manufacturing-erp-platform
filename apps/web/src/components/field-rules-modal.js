import { esc, toast } from './ui.js';
import {
  LOOKUP_SOURCES,
  buildAllFieldRefs,
  describeFormula,
  evaluateFormula,
  formatNumberValue,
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
  const isNum = trimmed !== '' && !Number.isNaN(Number(trimmed)) && /^-?\d+(\.\d+)?$/.test(trimmed);
  return { [op]: [{ var: field }, isNum ? Number(trimmed) : trimmed] };
}

function findMatchingRef(refs, patterns) {
  for (const p of patterns) {
    const hit = refs.find((r) => p.test(r.ref) || p.test(r.label));
    if (hit) return hit.ref;
  }
  return '';
}

function buildSampleCtx(otherRefs, currentKey) {
  const ctx = { step: {} };
  let idx = 0;
  const samplePool = [100, 96, 50, 10, 4, 18];
  const put = (ref, val) => {
    if (ref.startsWith('step.')) {
      const [, nid, fkey] = ref.split('.');
      if (!ctx.step[nid]) ctx.step[nid] = {};
      ctx.step[nid][fkey] = val;
    } else {
      ctx[ref] = val;
    }
  };
  for (const r of otherRefs) {
    if (r.ref === currentKey) continue;
    const low = `${r.ref} ${r.label}`.toLowerCase();
    let v = samplePool[idx++ % samplePool.length];
    if (/issued|sent|ordered|planned|checked/.test(low)) v = 100;
    else if (/good|passed|received|accepted/.test(low)) v = 96;
    else if (/reject|scrap|waste|bad|short/.test(low)) v = 4;
    else if (/rate|price|cost/.test(low)) v = 50;
    else if (/qty|quantity|count|box|pcs/.test(low)) v = 10;
    else if (/pct|percent|gst|tax|discount/.test(low)) v = 18;
    put(r.ref, v);
  }
  return ctx;
}

/**
 * Calm 1-screen Recipe Picker for any field inside Design your flow.
 * - Home view: 6 plain-English cards + 4 bottom quick switches.
 * - Sub-view: Focused 1-purpose editor with Back button & live sample math preview.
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
  const sampleCtx = buildSampleCtx(otherRefs, fld.key);

  let view = 'home'; // home | math | lookup | check | vis | approval | roles
  let fParts = unpackFormulaParts(rules.formula);
  const visTriple = exprToTriple(rules.visibleWhen);

  function unpackFormulaParts(ast) {
    if (!ast) return { a: '', op1: '*', b: '', op2: '', c: '' };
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

  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  document.body.appendChild(bg);
  const close = () => bg.remove();

  const refOptions = (selected, blankLabel = '— pick a field —') =>
    `<option value="">${esc(blankLabel)}</option>` +
    otherRefs.map((r) => `<option value="${esc(r.ref)}" ${selected === r.ref ? 'selected' : ''}>${esc(r.label)}</option>`).join('');

  const summarize = () => {
    const fTxt = rules.formula ? describeFormula(rules.formula, labelMap) : 'Not set';
    const lkTxt = rules.lookup ? (LOOKUP_SOURCES.find((s) => s.value === rules.lookup.source)?.label || rules.lookup.source) : 'Not set';
    const chkParts = [];
    if (rules.validation?.noNegative) chkParts.push('No minus');
    if (rules.validation?.min !== undefined) chkParts.push(`Min ${rules.validation.min}`);
    if (rules.validation?.max !== undefined) chkParts.push(`Max ${rules.validation.max}`);
    if (rules.validation?.maxFromField) chkParts.push(`≤ ${labelMap[rules.validation.maxFromField] || rules.validation.maxFromField}`);
    if (rules.defaultValue === '__TODAY__') chkParts.push('Today');
    const visTxt = rules.visibleWhen ? `Only if ${labelMap[visTriple.field] || visTriple.field} ${visTriple.op} ${visTriple.val}` : 'Always shown';
    const apCount = (rules.triggers || []).length;
    const roleCount = Object.keys(rules.roleAccess || {}).length;
    return { fTxt, lkTxt, chkTxt: chkParts.join(', ') || 'No checks yet', visTxt, apTxt: apCount ? `${apCount} rule(s) active` : 'None yet', roleTxt: roleCount ? `${roleCount} role rule(s)` : 'Everyone can edit' };
  };

  const applyPreset = (kind) => {
    if (kind === 'total') {
      fParts = {
        a: findMatchingRef(otherRefs, [/qty/i, /quantity/i, /count/i]) || otherRefs[0]?.ref || '100',
        op1: '*',
        b: findMatchingRef(otherRefs, [/rate/i, /price/i, /cost/i]) || otherRefs[1]?.ref || '50',
        op2: '', c: '',
      };
      rules.format = { kind: 'currency', symbol: '₹', decimals: 2 };
    } else if (kind === 'wastage') {
      fParts = {
        a: findMatchingRef(otherRefs, [/step\..*issued/i, /step\..*sent/i, /issued/i, /sent/i]) || otherRefs[0]?.ref || '100',
        op1: '-',
        b: findMatchingRef(otherRefs, [/good/i, /received/i, /passed/i]) || otherRefs[1]?.ref || '96',
        op2: '', c: '',
      };
      rules.format = { kind: 'plain', decimals: 2 };
    } else if (kind === 'rejpct') {
      fParts = {
        a: findMatchingRef(otherRefs, [/reject/i, /scrap/i, /waste/i]) || otherRefs[0]?.ref || '4',
        op1: '/',
        b: findMatchingRef(otherRefs, [/checked/i, /total/i, /issued/i, /qty/i]) || otherRefs[1]?.ref || '100',
        op2: '*', c: '100',
      };
      rules.format = { kind: 'percent', decimals: 1 };
    } else if (kind === 'pct') {
      fParts = {
        a: findMatchingRef(otherRefs, [/total/i, /amount/i, /value/i]) || otherRefs[0]?.ref || '1000',
        op1: 'pct',
        b: '18',
        op2: '', c: '',
      };
      rules.format = { kind: 'currency', symbol: '₹', decimals: 2 };
    }
    rules.formula = buildFormulaFromParts();
    rules.formulaReadOnly = true;
    rules.showCalculation = { onScreen: true, onPdf: Boolean(rules.showCalculation?.onPdf) };
    render();
  };

  const flushSubView = () => {
    if (view === 'math') {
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
      const fmt = bg.querySelector('#fm-fmt')?.value;
      if (fmt) rules.format = { kind: fmt, symbol: '₹', decimals: fmt === 'currency' ? 2 : fmt === 'percent' ? 1 : 2 };
    } else if (view === 'lookup') {
      const lkSrc = bg.querySelector('#lk-src')?.value || '';
      if (lkSrc) {
        const copyMap = [];
        bg.querySelectorAll('[data-lkmap]').forEach((s) => { if (s.value) copyMap.push({ sourceAttr: s.dataset.lkmap, targetFieldKey: s.value }); });
        rules.lookup = { source: lkSrc, copyMap };
      } else rules.lookup = null;
    } else if (view === 'check') {
      const todayChk = bg.querySelector('#ck-today');
      if (todayChk) rules.defaultValue = todayChk.checked ? '__TODAY__' : null;
      else {
        const dv = bg.querySelector('#ck-def')?.value?.trim();
        rules.defaultValue = dv === '' ? null : dv;
      }
      rules.helperText = bg.querySelector('#ck-help')?.value?.trim() || '';
      const mn = bg.querySelector('#ck-min')?.value;
      const mx = bg.querySelector('#ck-max')?.value;
      rules.validation = {
        ...(mn !== '' && mn !== undefined ? { min: Number(mn) } : {}),
        ...(mx !== '' && mx !== undefined ? { max: Number(mx) } : {}),
        ...(bg.querySelector('#ck-maxf')?.value ? { maxFromField: bg.querySelector('#ck-maxf').value } : {}),
        ...(bg.querySelector('#ck-noneg')?.checked ? { noNegative: true } : {}),
        ...(bg.querySelector('#ck-err')?.value?.trim() ? { errorMessage: bg.querySelector('#ck-err').value.trim() } : {}),
      };
    } else if (view === 'vis') {
      visTriple.field = bg.querySelector('#vs-f')?.value || '';
      visTriple.op = bg.querySelector('#vs-op')?.value || '==';
      visTriple.val = bg.querySelector('#vs-val')?.value ?? '';
      rules.visibleWhen = visTriple.field ? tripleToExpr(visTriple.field, visTriple.op, visTriple.val) : null;
    } else if (view === 'approval') {
      rules.triggers = rules.triggers.map((tr, idx) => {
        const rf = bg.querySelector(`[data-trf="${idx}"]`)?.value || fld.key;
        const op = bg.querySelector(`[data-trop="${idx}"]`)?.value || '>';
        const val = bg.querySelector(`[data-trval="${idx}"]`)?.value ?? '';
        const act = bg.querySelector(`[data-tract="${idx}"]`)?.value || 'REQUIRE_APPROVAL';
        return {
          when: tripleToExpr(rf, op, val) || { '>': [{ var: fld.key }, 0] },
          action: act,
          approverRole: act === 'REQUIRE_APPROVAL' ? (bg.querySelector(`[data-trrole="${idx}"]`)?.value || 'TENANT_OWNER') : undefined,
          message: bg.querySelector(`[data-trmsg="${idx}"]`)?.value?.trim() || 'Needs review',
        };
      });
    } else if (view === 'roles') {
      const ra = {};
      bg.querySelectorAll('[data-roleacc]').forEach((s) => { if (s.value !== 'EDIT') ra[s.dataset.roleacc] = s.value; });
      rules.roleAccess = ra;
    }
  };

  const render = () => {
    const s = summarize();
    const liveAst = view === 'math' ? buildFormulaFromParts() : rules.formula;
    const sampleOut = liveAst ? evaluateFormula(liveAst, sampleCtx, labelMap, rules.format) : null;
    const lookupMeta = LOOKUP_SOURCES.find((x) => x.value === rules.lookup?.source);

    bg.innerHTML = `
      <div class="modal" style="max-width:650px">
        <div class="between">
          <div>
            <h3>${view === 'home' ? `What should "${esc(fld.label)}" do?` : `<button class="btn sm" id="fr-back" style="margin-right:8px">← Back</button> ${esc(fld.label)}`}</h3>
            ${view === 'home' ? `<p class="sm mu">Tap any card below — leave the rest untouched.</p>` : ''}
          </div>
          <button class="btn sm" id="fr-close">✕</button>
        </div>

        ${view === 'home' ? `
          <div class="recipe-grid">
            <button type="button" class="recipe-card ${rules.formula ? 'on' : ''}" data-go="math">
              <div class="between"><span class="rc-ico">🧮</span>${rules.formula ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Auto-calculate</b>
              <small>${esc(rules.formula ? s.fTxt : 'Total, wastage from step above, %, GST')}</small>
            </button>
            <button type="button" class="recipe-card ${rules.lookup ? 'on' : ''}" data-go="lookup">
              <div class="between"><span class="rc-ico">📋</span>${rules.lookup ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Pick from a list</b>
              <small>${esc(rules.lookup ? s.lkTxt : 'Items, suppliers, customers, vendors, bins')}</small>
            </button>
            <button type="button" class="recipe-card ${s.chkTxt !== 'No checks yet' ? 'on' : ''}" data-go="check">
              <div class="between"><span class="rc-ico">🛡</span>${s.chkTxt !== 'No checks yet' ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Stop mistakes</b>
              <small>${esc(s.chkTxt)}</small>
            </button>
            <button type="button" class="recipe-card ${rules.visibleWhen ? 'on' : ''}" data-go="vis">
              <div class="between"><span class="rc-ico">👀</span>${rules.visibleWhen ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Show only sometimes</b>
              <small>${esc(s.visTxt)}</small>
            </button>
            <button type="button" class="recipe-card ${rules.triggers.length ? 'on' : ''}" data-go="approval">
              <div class="between"><span class="rc-ico">✋</span>${rules.triggers.length ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Ask approval / alert</b>
              <small>${esc(s.apTxt)}</small>
            </button>
            <button type="button" class="recipe-card ${Object.keys(rules.roleAccess).length ? 'on' : ''}" data-go="roles">
              <div class="between"><span class="rc-ico">🔒</span>${Object.keys(rules.roleAccess).length ? '<span class="tg ok">ON</span>' : ''}</div>
              <b>Hide from staff</b>
              <small>${esc(s.roleTxt)}</small>
            </button>
          </div>

          <div class="switch-bar">
            <label><input type="checkbox" id="sw-calc" ${rules.showCalculation?.onScreen !== false ? 'checked' : ''}/> Show calculation</label>
            <label><input type="checkbox" id="sw-pdf" ${rules.printOnPdf ? 'checked' : ''}/> Print on PDF</label>
            <label><input type="checkbox" id="sw-cf" ${rules.carryForward ? 'checked' : ''}/> Carry to next step</label>
            <label><input type="checkbox" id="sw-rpt" ${rules.includeInReports ? 'checked' : ''}/> Include in reports</label>
          </div>` : ''}

        ${view === 'math' ? `
          <div class="rule-box">
            <b>1-click presets (picks matching fields for you):</b>
            <div class="row" style="gap:6px">
              <button type="button" class="pill-btn" data-pre="total">Total (Qty × Rate)</button>
              <button type="button" class="pill-btn" data-pre="wastage">Wastage (Issued − Good)</button>
              <button type="button" class="pill-btn" data-pre="rejpct">Rejected %</button>
              <button type="button" class="pill-btn" data-pre="pct">GST / Discount %</button>
              <button type="button" class="pill-btn" id="fm-clear-btn">Turn off formula</button>
            </div>
            <div class="g c3">
              <div><label>First value</label><input list="fr-refs" id="fm-a" value="${esc(fParts.a)}" placeholder="Pick field or number"/></div>
              <div><label>Action</label>
                <select id="fm-op1">
                  <option value="+" ${fParts.op1 === '+' ? 'selected' : ''}>+ Add</option>
                  <option value="-" ${fParts.op1 === '-' ? 'selected' : ''}>− Subtract</option>
                  <option value="*" ${fParts.op1 === '*' ? 'selected' : ''}>× Multiply</option>
                  <option value="/" ${fParts.op1 === '/' ? 'selected' : ''}>÷ Divide</option>
                  <option value="pct" ${fParts.op1 === 'pct' ? 'selected' : ''}>% of</option>
                </select>
              </div>
              <div><label>Second value</label><input list="fr-refs" id="fm-b" value="${esc(fParts.b)}" placeholder="Pick field or number"/></div>
            </div>
            <div class="g c3">
              <div><label>Extra step (optional)</label>
                <select id="fm-op2">
                  <option value="" ${!fParts.op2 ? 'selected' : ''}>None</option>
                  <option value="+" ${fParts.op2 === '+' ? 'selected' : ''}>then + Add</option>
                  <option value="-" ${fParts.op2 === '-' ? 'selected' : ''}>then − Subtract</option>
                  <option value="*" ${fParts.op2 === '*' ? 'selected' : ''}>then × Multiply</option>
                  <option value="/" ${fParts.op2 === '/' ? 'selected' : ''}>then ÷ Divide</option>
                </select>
              </div>
              <div><label>Third value</label><input list="fr-refs" id="fm-c" value="${esc(fParts.c)}" placeholder="Optional"/></div>
              <div><label>Show result as</label>
                <select id="fm-fmt">
                  <option value="plain" ${rules.format.kind === 'plain' ? 'selected' : ''}>Number (4)</option>
                  <option value="currency" ${rules.format.kind === 'currency' ? 'selected' : ''}>Rupees (₹5,400.00)</option>
                  <option value="percent" ${rules.format.kind === 'percent' ? 'selected' : ''}>Percent (4.0%)</option>
                </select>
              </div>
            </div>
            <div class="row" style="gap:5px">
              ${otherRefs.map((r) => `<button type="button" class="pill-btn" data-pill="${esc(r.ref)}">${esc(r.label)}</button>`).join('')}
            </div>
            <datalist id="fr-refs">${otherRefs.map((r) => `<option value="${esc(r.ref)}">${esc(r.label)}</option>`).join('')}</datalist>
            <div class="calc-line">
              ${sampleOut
                ? (sampleOut.error ? `⚠ ${esc(sampleOut.error)}` : `<b>Live sample:</b> ${esc(sampleOut.breakdownText)}`)
                : 'Pick a preset or two fields above to preview the calculation.'}
            </div>
            <div class="row" style="gap:16px">
              <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-ro" ${rules.formulaReadOnly ? 'checked' : ''}/> Lock box (read-only)</label>
              <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-show-scr" ${rules.showCalculation?.onScreen !== false ? 'checked' : ''}/> Show calculation on screen</label>
              <label style="margin:0;font-weight:500"><input type="checkbox" id="fm-show-pdf" ${rules.showCalculation?.onPdf ? 'checked' : ''}/> Show calculation on PDF</label>
            </div>
          </div>` : ''}

        ${view === 'lookup' ? `
          <div class="rule-box">
            <b>Let staff pick from a saved list:</b>
            <select id="lk-src">
              <option value="">No list (staff type freely)</option>
              ${LOOKUP_SOURCES.map((ls) => `<option value="${ls.value}" ${rules.lookup?.source === ls.value ? 'selected' : ''}>${esc(ls.label)}</option>`).join('')}
            </select>
            ${rules.lookup?.source && lookupMeta?.attrs?.length ? `
              <div class="sm mu">Also auto-fill these boxes when chosen (optional):</div>
              <div class="g c2">
                ${lookupMeta.attrs.map((attr) => {
                  const mapped = (rules.lookup.copyMap || []).find((m) => m.sourceAttr === attr)?.targetFieldKey || '';
                  return `<div><label>Copy <b>${esc(attr)}</b> into:</label><select data-lkmap="${esc(attr)}">${refOptions(mapped, 'Don’t copy')}</select></div>`;
                }).join('')}
              </div>` : ''}
          </div>` : ''}

        ${view === 'check' ? `
          <div class="rule-box">
            ${fld.type === 'date' ? `
              <label style="margin:0;font-weight:500"><input type="checkbox" id="ck-today" ${rules.defaultValue === '__TODAY__' ? 'checked' : ''}/> Fill today's date automatically</label>
            ` : `
              <div><label>Starting value (optional)</label><input id="ck-def" value="${esc(rules.defaultValue === '__TODAY__' ? '' : (rules.defaultValue ?? ''))}" placeholder="Leave blank if none"/></div>
            `}
            <div class="g c2">
              <div><label>Minimum allowed</label><input id="ck-min" type="number" step="any" value="${esc(rules.validation.min ?? '')}" placeholder="Any"/></div>
              <div><label>Maximum allowed</label><input id="ck-max" type="number" step="any" value="${esc(rules.validation.max ?? '')}" placeholder="Any"/></div>
            </div>
            <div class="g c2">
              <div><label>Cannot be more than field (incl. steps above)</label><select id="ck-maxf">${refOptions(rules.validation.maxFromField || '', 'No limit')}</select></div>
              <div style="display:flex;align-items:flex-end;padding-bottom:6px">
                <label style="margin:0;font-weight:500"><input type="checkbox" id="ck-noneg" ${rules.validation.noNegative ? 'checked' : ''}/> Block minus numbers</label>
              </div>
            </div>
            <div><label>Plain-English error message if wrong</label><input id="ck-err" value="${esc(rules.validation.errorMessage || '')}" placeholder="e.g., Good qty cannot be more than issued qty"/></div>
            <div><label>Small helper hint shown under the box</label><input id="ck-help" value="${esc(rules.helperText || '')}" placeholder="e.g., Weigh on floor scale before typing"/></div>
          </div>` : ''}

        ${view === 'vis' ? `
          <div class="rule-box">
            <b>Show "${esc(fld.label)}" only when:</b>
            <div class="g c3">
              <select id="vs-f">${refOptions(visTriple.field, 'Always show')}</select>
              <select id="vs-op">${COMPARE_OPS.map((o) => `<option value="${o.v}" ${visTriple.op === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>
              <input id="vs-val" value="${esc(visTriple.val)}" placeholder="e.g., Fail"/>
            </div>
          </div>` : ''}

        ${view === 'approval' ? `
          <div class="rule-box">
            <div class="between">
              <b>Quick presets:</b>
              <div class="row" style="gap:6px">
                <button type="button" class="pill-btn" id="ap-pre-50k">+ Over 50,000 → Owner</button>
                <button type="button" class="pill-btn" id="ap-pre-10">+ Over 10 → Owner</button>
                <button type="button" class="btn sm p" id="tr-add">+ Custom</button>
              </div>
            </div>
            ${rules.triggers.length ? rules.triggers.map((tr, idx) => {
              const t3 = exprToTriple(tr.when);
              return `<div class="trig-row">
                <div class="between"><b class="sm">Rule #${idx + 1}</b><button type="button" class="btn sm d" data-trdel="${idx}">Remove</button></div>
                <div class="g c3">
                  <select data-trf="${idx}"><option value="${esc(fld.key)}" ${!t3.field || t3.field === fld.key ? 'selected' : ''}>This field</option>${otherRefs.map((r) => `<option value="${esc(r.ref)}" ${t3.field === r.ref ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}</select>
                  <select data-trop="${idx}">${COMPARE_OPS.map((o) => `<option value="${o.v}" ${t3.op === o.v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>
                  <input data-trval="${idx}" value="${esc(t3.val)}" placeholder="value"/>
                </div>
                <div class="g c2">
                  <select data-tract="${idx}">
                    <option value="REQUIRE_APPROVAL" ${tr.action === 'REQUIRE_APPROVAL' ? 'selected' : ''}>Pause &amp; ask approval</option>
                    <option value="SHOW_WARNING" ${tr.action === 'SHOW_WARNING' ? 'selected' : ''}>Show warning only</option>
                    <option value="SEND_ALERT" ${tr.action === 'SEND_ALERT' ? 'selected' : ''}>Send alert note</option>
                  </select>
                  <select data-trrole="${idx}" ${tr.action !== 'REQUIRE_APPROVAL' ? 'disabled' : ''}>
                    ${ROLES.map((r) => `<option value="${esc(r)}" ${(tr.approverRole || 'TENANT_OWNER') === r ? 'selected' : ''}>Ask: ${esc(r === 'TENANT_OWNER' ? 'Owner' : r)}</option>`).join('')}
                  </select>
                </div>
                <input data-trmsg="${idx}" value="${esc(tr.message || '')}" placeholder="Message shown (e.g., High value — Owner approval needed)"/>
              </div>`;
            }).join('') : '<p class="sm mu">Tap a preset above or <b>+ Custom</b> to add a warning or approval pause.</p>'}
          </div>` : ''}

        ${view === 'roles' ? `
          <div class="rule-box">
            <b>Who can see or edit "${esc(fld.label)}"?</b>
            <table>
              <tbody>
                ${ROLES.map((r) => {
                  const cur = rules.roleAccess[r] || 'EDIT';
                  return `<tr><td>${esc(r === 'TENANT_OWNER' ? 'Owner (always visible)' : r)}</td><td>
                    <select data-roleacc="${esc(r)}">
                      <option value="EDIT" ${cur === 'EDIT' ? 'selected' : ''}>Can edit</option>
                      <option value="VIEW" ${cur === 'VIEW' ? 'selected' : ''}>View only</option>
                      ${r !== 'TENANT_OWNER' ? `<option value="HIDDEN" ${cur === 'HIDDEN' ? 'selected' : ''}>Hidden</option>` : ''}
                    </select>
                  </td></tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>` : ''}

        <div class="between" style="border-top:1px solid var(--line);padding-top:12px">
          <button class="btn" id="fr-clear">Clear all</button>
          <div class="row">
            <button class="btn" id="fr-cancel">Cancel</button>
            <button class="btn p" id="fr-save">${view === 'home' ? 'Save & close' : 'Done with this rule'}</button>
          </div>
        </div>
      </div>`;

    bg.querySelector('#fr-close').onclick = close;
    bg.querySelector('#fr-cancel').onclick = close;
    const backBtn = bg.querySelector('#fr-back');
    if (backBtn) backBtn.onclick = () => { flushSubView(); view = 'home'; render(); };

    if (view === 'home') {
      bg.querySelectorAll('[data-go]').forEach((b) => { b.onclick = () => { view = b.dataset.go; render(); }; });
      bg.querySelector('#sw-calc').onchange = (e) => { rules.showCalculation.onScreen = e.target.checked; };
      bg.querySelector('#sw-pdf').onchange = (e) => { rules.printOnPdf = e.target.checked; };
      bg.querySelector('#sw-cf').onchange = (e) => { rules.carryForward = e.target.checked; };
      bg.querySelector('#sw-rpt').onchange = (e) => { rules.includeInReports = e.target.checked; };
    } else if (view === 'math') {
      bg.querySelectorAll('[data-pre]').forEach((b) => { b.onclick = () => applyPreset(b.dataset.pre); });
      bg.querySelector('#fm-clear-btn').onclick = () => { fParts = { a: '', op1: '*', b: '', op2: '', c: '' }; rules.formula = null; render(); };
      bg.querySelectorAll('#fm-a, #fm-b, #fm-c, #fm-op1, #fm-op2, #fm-fmt').forEach((el) => { el.onchange = () => { flushSubView(); render(); }; });
      bg.querySelectorAll('[data-pill]').forEach((pb) => {
        pb.onclick = () => {
          flushSubView();
          if (!fParts.a) fParts.a = pb.dataset.pill;
          else if (!fParts.b) fParts.b = pb.dataset.pill;
          else fParts.c = pb.dataset.pill;
          rules.formula = buildFormulaFromParts();
          render();
        };
      });
    } else if (view === 'lookup') {
      bg.querySelector('#lk-src').onchange = () => { flushSubView(); render(); };
    } else if (view === 'approval') {
      bg.querySelector('#ap-pre-50k').onclick = () => { flushSubView(); rules.triggers.push({ when: { '>': [{ var: fld.key }, 50000] }, action: 'REQUIRE_APPROVAL', approverRole: 'TENANT_OWNER', message: `Over 50,000 — Owner approval needed` }); render(); };
      bg.querySelector('#ap-pre-10').onclick = () => { flushSubView(); rules.triggers.push({ when: { '>': [{ var: fld.key }, 10] }, action: 'REQUIRE_APPROVAL', approverRole: 'TENANT_OWNER', message: `Over 10 — Owner approval needed` }); render(); };
      bg.querySelector('#tr-add').onclick = () => { flushSubView(); rules.triggers.push({ when: { '>': [{ var: fld.key }, 0] }, action: 'SHOW_WARNING', message: '' }); render(); };
      bg.querySelectorAll('[data-trdel]').forEach((b) => { b.onclick = () => { flushSubView(); rules.triggers.splice(+b.dataset.trdel, 1); render(); }; });
      bg.querySelectorAll('[data-tract]').forEach((sel) => { sel.onchange = () => { flushSubView(); render(); }; });
    }

    bg.querySelector('#fr-clear').onclick = () => {
      onSave(undefined);
      toast(`Cleared all rules for "${fld.label}".`);
      close();
    };
    bg.querySelector('#fr-save').onclick = () => {
      flushSubView();
      if (view !== 'home') { view = 'home'; render(); return; }
      onSave(rules);
      toast(`Saved smart rules for "${fld.label}".`);
      close();
    };
  };

  render();
}
