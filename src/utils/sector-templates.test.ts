import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTOR_SPECS, bottleneckOf, buildSectorProject, demandOf, findSector, projectForSector, sectorTemplates } from './sector-templates.ts';
import { validateProject } from './project-validation.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { DEFAULT_SELLING_PRICE, emptyProject } from './project-defaults.ts';

const NOW = '2026-12-09T09:00:00.000Z';

const built = () => SECTOR_SPECS.map((spec) => ({ spec, project: buildSectorProject(spec, { now: NOW }) }));

test('every sector template builds a project the runtime accepts', () => {
  assert.equal(SECTOR_SPECS.length, 15);
  for (const { spec, project } of built()) {
    const result = validateProject(project);
    assert.deepEqual(result.issues, [], spec.id);
    assert.equal(project.tasks.length > 0, true, spec.id);
    assert.equal(project.stations.length > 0, true, spec.id);
    for (const task of project.tasks) {
      assert.ok(task.duration > 0, `${spec.id} ${task.code} has no time`);
      assert.ok(task.assignedStationId, `${spec.id} ${task.code} is not on a station`);
      assert.ok(project.stations.some((station) => station.id === task.assignedStationId), `${spec.id} ${task.code} points at a missing station`);
    }
  }
});

test('every sector template evaluates to a valid line: the bottleneck fits its own takt', () => {
  for (const { spec, project } of built()) {
    const metrics = calculateLineMetrics(project.stations, project.tasks, project.operatingParams);
    assert.equal(metrics.assessment.status, 'valid', `${spec.id}: ${metrics.assessment.reasons.map((reason) => reason.message).join(' | ')}`);
    assert.ok(metrics.taktTimeSeconds > 0, spec.id);
    assert.ok(metrics.bottleneckCycleTime <= metrics.taktTimeSeconds, spec.id);
    assert.ok(metrics.taktTimeSeconds >= metrics.targetCycleTimeSeconds, spec.id);
  }
});

test('the demand on a template is the rate its own bottleneck holds, not a placeholder', () => {
  for (const { spec, project } of built()) {
    assert.equal(project.operatingParams.demandUnitsPerPeriod, demandOf(spec), spec.id);
    assert.ok(Number.isSafeInteger(project.operatingParams.demandUnitsPerPeriod), spec.id);
    assert.equal(project.operatingParams.demandUnitsPerPeriod % 10, 0, spec.id);
    // The demand it claims fits inside what the slowest station can actually make in a shift.
    const perShift = project.operatingParams.shiftsPerDay * (project.operatingParams.hoursPerShift * 3600 - project.operatingParams.plannedDowntimeMinutesPerShift * 60);
    assert.ok(perShift / bottleneckOf(spec) > project.operatingParams.demandUnitsPerPeriod, spec.id);
  }
});

test('a loaded template stays fully editable: nothing is pinned, zoned or locked', () => {
  for (const { spec, project } of built()) {
    for (const task of project.tasks) {
      assert.equal(task.fixedStation ?? false, false, `${spec.id} ${task.code} is pinned`);
      assert.equal(task.zoneId ?? null, null, `${spec.id} ${task.code} is zoned`);
      assert.deepEqual(task.apartFrom ?? [], [], `${spec.id} ${task.code} is apart-from`);
      assert.equal(task.kind ?? 'manual', 'manual', `${spec.id} ${task.code} is a machine cell`);
    }
    for (const station of project.stations) {
      assert.equal(station.fixed ?? false, false, `${spec.id} ${station.code} is a fixed machine cell`);
      assert.ok(station.operatorCount >= 1, `${spec.id} ${station.code} has no operators`);
    }
    // Editable also means the numbers the user will retype are present, not blank.
    assert.ok(project.partNumber.length > 0, spec.id);
    assert.ok(project.plantLocation.length > 0, spec.id);
    assert.ok(project.costing && project.costing.labourRatePerHour > 0, spec.id);
  }
});

test('operation names are the Arabic the plant says, codes stay Latin', () => {
  const arabic = /[\u0600-\u06FF]/;
  for (const { spec, project } of built()) {
    assert.ok(arabic.test(project.name), `${spec.id} line name`);
    for (const station of project.stations) {
      assert.ok(arabic.test(station.name), `${spec.id} ${station.code} name`);
      assert.match(station.code, /^ST-\d{2}$/, spec.id);
    }
    for (const task of project.tasks) {
      assert.ok(arabic.test(task.name), `${spec.id} ${task.code} name`);
      assert.match(task.code, /^OP-\d{3}$/, spec.id);
      assert.ok(['VA', 'NVAR', 'NVA'].includes(task.category), `${spec.id} ${task.code} category`);
    }
    // Every line carries some waste the user can see and attack, but the work stays mostly value-add.
    assert.ok(project.tasks.some((task) => task.category !== 'VA'), `${spec.id} shows no waste at all`);
  }
});

test('each template can price a lost piece: a selling price above the material', () => {
  for (const { spec, project } of built()) {
    const costing = project.costing!;
    assert.ok(costing.pricePerUnit !== undefined && costing.pricePerUnit > 0, `${spec.id} has no selling price`);
    assert.ok(costing.materialPerUnit >= 0, spec.id);
    assert.ok(costing.pricePerUnit! > costing.materialPerUnit, `${spec.id} would lose money on every good piece`);
    assert.equal(costing.currency, 'EGP', spec.id);
  }
});

test('no workers are invented for a customer factory', () => {
  for (const { spec, project } of built()) {
    assert.deepEqual(project.workers, [], spec.id);
    assert.deepEqual(project.stationWorkers, {}, spec.id);
    assert.ok((project.skillLevels ?? []).length > 0, `${spec.id} lost the skill levels`);
  }
});

test('the general blank template is one station and one task, and it evaluates', () => {
  const blank = emptyProject('خط جديد');
  assert.equal(blank.stations.length, 1);
  assert.equal(blank.tasks.length, 1);
  assert.deepEqual(validateProject(blank).issues, []);
  const metrics = calculateLineMetrics(blank.stations, blank.tasks, blank.operatingParams);
  assert.equal(metrics.assessment.status, 'valid');
  // Doctrine moved at the user's request: a blank line now carries the seeded selling price, and it
  // must be marked as an assumption so no screen presents it as a price the plant gave.
  assert.equal(blank.costing?.pricePerUnit, DEFAULT_SELLING_PRICE);
  assert.equal(blank.costing?.priceIsDefault, true, 'the seeded price is an assumption, not a claimed price');
});

test('the picker lists fifteen sectors and resolves them by id', () => {
  assert.equal(sectorTemplates.length, 15);
  const ids = sectorTemplates.map((template) => template.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate sector ids');
  const appliances = findSector('home-appliances');
  assert.ok(appliances);
  assert.equal(appliances!.nameAr, 'أجهزة منزلية');
  const project = projectForSector('home-appliances', NOW);
  assert.ok(project);
  assert.equal(project!.tasks.length, appliances!.build({ now: NOW }).tasks.length);
  assert.equal(projectForSector('no-such-sector'), null);
  assert.equal(projectForSector(null), null);
});

test('building the same template twice gives the same line, not a shifting one', () => {
  for (const { spec } of built()) {
    const first = buildSectorProject(spec, { now: NOW, id: 'fixed' });
    const second = buildSectorProject(spec, { now: NOW, id: 'fixed' });
    assert.deepEqual(second, first, spec.id);
  }
});
