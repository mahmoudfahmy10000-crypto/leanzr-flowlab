import test from 'node:test';
import assert from 'node:assert/strict';
import { starterProject } from './project-defaults.ts';
import { absencePlan, evaluateProject, stationPeopleFor } from './evaluate.ts';
import { calculateLineMetrics } from './engineering-math.ts';

const close = (a: number | null, b: number | null) => {
  assert.ok(a !== null && b !== null, `expected two numbers, got ${a} and ${b}`);
  assert.ok(Math.abs((a as number) - (b as number)) < 1e-9, `${a} !== ${b}`);
};

/** The board and the labour screen must never disagree about the same station. */
test('board metrics and the labour model report the same station cycle', () => {
  const project = starterProject();
  const station = project.stations[0];
  // Two people whose level at this station is recorded: an unknown level is a different test.
  const crew = (project.workers ?? []).filter((worker) => worker.stationLevels?.[station.id]).slice(0, 2);
  project.stationWorkers = { ...project.stationWorkers, [station.id]: crew.map((worker) => worker.id) };

  const { metrics, labour } = evaluateProject(project);
  const engine = metrics.stationCalculations.find((entry) => entry.station.id === station.id)!;
  const view = labour.stations.find((entry) => entry.stationId === station.id)!;

  const expectedPeople = crew.reduce((total, worker) => {
    const level = (project.skillLevels ?? []).find((entry) => entry.id === worker.stationLevels[station.id]);
    return total + 1 / (level as { factor: number }).factor;
  }, 0);
  assert.ok(Math.abs(engine.stationOperators - expectedPeople) < 1e-9, 'the station is staffed by both people');
  assert.equal(engine.totalWorkContent, view.baseTime);
  close(engine.stationCycleTime, view.effectiveCycle);
  // Every station that has people and known levels agrees, not only the one above.
  for (const calculation of metrics.stationCalculations) {
    const labourView = labour.stations.find((entry) => entry.stationId === calculation.station.id);
    if (!labourView || labourView.effectiveCycle === null) continue;
    close(calculation.stationCycleTime, labourView.effectiveCycle);
  }
});

test('an absence rebalance lands on the same cycle the board would compute for the new crew', () => {
  const project = starterProject();
  const station = project.stations[0];
  const crew = (project.workers ?? []).filter((worker) => worker.stationLevels?.[station.id]).slice(0, 2);
  project.stationWorkers = { ...project.stationWorkers, [station.id]: crew.map((worker) => worker.id) };

  const { plan } = absencePlan(project, [crew[0].id]);
  const afterProject = { ...project, stationWorkers: plan.stationWorkers };
  const after = calculateLineMetrics(
    afterProject.stations, afterProject.tasks, afterProject.operatingParams, stationPeopleFor(afterProject),
  );

  for (const view of plan.after.stations) {
    if (view.effectiveCycle === null) continue;
    const calculation = after.stationCalculations.find((entry) => entry.station.id === view.stationId);
    if (!calculation) continue;
    close(calculation.stationCycleTime, view.effectiveCycle);
  }
});

test('an unknown level is never replaced by a guessed factor', () => {
  const project = starterProject();
  const station = project.stations[0];
  const worker = (project.workers ?? [])[0];
  project.stationWorkers = { ...project.stationWorkers, [station.id]: [worker.id] };
  project.workers = (project.workers ?? []).map((entry) => (
    entry.id === worker.id ? { ...entry, stationLevels: { ...entry.stationLevels, [station.id]: null } } : entry
  ));

  assert.equal(stationPeopleFor(project)[station.id], undefined, 'no people-equivalent is invented');
  const { labour } = evaluateProject(project);
  assert.equal(labour.stations.find((entry) => entry.stationId === station.id)!.effectiveCycle, null);
});
