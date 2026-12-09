/** The engineering studio: the existing engine and views, wrapped in the new shell. */
import React, { useMemo, useState } from 'react';
import type { FactoryCalendar, FlowProject, OperatingParameters, Scenario, ShiftPlanEntry, Task, Workstation } from '../types/flowlab.ts';
import { crewRosterFor, stationPeopleFor } from '../utils/evaluate.ts';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import { validateProject } from '../utils/project-validation.ts';
import { KPIRow } from '../components/KPIRow.tsx';
import { YamazumiChart } from '../components/YamazumiChart.tsx';
import { BalancingBoard } from '../components/BalancingBoard.tsx';
import { PrecedenceGraph } from '../components/PrecedenceGraph.tsx';
import { ScenarioCompare } from '../components/ScenarioCompare.tsx';
import { TaskModal } from '../components/TaskModal.tsx';
import { OperatingParamsModal } from '../components/OperatingParamsModal.tsx';
import { OptimizerModal } from '../components/OptimizerModal.tsx';
import { WorkersPanel } from '../components/WorkersPanel.tsx';
import { AbsencePanel } from '../components/AbsencePanel.tsx';
import { MoneyPanel } from '../components/MoneyPanel.tsx';
import { CapacityPanel } from '../components/CapacityPanel.tsx';
import { MaterialsPanel } from '../components/MaterialsPanel.tsx';
import { ReliabilityPanel } from '../components/ReliabilityPanel.tsx';
import { PerformancePanel } from '../components/PerformancePanel.tsx';
import { StationsPanel } from '../components/StationsPanel.tsx';
import { LayoutPanel } from '../components/LayoutPanel.tsx';
import { ChangeoverPanel } from '../components/ChangeoverPanel.tsx';
import { ImportPanel } from '../components/ImportPanel.tsx';
import { ModelsPanel } from '../components/ModelsPanel.tsx';
import { Banner, buttonClass, ghostButtonClass, LanguageToggle } from '../components/Shell.tsx';
import { useI18n } from '../i18n/index.tsx';
import { createScenarioSnapshot } from '../utils/storage.ts';

type Tab = 'board' | 'stations' | 'layout' | 'changeover' | 'models' | 'schedule' | 'materials' | 'reliability' | 'performance' | 'workers' | 'absence' | 'money' | 'import' | 'precedence' | 'scenarios';

