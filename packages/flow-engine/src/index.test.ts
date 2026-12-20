import test from 'node:test';
import assert from 'node:assert/strict';
import { PostingTrigger } from '../../shared-types/src/index.ts';
import { evaluateExpr, validateFlowGraph, simulateFlowPath } from './index.ts';
import type { FlowGraph } from './index.ts';

const hybridFlow: FlowGraph = {
  schemaVersion: 2,
  docType: 'PRODUCTION_ROUTING',
  entryNodeId: 'issue',
  nodes: [
    { id: 'issue', type: 'DOCUMENT', label: 'Issue Steel', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.ISSUE_MATERIAL_TO_WIP, customFields: ['machine_id'] },
    { id: 'chk', type: 'CONDITION', label: 'Outsource?', expr: { '==': [{ var: 'order.outsource' }, true] } },
    { id: 'app', type: 'APPROVAL', label: 'Manager Approval', roleRef: 'plant_manager' },
    { id: 'jw_out', type: 'OUTSIDE_OPERATION', label: 'Powder Coating', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.ISSUE_TO_JOB_WORKER },
    { id: 'jw_in', type: 'OUTSIDE_OPERATION_RETURN', label: 'Receive Coated', qrPolicy: 'MANDATORY_SCAN_AND_QTY', postingTrigger: PostingTrigger.RECEIVE_FROM_JOB_WORKER },
    { id: 'fg', type: 'DOCUMENT', label: 'Pack FG', qrPolicy: 'PRINT_NEW_LABELS', postingTrigger: PostingTrigger.RECORD_OUTPUT_FG },
  ],
  edges: [
    { from: 'issue', to: 'chk' },
    { from: 'chk', to: 'app', branch: 'TRUE' },
    { from: 'chk', to: 'fg', branch: 'FALSE' },
    { from: 'app', to: 'jw_out' },
    { from: 'jw_out', to: 'jw_in' },
    { from: 'jw_in', to: 'fg' },
  ],
};

test('evaluateExpr handles nested JSON Logic safely without eval()', () => {
  assert.equal(evaluateExpr({ '>': [{ var: 'doc.taxableTotal' }, 500000] }, { doc: { taxableTotal: 525000 } }), true);
  assert.equal(evaluateExpr({ and: [{ '==': [{ var: 'a' }, 1] }, { '!': [{ var: 'b' }] }] }, { a: 1, b: false }), true);
});

test('validates hybrid in-house + outside flow and auto-routes orphan approver to TENANT_OWNER', () => {
  const res = validateFlowGraph(hybridFlow, { activeRoles: new Set(['store_keeper']) });
  assert.equal(res.valid, true);
  assert.equal(res.resolvedApprovers['app'], 'TENANT_OWNER');
});

test('hard-blocks deleting a field required by a saved report (Q19)', () => {
  const broken = structuredClone(hybridFlow);
  broken.nodes[0]!.customFields = [];
  const res = validateFlowGraph(broken, {
    previousFields: ['machine_id'],
    savedReports: [{ reportName: 'Wastage by machine', requiredFields: ['machine_id'] }],
  });
  assert.equal(res.valid, false);
  assert.ok(res.issues.some((i) => i.code === 'REPORT_FIELD_DEPENDENCY_BLOCK'));
});

test('blocks disabling QR on stock-moving step and blocks unbalanced job work', () => {
  const bad = structuredClone(hybridFlow);
  bad.nodes[0]!.qrPolicy = 'NONE';
  bad.nodes = bad.nodes.filter((n) => n.id !== 'jw_in');
  bad.edges = bad.edges.filter((e) => e.from !== 'jw_in' && e.to !== 'jw_in');
  const res = validateFlowGraph(bad);
  assert.equal(res.valid, false);
  assert.ok(res.issues.some((i) => i.code === 'QR_VERIFICATION_REQUIRED'));
  assert.ok(res.issues.some((i) => i.code === 'UNBALANCED_JOB_WORK'));
});

test('sandbox dry-run simulates both in-house and outsourced branches accurately', () => {
  const outSim = simulateFlowPath(hybridFlow, { order: { outsource: true } });
  assert.deepEqual(outSim.visitedNodeIds, ['issue', 'chk', 'app', 'jw_out', 'jw_in', 'fg']);
  assert.ok(outSim.postingTriggers.includes(PostingTrigger.ISSUE_TO_JOB_WORKER));

  const inSim = simulateFlowPath(hybridFlow, { order: { outsource: false } });
  assert.deepEqual(inSim.visitedNodeIds, ['issue', 'chk', 'fg']);
});
