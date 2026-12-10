import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject } from '../types/flowlab.ts';
import { exportOdooRoutingCsv, exportSapRoutingCsv } from './erp-connector.ts';

const sampleProject = {
  id: 'p1',
  name: 'Pump Line',
  partNumber: 'PMP-100',
  stations: [{ id: 's1', code: 'ST-01', name: 'Base Assembly', operators: 1 }],
  tasks: [{ id: 't1', code: 'OP-010', name: 'Fit gasket', duration: 30, predecessors: [], assignedStationId: 's1', category: 'VA' }],
} as unknown as FlowProject;

test('exportOdooRoutingCsv formats sequence and minutes for Odoo mrp.routing.workcenter', () => {
  const csv = exportOdooRoutingCsv(sampleProject);
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^sequence,name,workcenter_id\/name/);
  assert.equal(lines[1], '10,OP-010 Fit gasket,ST-01 - Base Assembly,manual,0.5,VA');
});

test('exportSapRoutingCsv formats CA01 operation numbers and seconds', () => {
  const csv = exportSapRoutingCsv(sampleProject);
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], 'PMP-100,0010,ST-01,Fit gasket,1,30,S');
});
