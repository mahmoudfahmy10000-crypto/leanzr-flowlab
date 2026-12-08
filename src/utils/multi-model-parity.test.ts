import test from 'node:test';
import assert from 'node:assert/strict';
import { starterProject } from './project-defaults.ts';
import { evaluateProject, stationPeopleFor } from './evaluate.ts';
import { stationSecondsFor } from '../../shared/multi-model.mjs';

const close = (a: number | null | undefined, b: number | null | undefined, note: string) => {
  assert.ok(typeof a === 'number' && typeof b === 'number', `${note}: expected two numbers, got ${a} and ${b}`);
  assert.ok(Math.abs((a as number) - (b as number)) < 1e-9, `${note}: ${a} !== ${b}`);
};

/**
 * The mix view is the board seen through a mix. With one part number at 100% it must
 * report exactly the station times the board reports, operators and skill factors included.
 */
test('the models view agrees with the board on every station', () => {
  const project = starterProject();
  // Staff a station with two people whose recorded levels are not 1.0, so a version that
  // ignores skill factors would give a different answer.
  const station = project.stations[0];
  const crew = (project.workers ?? []).filter((worker) => worker.stationLevels?.[station.id]).slice(0, 2);
  project.stationWorkers = { ...project.stationWorkers, [station.id]: crew.map((worker) => worker.id) };
  project.models = [{ id: 'm-one', name: 'A-100', mixPercent: 100 }];

  const { metrics, mix } = evaluateProject(project);
  assert.ok(mix, 'the project has a model, so the mix view exists');
  const people = stationPeopleFor(project);
  assert.ok(people[station.id] > 1, 'the station is staffed by more than one people-equivalent');

  for (const calculation of metrics.stationCalculations) {
    const view = mix!.stations.find((entry) => entry.stationId === calculation.station.id);
    assert.ok(view, `the mix view covers ${calculation.station.code}`);
    close(view!.weightedSeconds, calculation.stationCycleTime, `${calculation.station.code} station time`);
    const model = mix!.models[0].stationTimes.find((entry) => entry.stationId === calculation.station.id)!;
    close(model.operators, calculation.stationOperators, `${calculation.station.code} operators`);
  }
  close(mix!.weightedCycle, metrics.bottleneckCycleTime, 'the weighted cycle is the board bottleneck');
});

/** A machine's own time is never divided between the people standing on the station. */
test('the mix path divides manual work by the crew and leaves machine time alone', () => {
  const project = starterProject();
  const station = project.stations[0];
  const crew = (project.workers ?? []).filter((worker) => worker.stationLevels?.[station.id]).slice(0, 2);
  project.stationWorkers = { ...project.stationWorkers, [station.id]: crew.map((worker) => worker.id) };
  project.models = [{ id: 'm-one', name: 'A-100', mixPercent: 100 }];

  const people = stationPeopleFor(project)[station.id];
  const tasks = project.tasks.filter((task) => task.assignedStationId === station.id);
  const manual = tasks.filter((task) => task.kind !== 'machine').reduce((total, task) => total + task.duration, 0);
  const machine = tasks.filter((task) => task.kind === 'machine').reduce((total, task) => total + task.duration, 0);

  const measured = stationSecondsFor(tasks, station, 'm-one', stationPeopleFor(project));
  close(measured.seconds, manual / people + machine, 'station seconds');
  assert.equal(measured.operators, people);
});

/** A per-model time goes through the same division as the shared time. */
test('a part number with its own time still shares the crew', () => {
  const project = starterProject();
  const station = project.stations[0];
  const crew = (project.workers ?? []).filter((worker) => worker.stationLevels?.[station.id]).slice(0, 2);
  project.stationWorkers = { ...project.stationWorkers, [station.id]: crew.map((worker) => worker.id) };
  const slow = project.tasks.find((task) => task.assignedStationId === station.id && task.kind !== 'machine');
  assert.ok(slow, 'the station has a manual task');
  slow!.modelTimes = { 'm-two': slow!.duration * 2 };
  project.models = [
    { id: 'm-one', name: 'A-100', mixPercent: 50 },
    { id: 'm-two', name: 'B-200', mixPercent: 50 },
  ];

  const { metrics, mix } = evaluateProject(project);
  const people = stationPeopleFor(project)[station.id];
  const machine = project.tasks
    .filter((task) => task.assignedStationId === station.id && task.kind === 'machine')
    .reduce((total, task) => total + task.duration, 0);
  const manualForOne = project.tasks
    .filter((task) => task.assignedStationId === station.id && task.kind !== 'machine')
    .reduce((total, task) => total + task.duration, 0);
  const expectedTwo = (manualForOne + slow!.duration) / people + machine;
  const view = mix!.models.find((model) => model.modelId === 'm-two')!;
  const stationTime = view.stationTimes.find((entry) => entry.stationId === station.id)!;
  close(stationTime.seconds, expectedTwo, 'the second model station time');
  // The heavier model must not silently reuse the lighter model's number.
  const board = metrics.stationCalculations.find((entry) => entry.station.id === station.id)!;
  assert.notEqual(stationTime.seconds, board.stationCycleTime);
});
