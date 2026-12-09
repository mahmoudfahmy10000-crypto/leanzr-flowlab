/**
 * LEANZR FlowLab - Task Editor & Creation Modal
 */

import React, { useState, useEffect, useId } from 'react';
import { Task, Workstation, TaskCategory, ErgonomicRating, ProductModel } from '../types/flowlab.ts';
import { CheckCircle, Trash2 } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { validateLineModel } from '../utils/project-validation.ts';
import { useI18n } from '../i18n/index.tsx';

interface TaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  task: Task | null; // null if creating a new task
  stations: Workstation[];
  allTasks: Task[];
  onSaveTask: (task: Task) => boolean | void;
  saveError?: string | null;
  saveDisabled?: boolean;
  onDeleteTask?: (taskId: string) => void;
  models?: ProductModel[];
}

/** Per-model times as numbers. A blank box means "use the shared time", never zero. */
export function modelTimesFor(models: ProductModel[], values: Record<string, string>): Record<string, number> | undefined {
  const entries = models
    .map((model) => [model.id, Number(values[model.id])] as const)
    .filter(([, value]) => Number.isFinite(value) && value > 0);
  return entries.length ? Object.fromEntries(entries) : undefined;
}

export function nextOperationCode(tasks: Task[]): string {
  const codes = new Set(tasks.map((task) => task.code.trim().toUpperCase()));
  let number = 10;
  while (codes.has(`OP-${String(number).padStart(3, '0')}`)) number += 10;
  return `OP-${String(number).padStart(3, '0')}`;
}

/** Keep qualifications and extension metadata that this editor does not expose. */
export function buildTaskCandidate(task: Task | null, fields: Omit<Task, 'id'>, allTasks: Task[]): Task {
  let id = task?.id ?? `task-${crypto.randomUUID()}`;
  while (!task && allTasks.some((existing) => existing.id === id)) id = `task-${crypto.randomUUID()}`;
  return { ...task, ...fields, id };
}

