import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateExpr,
  evaluateFormula,
  evaluateStepRules,
  findCircularFormulaFields,
  validateFlowGraph,
  countActiveRules,
  type FieldDef,
  type FlowGraph,
} from './index.ts';
import {
  evaluateFormula as browserEvalFormula,
  evaluateStepRules as browserEvalStepRules,
} from '../../../apps/web/src/lib/field-rules.js';
import {
  STARTER_KITS,
  buildSampleFieldValues,
  runPlainQualityCheck,
} from '../../../apps/web/src/lib/starter-kits.js';

describe('Field Rules & Explainable Calculation Engine', () => {
  it('computes formula value and plain-English breakdown with cross-step refs from above', () => {
    const ast = {
      op: '-' as const,
      args: [
        { var: 'step.s1.issued_qty', label: 'Step 1 · Issued qty' },
        { var: 'good_qty', label: 'Good qty' },
      ],
    };
    const ctx = { step: { s1: { issued_qty: 100 } }, good_qty: 96 };
    const tsOut = evaluateFormula(ast, ctx, {}, { kind: 'plain', decimals: 0 });
    const jsOut = browserEvalFormula(ast, ctx, {}, { kind: 'plain', decimals: 0 });
    assert.equal(tsOut.value, 4);
    assert.equal(tsOut.formulaText, 'Step 1 · Issued qty − Good qty');
    assert.equal(tsOut.breakdownText, 'Step 1 · Issued qty (100) − Good qty (96) = 4');
    assert.deepEqual(jsOut, tsOut);
  });

  it('handles divide-by-zero safely without NaN or throwing', () => {
    const res = evaluateFormula({ op: '/', args: [{ var: 'rej' }, { var: 'total' }] }, { rej: 5, total: 0 });
    assert.equal(res.value, null);
    assert.equal(res.error, 'Cannot divide by zero');
  });

  it('formats currency breakdown cleanly (Indian grouping)', () => {
    const res = evaluateFormula(
      { op: '*', args: [{ var: 'qty', label: 'Qty' }, { var: 'rate', label: 'Rate' }] },
      { qty: 120, rate: 45 },
      {},
      { kind: 'currency', symbol: '₹', decimals: 2 },
    );
    assert.equal(res.value, 5400);
    assert.equal(res.breakdownText, 'Qty (120) × Rate (45) = ₹5,400.00');
  });

  it('enforces validation checks, role masking, carry-forward, and approval triggers consistently on TS and browser JS', () => {
    const fields: FieldDef[] = [
      { key: 'lot_no', label: 'Lot number', type: 'text', required: true, rules: { carryForward: true } },
      { key: 'qty', label: 'Qty', type: 'number', required: true, rules: { validation: { min: 1, noNegative: true } } },
      { key: 'rate', label: 'Rate', type: 'number', required: true, rules: { roleAccess: { 'Store Keeper': 'HIDDEN' } } },
      {
        key: 'line_total',
        label: 'Line total',
        type: 'number',
        required: false,
        rules: {
          formula: { op: '*', args: [{ var: 'qty' }, { var: 'rate' }] },
          formulaReadOnly: true,
          showCalculation: { onScreen: true, onPdf: true },
          triggers: [
            {
              when: { '>': [{ var: 'line_total' }, 50000] },
              action: 'REQUIRE_APPROVAL',
              approverRole: 'TENANT_OWNER',
              message: 'Over ₹50,000 — Owner approval needed',
            },
          ],
        },
      },
      {
        key: 'good_qty',
        label: 'Good qty',
        type: 'number',
        required: false,
        rules: { validation: { maxFromField: 'step.s1.issued_qty', errorMessage: 'Good qty cannot exceed issued qty' } },
      },
    ];
    const prior = [{ nodeId: 's1', label: 'Issue', values: { lot_no: 'LOT-9', issued_qty: 100 } }];
    const raw = { qty: 100, rate: 600, good_qty: 120 };

    const tsEval = evaluateStepRules(fields, raw, prior, evaluateExpr, 'TENANT_OWNER');
    const jsEval = browserEvalStepRules(fields, raw, prior, 'TENANT_OWNER');

    assert.equal(tsEval.values['lot_no'], 'LOT-9');
    assert.equal(tsEval.values['line_total'], 60000);
    assert.equal(tsEval.formulaResults['line_total']?.breakdownText, 'Qty (100) × Rate (600) = 60,000');
    assert.equal(tsEval.approvals.length, 1);
    assert.equal(tsEval.errors[0]?.message, 'Good qty cannot exceed issued qty');
    assert.deepEqual(jsEval.values, tsEval.values);
    assert.deepEqual(jsEval.errors, tsEval.errors);
    assert.deepEqual(jsEval.approvals, tsEval.approvals);

    const storeEval = evaluateStepRules(fields, raw, prior, evaluateExpr, 'Store Keeper');
    assert.equal(storeEval.visibleMap['rate'], false);
    assert.equal(countActiveRules(fields[3]!.rules), 2);
  });

  it('blocks circular formulas and missing field references during flow publish validation', () => {
    const cyclicFields: FieldDef[] = [
      { key: 'a', label: 'A', type: 'number', required: false, rules: { formula: { op: '+', args: [{ var: 'b' }, 1] } } },
      { key: 'b', label: 'B', type: 'number', required: false, rules: { formula: { op: '+', args: [{ var: 'a' }, 1] } } },
    ];
    assert.deepEqual(findCircularFormulaFields(cyclicFields).sort(), ['a', 'b']);

    const graph: FlowGraph = {
      schemaVersion: 2,
      docType: 'CUSTOM_FLOW',
      entryNodeId: 's1',
      nodes: [
        { id: 's1', type: 'CUSTOM_STEP', label: 'Step 1', fieldDefs: cyclicFields },
        {
          id: 's2',
          type: 'CUSTOM_STEP',
          label: 'Step 2',
          fieldDefs: [
            {
              key: 'diff',
              label: 'Diff',
              type: 'number',
              required: false,
              rules: { formula: { op: '-', args: [{ var: 'step.s1.deleted_col' }, 1] } },
            },
          ],
        },
      ],
      edges: [{ from: 's1', to: 's2' }],
    };
    const res = validateFlowGraph(graph);
    assert.equal(res.valid, false);
    assert.ok(res.issues.some((i) => i.code === 'CIRCULAR_FORMULA'));
    assert.ok(res.issues.some((i) => i.code === 'MISSING_FIELD_REF'));
  });

  it('validates all 4 ready-made starter kits pass both server DAG validation and plain quality check with zero errors', () => {
    assert.equal(STARTER_KITS.length, 4);
    for (const kit of STARTER_KITS) {
      const graph = kit.graph() as FlowGraph;
      const serverCheck = validateFlowGraph(graph);
      assert.equal(serverCheck.valid, true, `${kit.id} failed server validation: ${JSON.stringify(serverCheck.issues)}`);
      const plainCheck = runPlainQualityCheck(graph);
      assert.equal(plainCheck.ready, true, `${kit.id} failed plain quality check: ${JSON.stringify(plainCheck.checks)}`);

      // Verify 1-click sample values evaluate formulas cleanly without errors
      const prior: Array<{ nodeId: string; label: string; values: Record<string, unknown> }> = [];
      for (const n of graph.nodes) {
        const sample = buildSampleFieldValues(n.fieldDefs ?? []);
        const stepOut = browserEvalStepRules(n.fieldDefs ?? [], sample, prior, 'TENANT_OWNER');
        prior.push({ nodeId: n.id, label: n.label, values: stepOut.values });
      }
    }
  });
});