export function StudioWorkspace({
  project, revision, access, saving, saveError, offline, onCommit, onOpenReport, onOpenStudy, onShowHistory, onBack, onSignOut,
}: {
  project: FlowProject;
  revision: number;
  access: 'read' | 'write';
  saving: boolean;
  saveError: string | null;
  offline: boolean;
  onCommit: (candidate: FlowProject, note?: string) => Promise<boolean>;
  onOpenReport: () => void;
  onOpenStudy: () => void;
  onShowHistory: () => void;
  onBack: () => void;
  onSignOut: () => void;
}) {
  const { t, formatNumber } = useI18n();
  const readOnly = access !== 'write';
  const [tab, setTab] = useState<Tab>('board');
  const [paramsOpen, setParamsOpen] = useState(false);
  const [optimizerOpen, setOptimizerOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const metrics = useMemo(
    () => calculateLineMetrics(project.stations, project.tasks, project.operatingParams, stationPeopleFor(project)),
    [project.stations, project.tasks, project.operatingParams],
  );

  const showToast = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3500);
  };

  const commit = async (candidate: FlowProject, note?: string) => {
    const checked = validateProject(candidate);
    if (!checked.valid) {
      showToast(checked.issues.map((issue) => issue.message).join(' '));
      return false;
    }
    const evaluated = calculateLineMetrics(checked.value.stations, checked.value.tasks, checked.value.operatingParams, stationPeopleFor(checked.value));
    if (evaluated.assessment.status === 'invalid') {
      showToast(evaluated.assessment.reasons.map((reason) => reason.message).join(' '));
      return false;
    }
    const applied = await onCommit(checked.value, note);
    if (applied) showToast(t('Saved'));
    return applied;
  };

  const updateStation = (updated: Workstation) => {
    void commit({ ...project, stations: project.stations.map((station) => (station.id === updated.id ? updated : station)) });
  };

  const addStation = () => {
    const codes = new Set(project.stations.map((station) => station.code.trim().toUpperCase()));
    let index = 1;
    while (codes.has(`ST-${String(index).padStart(2, '0')}`)) index += 1;
    const station: Workstation = {
      id: `station-${crypto.randomUUID()}`, code: `ST-${String(index).padStart(2, '0')}`,
      name: `${t('Station')} ${index}`, operatorCount: 1, labourMode: 'fixed',
    };
    void commit({ ...project, stations: [...project.stations, station] });
  };

  const deleteStation = (stationId: string) => {
    if (project.stations.length <= 1) return;
    void commit({
      ...project,
      stations: project.stations.filter((station) => station.id !== stationId),
      tasks: project.tasks.map((task) => (task.assignedStationId === stationId ? { ...task, assignedStationId: null } : task)),
      stationWorkers: Object.fromEntries(Object.entries(project.stationWorkers ?? {}).filter(([id]) => id !== stationId)),
    });
  };

  const moveTask = (taskId: string, stationId: string | null) => {
    void commit({ ...project, tasks: project.tasks.map((task) => (task.id === taskId ? { ...task, assignedStationId: stationId } : task)) });
  };

  const saveTask = (task: Task): boolean => {
    const tasks = project.tasks.some((item) => item.id === task.id)
      ? project.tasks.map((item) => (item.id === task.id ? { ...item, ...task } : item))
      : [...project.tasks, task];
    void commit({ ...project, tasks });
    return true;
  };

  const deleteTask = (taskId: string) => {
    void commit({
      ...project,
      tasks: project.tasks.filter((task) => task.id !== taskId)
        .map((task) => ({ ...task, predecessors: task.predecessors.filter((id) => id !== taskId) })),
    });
  };

  const saveParams = (operatingParams: OperatingParameters): boolean => {
    void commit({ ...project, operatingParams });
    return true;
  };

  // The shift plan and the calendar are the plant's own clock: saved beside the parameters so the
  // engine reads them, and cleared when the plant stops recording them.
  const saveShifts = (shiftPlan: ShiftPlanEntry[], calendar: FactoryCalendar | undefined): boolean => {
    void commit({ ...project, shiftPlan, calendar });
    return true;
  };

  const applyOptimization = (stations: Workstation[], tasks: Task[]): boolean => {
    const evaluated = calculateLineMetrics(stations, tasks, project.operatingParams, stationPeopleFor(project));
    if (evaluated.assessment.status !== 'valid') {
      showToast(evaluated.assessment.reasons.map((reason) => reason.message).join(' '));
      return false;
    }
    void commit({ ...project, stations, tasks });
    return true;
  };

  const createScenario = (name: string, description: string) => {
    const scenario = createScenarioSnapshot(project, name, description);
    void commit({ ...project, scenarios: [...project.scenarios, scenario] }, t('Scenario saved'));
  };

  const activateScenario = (scenario: Scenario) => {
    void commit({
      ...project,
      stations: structuredClone(scenario.stations),
      tasks: structuredClone(scenario.tasks),
      operatingParams: structuredClone(scenario.operatingParams),
      activeScenarioId: scenario.id,
    }, `${t('Scenario activated')}: ${scenario.name}`);
  };

  const deleteScenario = (scenarioId: string) => {
    void commit({
      ...project,
      activeScenarioId: project.activeScenarioId === scenarioId ? undefined : project.activeScenarioId,
      scenarios: project.scenarios.filter((scenario) => scenario.id !== scenarioId),
    });
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: 'board', label: t('Board') },
    { id: 'stations', label: t('Stations') },
    { id: 'layout', label: t('Layout & Blocks') },
    { id: 'changeover', label: t('Changeover') },
    { id: 'models', label: t('Models') },
    { id: 'schedule', label: t('Delivery dates') },
    { id: 'materials', label: t('Materials & kanban') },
    { id: 'reliability', label: t('Quality & breakdowns') },
    { id: 'performance', label: t('Measured performance') },
    { id: 'workers', label: t('Workers') },
    { id: 'absence', label: t('Absence') },
    { id: 'money', label: t('Money') },
    { id: 'import', label: t('Import') },
    { id: 'precedence', label: t('Precedence') },
    { id: 'scenarios', label: t('Scenarios') },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2 px-4 py-2">
          <div className="flex items-center gap-3">
            <button type="button" className={ghostButtonClass} onClick={onBack}>{t('Back')}</button>
            <div>
              <div className="font-semibold">{project.name}</div>
              <div className="text-xs text-slate-400">
                {t('Revision')} {formatNumber(revision, 0)} · {saving ? t('Saving') : t('Saved')}
                {readOnly && <> · {t('Read only access')}</>}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={ghostButtonClass} onClick={() => setParamsOpen(true)}>{t('Operating parameters')}</button>
            {!readOnly && (
              <button type="button" className={ghostButtonClass} onClick={() => setOptimizerOpen(true)}>{t('Optimizer')}</button>
            )}
            <button type="button" className={ghostButtonClass} onClick={onOpenStudy}>{t('Time study')}</button>
            <button type="button" className={buttonClass} onClick={onOpenReport}>{t('Shift report')}</button>
            <button type="button" className={ghostButtonClass} onClick={onShowHistory}>{t('History')}</button>
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-[1600px] gap-1 overflow-x-auto px-4 pb-1 text-sm">
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              aria-current={tab === entry.id}
              className={`whitespace-nowrap rounded-t-lg px-3 py-2 ${
                tab === entry.id ? 'bg-slate-900 font-semibold text-cyan-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              {entry.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-4 px-4 py-4">
        {readOnly && <Banner tone="warn">{t('You can read this line but not change it.')}</Banner>}
        {saveError && <Banner tone="danger">{saveError}</Banner>}

        {tab === 'board' && (
          <div dir="ltr" className="space-y-4">
            <KPIRow metrics={metrics} params={project.operatingParams} onOpenParams={() => setParamsOpen(true)} />
            <YamazumiChart
              metrics={metrics}
              onSelectTask={(task) => setEditingTask(task)}
              onOpenTaskModal={(task) => { setEditingTask(task); setTaskOpen(true); }}
            />
            <BalancingBoard
              stations={project.stations}
              tasks={project.tasks}
              metrics={metrics}
              onUpdateStation={updateStation}
              onAddStation={addStation}
              onDeleteStation={deleteStation}
              onMoveTask={moveTask}
              onEditTask={(task) => { setEditingTask(task); setTaskOpen(true); }}
              onDeleteTask={deleteTask}
              onOpenNewTaskModal={() => { setEditingTask(null); setTaskOpen(true); }}
            />
          </div>
        )}

        {tab === 'stations' && (
          <StationsPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}

        {tab === 'layout' && (
          <LayoutPanel
            project={project}
            taktSeconds={metrics.taktTimeSeconds}
            readOnly={readOnly}
            onChange={(next, note) => { void commit(next, note); }}
          />
        )}

        {tab === 'changeover' && (
          <ChangeoverPanel
            project={project}
            taktSeconds={metrics.taktTimeSeconds}
            lineCycleSeconds={metrics.bottleneckCycleTime}
            readOnly={readOnly}
            onChange={(next, note) => { void commit(next, note); }}
          />
        )}

        {tab === 'import' && (
          <ImportPanel project={project} readOnly={readOnly} onApply={(next, note) => commit(next, note)} />
        )}

        {tab === 'models' && (
          <ModelsPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}

        {tab === 'schedule' && (
          <CapacityPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}
        {tab === 'materials' && (
          <MaterialsPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}
        {tab === 'reliability' && (
          <ReliabilityPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}
        {tab === 'performance' && <PerformancePanel project={project} />}
        {tab === 'workers' && (
          <WorkersPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}

        {tab === 'absence' && (
          <AbsencePanel project={project} readOnly={readOnly} onApply={(next, note) => { void commit(next, note); }} />
        )}

        {tab === 'money' && (
          <MoneyPanel project={project} readOnly={readOnly} onChange={(next) => { void commit(next); }} />
        )}

        {tab === 'precedence' && (
          <div dir="ltr"><PrecedenceGraph
            tasks={project.tasks}
            stations={project.stations}
            onSelectTask={(task) => { setEditingTask(task); setTaskOpen(true); }}
          /></div>
        )}

        {tab === 'scenarios' && (
          <div dir="ltr"><ScenarioCompare
            project={project}
            currentMetrics={metrics}
            onActivateScenario={activateScenario}
            onCreateScenario={createScenario}
            onDeleteScenario={deleteScenario}
          /></div>
        )}
      </div>

      {toast && (
        <div className="fixed bottom-6 end-6 z-50 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-medium shadow-xl">
          {toast}
        </div>
      )}

      <div dir="ltr">
      <OperatingParamsModal
        isOpen={paramsOpen}
        onClose={() => setParamsOpen(false)}
        params={project.operatingParams}
        onSaveParams={saveParams}
        saveError={saveError}
        shiftPlan={project.shiftPlan ?? []}
        calendar={project.calendar}
        onSaveShifts={saveShifts}
      />
      <OptimizerModal
        isOpen={optimizerOpen}
        onClose={() => setOptimizerOpen(false)}
        tasks={project.tasks}
        stations={project.stations}
        params={project.operatingParams}
        currentMetrics={metrics}
        models={project.models ?? []}
        stationPeople={stationPeopleFor(project)}
        roster={crewRosterFor(project)}
        costing={project.costing}
        onApplyOptimization={applyOptimization}
        saveError={saveError}
        onSaveAsScenario={(name, stations, tasks) => {
          const scenario = createScenarioSnapshot({ ...project, stations, tasks }, name, 'Created by the optimizer');
          void commit({ ...project, scenarios: [...project.scenarios, scenario] }, t('Scenario saved'));
          return true;
        }}
      />
      <TaskModal
        isOpen={taskOpen}
        onClose={() => { setTaskOpen(false); setEditingTask(null); }}
        task={editingTask}
        stations={project.stations}
        allTasks={project.tasks}
        models={project.models ?? []}
        onSaveTask={saveTask}
        saveDisabled={offline}
        saveError={saveError}
        onDeleteTask={deleteTask}
      />
      </div>
    </div>
  );
}