export const TaskModal: React.FC<TaskModalProps> = ({
  isOpen,
  onClose,
  task,
  stations,
  allTasks,
  onSaveTask,
  saveError,
  saveDisabled,
  onDeleteTask,
  models = [],
}) => {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [duration, setDuration] = useState(30);
  const [category, setCategory] = useState<TaskCategory>('VA');
  const [assignedStationId, setAssignedStationId] = useState<string | null>(null);
  const [ergonomics, setErgonomics] = useState<ErgonomicRating>('low');
  const [predecessors, setPredecessors] = useState<string[]>([]);
  const [toolsString, setToolsString] = useState('');
  const [material, setMaterial] = useState('');
  const [kind, setKind] = useState<'manual' | 'machine'>('manual');
  const [fixedStation, setFixedStation] = useState(false);
  const [zoneId, setZoneId] = useState('');
  const [apartString, setApartString] = useState('');
  const [modelTimes, setModelTimes] = useState<Record<string, string>>({});
  // The models this step runs in. Empty means every model, which is how every line was recorded
  // before a step could be routed: a mixed line only needs this when a part skips a step.
  const [runModels, setRunModels] = useState<string[]>(() => (Array.isArray(task?.modelIds) ? [...task.modelIds] : []));
  const [errors, setErrors] = useState<string[]>([]);
  const [submissionFailed, setSubmissionFailed] = useState(false);
  const fieldId = useId();

  useEffect(() => {
    if (!isOpen) return;
    setErrors([]);
    setSubmissionFailed(false);
    if (task) {
      setCode(task.code);
      setName(task.name);
      setDescription(task.description || '');
      setDuration(task.duration);
      setCategory(task.category);
      setAssignedStationId(task.assignedStationId);
      setErgonomics(task.ergonomics);
      setPredecessors(task.predecessors || []);
      setToolsString((task.toolsAndFixtures || []).join(', '));
      setMaterial(typeof task.materialPerUnit === 'number' ? String(task.materialPerUnit) : '');
      setKind(task.kind ?? 'manual');
      setFixedStation(Boolean(task.fixedStation));
      setZoneId(task.zoneId ?? '');
      setApartString((task.apartFrom ?? []).map((id) => allTasks.find((entry) => entry.id === id)?.code ?? id).join(', '));
      setModelTimes(Object.fromEntries(Object.entries(task.modelTimes ?? {}).map(([id, value]) => [id, String(value)])));
      setRunModels(Array.isArray(task.modelIds) ? [...task.modelIds] : []);
    } else {
      // New task defaults
      setCode(nextOperationCode(allTasks));
      setName('');
      setDescription('');
      setDuration(30);
      setCategory('VA');
      setAssignedStationId(stations[0]?.id || null);
      setErgonomics('low');
      setPredecessors([]);
      setToolsString('');
      setMaterial('');
      setKind('manual');
      setFixedStation(false);
      setZoneId('');
      setApartString('');
      setModelTimes({});
    }
  }, [task, allTasks, stations, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors([]);
    setSubmissionFailed(false);

    const tools = toolsString
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    // Apart-from is entered as task codes; an unknown code is a visible error, never a silent drop.
    const apartCodes: string[] = [];
    for (const token of apartString.split(/[,;]/).map((entry) => entry.trim()).filter(Boolean)) {
      const match = allTasks.find((entry) => entry.code.trim().toUpperCase() === token.toUpperCase() && entry.id !== task?.id);
      if (match) apartCodes.push(match.id);
      else setErrors((current) => [...current, t('Apart-from code "{code}" does not match any other task.', { code: token })]);
    }

    const updatedTask = buildTaskCandidate(task, {
      code: task && code === task.code ? task.code : code.trim(),
      name: task && name === task.name ? task.name : name.trim(),
      description: task && description === (task.description || '') ? task.description : description.trim() || undefined,
      duration,
      category,
      assignedStationId: assignedStationId || null,
      ergonomics,
      predecessors,
      toolsAndFixtures: task && toolsString === (task.toolsAndFixtures || []).join(', ')
        ? task.toolsAndFixtures
        : tools.length > 0 ? tools : undefined,
      kind,
      materialPerUnit: material.trim() !== '' && Number.isFinite(Number(material)) && Number(material) > 0
        ? Number(material) : undefined,
      fixedStation: fixedStation || undefined,
      zoneId: zoneId.trim() ? zoneId.trim() : null,
      apartFrom: apartCodes.length ? apartCodes : undefined,
      modelTimes: modelTimesFor(models, modelTimes),
      modelIds: runModels.length > 0 && runModels.length < models.length ? runModels : undefined,
    }, allTasks);

    const candidateTasks = task
      ? allTasks.map((existing) => existing.id === task.id ? updatedTask : existing)
      : [...allTasks, updatedTask];
    const issues = validateLineModel(stations, candidateTasks);
    if (issues.length) {
      setErrors(issues.map((issue) => issue.message));
      return;
    }

    if (onSaveTask(updatedTask) === false) {
      setSubmissionFailed(true);
      return;
    }
    onClose();
  };

  const togglePredecessor = (predId: string) => {
    if (predecessors.includes(predId)) {
      setPredecessors(predecessors.filter((id) => id !== predId));
    } else {
      setPredecessors([...predecessors, predId]);
    }
  };

  // Other tasks available as predecessors (cannot depend on self)
  const candidatePredecessors = allTasks.filter((t) => !task || t.id !== task.id);

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={task ? `${t('Edit Task')}: ${task.code}` : t('Add New Task Element')}>
        {/* Form Body */}
        <form onSubmit={handleSubmit} onChangeCapture={() => { setSubmissionFailed(false); setErrors([]); }} className="p-5 overflow-y-auto space-y-4">
          {submissionFailed && (
            <div role="alert" className="rounded-lg border border-rose-700 bg-rose-950/50 p-3 text-xs text-rose-200">
              <p className="font-semibold">{t('Task was not saved.')}</p>
              <p>{saveError || 'The active project is unchanged. Your draft remains here; correct the problem and try saving again.'}</p>
            </div>
          )}
          {errors.length > 0 && (
            <div role="alert" className="rounded-lg border border-rose-700 bg-rose-950/50 p-3 text-xs text-rose-200">
              <p className="font-semibold">{t('Task was not saved. Correct these issues:')}</p>
              <ul className="mt-1 list-disc pl-4">{errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
            </div>
          )}
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor={`${fieldId}-code`} className="text-xs font-medium text-slate-300 block mb-1">{t('Operation Code')}</label>
              <input
                id={`${fieldId}-code`}
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div className="col-span-2">
              <label htmlFor={`${fieldId}-name`} className="text-xs font-medium text-slate-300 block mb-1">{t('Task Name / Operation')}</label>
              <input
                id={`${fieldId}-name`}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder={t('e.g. Laser weld busbar terminals')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label htmlFor={`${fieldId}-duration`} className="text-xs font-medium text-slate-300 block mb-1">{t('Duration (seconds)')}</label>
              <input
                id={`${fieldId}-duration`}
                type="number"
                step="any"
                min="0"
                value={Number.isNaN(duration) ? '' : duration}
                onChange={(e) => setDuration(e.target.valueAsNumber)}
                required
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-category`} className="text-xs font-medium text-slate-300 block mb-1">{t('Lean Category')}</label>
              <select
                id={`${fieldId}-category`}
                value={category}
                onChange={(e) => setCategory(e.target.value as TaskCategory)}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value="VA">{t('VA (Value-Add)')}</option>
                <option value="NVAR">{t('NVAR (Type 1 Waste)')}</option>
                <option value="NVA">{t('NVA (Type 2 Waste)')}</option>
              </select>
            </div>

            <div>
              <label htmlFor={`${fieldId}-station`} className="text-xs font-medium text-slate-300 block mb-1">{t('Assigned Station')}</label>
              <select
                id={`${fieldId}-station`}
                value={assignedStationId || ''}
                onChange={(e) => setAssignedStationId(e.target.value || null)}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value="">{t('Unassigned Backlog')}</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-ergonomics`} className="text-xs font-medium text-slate-300 block mb-1">{t('Ergonomics Load')}</label>
              <select
                id={`${fieldId}-ergonomics`}
                value={ergonomics}
                onChange={(e) => setErgonomics(e.target.value as ErgonomicRating)}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value="low">{t('Low (Light manual dexterity)')}</option>
                <option value="moderate">{t('Moderate (Standing/moderate torque)')}</option>
                <option value="high">{t('High (Heavy lift / awkward posture)')}</option>
              </select>
            </div>

            <div>
              <label htmlFor={`${fieldId}-tools`} className="text-xs font-medium text-slate-300 block mb-1">{t('Tools & Fixtures')}</label>
              <input
                id={`${fieldId}-tools`}
                type="text"
                value={toolsString}
                onChange={(e) => setToolsString(e.target.value)}
                placeholder={t('e.g. Torque wrench, ESD mat')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-material`} className="text-xs font-medium text-slate-300 block mb-1">{t('Material per piece')}</label>
              <input
                id={`${fieldId}-material`}
                type="number"
                min="0"
                step="0.5"
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                placeholder={t('Units of raw material this step uses for one piece')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-kind`} className="text-xs font-medium text-slate-300 block mb-1">{t('Work type')}</label>
              <select
                id={`${fieldId}-kind`}
                value={kind}
                onChange={(e) => setKind(e.target.value as 'manual' | 'machine')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value="manual">{t('Manual (an operator does it)')}</option>
                <option value="machine">{t('Machine (dwell time, not divided by the crew)')}</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${fieldId}-zone`} className="text-xs font-medium text-slate-300 block mb-1">{t('Zone (same station)')}</label>
              <input
                id={`${fieldId}-zone`}
                type="text"
                value={zoneId}
                onChange={(e) => setZoneId(e.target.value)}
                placeholder={t('e.g. WELD')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
            <div>
              <label htmlFor={`${fieldId}-apart`} className="text-xs font-medium text-slate-300 block mb-1">{t('Must stay apart from (codes)')}</label>
              <input
                id={`${fieldId}-apart`}
                type="text"
                value={apartString}
                onChange={(e) => setApartString(e.target.value)}
                placeholder={t('e.g. OP-020, OP-030')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-300 pt-5">
              <input type="checkbox" checked={fixedStation} onChange={(e) => setFixedStation(e.target.checked)} />{t('Pinned to its station')}</label>
          </div>

          {models.length > 0 && (
            <div>
              <p className="text-xs font-medium text-slate-300 mb-1">{t('Time per part number (blank uses the shared time)')}</p>
              <div className="grid grid-cols-2 gap-3">
                {models.map((model) => (
                  <label key={model.id} className="text-xs text-slate-300">
                    <span className="block mb-1">{model.name} ({model.mixPercent}%)</span>
                    <input
                      type="number" min="0" step="0.1"
                      value={modelTimes[model.id] ?? ''}
                      onChange={(event) => setModelTimes({ ...modelTimes, [model.id]: event.target.value })}
                      placeholder={String(duration)}
                      className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
                    />
                  </label>
                ))}
              </div>
              {models.length > 1 && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-slate-300 mb-1">{t('Runs in')}</p>
                  <div className="flex flex-wrap gap-3">
                    {models.map((model) => {
                      const allIds = models.map((entry) => entry.id);
                      const running = runModels.length === 0 ? allIds : runModels;
                      const checked = running.includes(model.id);
                      return (
                        <label key={model.id} className="flex items-center gap-2 text-xs text-slate-300">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const next = checked ? running.filter((id) => id !== model.id) : [...running, model.id];
                              // A step that runs in no model cannot be built; keep at least one.
                              if (!next.length) return;
                              setRunModels(next.length === allIds.length ? [] : next);
                            }}
                          />
                          {model.name}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    {t("Untick a part number the step never handles. The optimizer then leaves it out of that model's station time.")}
                  </p>
                </div>
              )}
            </div>
          )}

          <div>
            <label htmlFor={`${fieldId}-description`} className="text-xs font-medium text-slate-300 block mb-1">{t('Operation Instructions / Standard Work (SOP)')}</label>
            <textarea
              id={`${fieldId}-description`}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('Detailed step-by-step assembly instructions, quality checks, or Kaizen notes...')}
              className="w-full px-3 py-2 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
            />
          </div>

          {/* Predecessor DAG dependencies */}
          <div>
            <p className="text-xs font-medium text-slate-300 block mb-1.5">
              {t('Sequence predecessors')} ({predecessors.length} {t('selected')})
            </p>
            <div className="border border-slate-800 rounded-lg bg-slate-950/60 p-2 max-h-36 overflow-y-auto space-y-1">
              {candidatePredecessors.length === 0 ? (
                <span className="text-xs text-slate-500">{t('No other tasks available')}</span>
              ) : (
                candidatePredecessors.map((cand) => {
                  const isChecked = predecessors.includes(cand.id);
                  return (
                    <label
                      key={cand.id}
                      className="flex items-center gap-2 p-1.5 rounded hover:bg-slate-800/60 cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => togglePredecessor(cand.id)}
                        className="rounded border-slate-700 text-cyan-500 focus:ring-0"
                      />
                      <span className="font-mono text-cyan-300 font-bold">{cand.code}</span>
                      <span className="text-slate-300 truncate">{cand.name}</span>
                      <span className="font-mono text-slate-500 ml-auto">{cand.duration}s</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-800 flex items-center justify-between">
            {task && onDeleteTask ? (
              <button
                type="button"
                onClick={() => {
                  onDeleteTask(task.id);
                  onClose();
                }}
                className="text-rose-400 hover:text-rose-300 text-xs flex items-center gap-1 p-1.5 rounded hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />{t('Delete Task')}</button>
            ) : (
              <div />
            )}

            {saveDisabled && (
              <p className="text-xs text-amber-300">{t('No connection to the server. Saving is paused until the connection is back.')}</p>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-white"
              >{t('Cancel')}</button>
              <button
                type="submit"
                disabled={saveDisabled}
                className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <CheckCircle className="w-3.5 h-3.5" />{t('Save Task')}</button>
            </div>
          </div>
        </form>
    </Modal>
  );
};
