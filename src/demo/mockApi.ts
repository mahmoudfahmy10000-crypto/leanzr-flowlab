/**
 * Demo API: the same interface as the server, backed by this device only.
 * It exists so the product can be opened from a link with no server and still
 * behave honestly: same validation, same revision history, same refusals.
 */
import type { ProjectMeta, RevisionEntry, SessionUser, StudyElementPayload, StudyPayload } from '../api.ts';
import { ApiRequestError } from '../api-error.ts';
import type { FlowProject } from '../types/flowlab.ts';
import { starterProject } from '../utils/project-defaults.ts';
import { studyStandardTime } from '../../shared/study-math.mjs';

const KEY = 'leanzr_demo_v2';
const USER: SessionUser = { id: 'demo-user', email: 'demo@leanzr.app', name: 'نسخة تجريبية', locale: 'ar', mustChangePassword: false };
const ORG = { id: 'demo-org', name: 'مصنع تجريبي', role: 'owner' as const };

interface DemoProject { meta: ProjectMeta; data: FlowProject; revisions: RevisionEntry[] }
interface DemoState { projects: DemoProject[]; studies: StudyPayload[] }

const now = () => new Date().toISOString();
const uid = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

function seed(): DemoState {
  const data = starterProject();
  const projectId = 'demo-line';
  const meta: ProjectMeta = {
    id: projectId, name: data.name, partNumber: data.partNumber, plantLocation: data.plantLocation,
    revision: 1, archived: false, createdAt: now(), updatedAt: now(), updatedBy: USER.id, createdBy: USER.id,
    updatedByName: 'نسخة تجريبية', createdByName: 'نسخة تجريبية', access: 'write', shares: [],
  };
  const studyId = 'demo-study';
  return {
    projects: [{
      meta,
      data: { ...data, id: projectId },
      revisions: [{ revision: 1, note: 'created', createdAt: now(), createdByName: 'نسخة تجريبية' }],
    }],
    studies: [{
      id: studyId, projectId, name: 'دراسة وقت - لحام', notes: '', status: 'draft',
      createdAt: now(), updatedAt: now(),
      elements: [
        { id: 'e1', name: 'لحام النقاط', taskId: 't-3', rating: 100, allowance: 12, frequency: 1, cycles: [64.2, 66.1, 65.4, 63.8, 65.9, 64.7] },
        { id: 'e2', name: 'لحام كامل', taskId: 't-4', rating: 95, allowance: 12, frequency: 1, cycles: [56.4, 54.8, 55.9, 55.1] },
      ],
    }],
  };
}

function load(): DemoState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DemoState;
  } catch { /* fall through to a fresh demo */ }
  const fresh = seed();
  save(fresh);
  return fresh;
}

function save(state: DemoState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* the screen still holds it */ }
}

function find(state: DemoState, projectId: string): DemoProject {
  const project = state.projects.find((entry) => entry.meta.id === projectId);
  if (!project) throw new ApiRequestError(404, 'project_not_found', 'project_not_found', null);
  return project;
}

const delay = <T>(value: T): Promise<T> => Promise.resolve(value);

/** Whole-device backup: everything this browser holds, as one JSON document. */
export function exportBackup(): string {
  const state = load();
  return JSON.stringify({ app: 'leanzr-flowlab', version: 2, exportedAt: now(), projects: state.projects, studies: state.studies }, null, 2);
}

/** Restore a backup file. Refuses anything that is not a whole, valid backup. */
export function importBackup(raw: string): { projects: number } {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new ApiRequestError(400, 'backup_not_json', 'backup_not_json', null); }
  const body = parsed as { app?: string; projects?: unknown };
  if (!body || body.app !== 'leanzr-flowlab' || !Array.isArray(body.projects)) {
    throw new ApiRequestError(400, 'backup_not_recognised', 'backup_not_recognised', null);
  }
  const projects = (body.projects as DemoProject[]).filter((entry) => entry && entry.meta && entry.meta.id && entry.data);
  if (!projects.length) throw new ApiRequestError(400, 'backup_empty', 'backup_empty', null);
  const studies = Array.isArray((body as { studies?: unknown }).studies) ? (body as { studies: StudyPayload[] }).studies : [];
  save({ projects, studies });
  return { projects: projects.length };
}

/** Named element templates in the single-user build, kept for the life of the tab. */
const demoTemplates: Array<{ id: string; operation_name: string; entries: Array<{ name: string; typicalSeconds: number }>; saved_at: string }> = [];

export const demoApi = {
  me: () => delay({ user: USER, org: ORG }),
  login: () => delay({ user: USER, org: ORG }),
  register: () => delay({ user: USER, org: ORG }),
  logout: () => delay({ ok: true }),
  forgotPassword: () => delay({ ok: true }),
  resetPassword: () => delay({ ok: true }),
  verifyEmail: () => delay({ ok: true }),
  resendVerification: () => delay({ ok: true, alreadyVerified: true }),
  // The single-user build has no server and no subscription: the screen says so rather than
  // offering a button that cannot charge anyone.
  setMemberRole: () => delay({ userId: '', role: 'engineer' }),
  disableMember: () => delay({ userId: '', disabled: true }),
  enableMember: () => delay({ userId: '', disabled: false }),
  transferOwnership: () => delay({ ownerId: '', previousOwnerId: '' }),
  renameOrg: (name: string) => delay({ id: ORG.id, name }),
  factories: () => delay([{ id: ORG.id, name: ORG.name, role: ORG.role }]),
  share: () => delay({ shared: { userId: '', email: '', access: 'read' } }),
  unshare: () => delay({ ok: true }),
  shares: () => delay([]),
  adminOrgs: () => delay([]),
  adminOrg: () => delay({ org: { id: ORG.id, name: ORG.name, plan: 'pro', subscription_status: 'active', created_at: new Date().toISOString() }, members: [], projects: [] }),
  adminSetOrgPlan: (_id: string, plan: string, subscriptionStatus: string) => delay({ org: { id: ORG.id, name: ORG.name, plan, subscription_status: subscriptionStatus, created_at: new Date().toISOString() } }),
  switchOrg: () => delay({ ok: true, orgId: ORG.id, role: ORG.role }),
  billing: () => delay({
    plan: 'pro', subscriptionStatus: 'active', trialEnds: null, trialDaysLeft: 0, trialExpired: false,
    checkoutAvailable: false, portalAvailable: false,
    limits: { lines: null, members: null }, usage: { lines: 0, members: 1 },
    plans: [
      { id: 'starter' as const, lines: 3, members: 5, configured: false },
      { id: 'pro' as const, lines: null, members: null, configured: false },
    ],
  }),
  checkout: () => delay({ url: '' }),
  billingPortal: () => delay({ url: '' }),
  changePassword: () => delay({ ok: true }),

  org: () => delay({ org: ORG, members: [{ id: USER.id, name: USER.name, email: USER.email, role: 'owner' as const }], role: 'owner' as const }),
  addMember: () => delay({ member: { id: uid(), name: 'زميل', email: 'teammate@factory.test', role: 'engineer' as const }, temporaryPassword: 'DEMO-0000-0000', existingAccount: false }),

  projects: () => {
    const state = load();
    return delay({ projects: state.projects.map((entry) => entry.meta) });
  },
  project: (id: string) => {
    const state = load();
    const project = find(state, id);
    return delay({ project: project.meta, data: project.data });
  },
  createProject: (data: unknown) => {
    const state = load();
    const projectId = uid();
    const payload = { ...(data as FlowProject), id: projectId };
    const meta: ProjectMeta = {
      id: projectId, name: payload.name, partNumber: payload.partNumber, plantLocation: payload.plantLocation,
      revision: 1, archived: false, createdAt: now(), updatedAt: now(), updatedBy: USER.id, createdBy: USER.id,
      updatedByName: USER.name, createdByName: USER.name, access: 'write', shares: [],
    };
    state.projects.push({ meta, data: payload, revisions: [{ revision: 1, note: 'created', createdAt: now(), createdByName: USER.name }] });
    save(state);
    return delay({ project: { id: projectId, revision: 1 }, data: payload });
  },
  saveProject: (id: string, data: unknown, baseRevision: number, note?: string) => {
    const state = load();
    const project = find(state, id);
    if (baseRevision !== project.meta.revision) {
      return Promise.reject(new ApiRequestError(409, 'revision_conflict', 'revision_conflict', {
        current: { revision: project.meta.revision, updatedAt: project.meta.updatedAt, data: project.data },
      }));
    }
    const revision = project.meta.revision + 1;
    const payload = { ...(data as FlowProject), id };
    project.data = payload;
    project.meta = { ...project.meta, revision, updatedAt: now(), name: payload.name };
    project.revisions.unshift({ revision, note: note ?? '', createdAt: now(), createdByName: USER.name });
    save(state);
    return delay({ project: { id, revision, updatedAt: project.meta.updatedAt }, data: payload });
  },
  duplicateProject: (id: string, name: string) => {
    const state = load();
    const source = find(state, id);
    const projectId = uid();
    const meta: ProjectMeta = { ...source.meta, id: projectId, name, revision: 1, createdAt: now(), updatedAt: now() };
    state.projects.push({
      meta, data: { ...source.data, id: projectId, name },
      revisions: [{ revision: 1, note: `copied from ${id}`, createdAt: now(), createdByName: USER.name }],
    });
    save(state);
    return delay({ project: { id: projectId } });
  },
  archiveProject: (id: string) => {
    const state = load();
    state.projects = state.projects.filter((entry) => entry.meta.id !== id);
    save(state);
    return delay({ ok: true });
  },
  revisions: (id: string) => delay({ revisions: find(load(), id).revisions }),
  revision: (id: string, revision: number) => {
    const project = find(load(), id);
    const entry = project.revisions.find((candidate) => candidate.revision === revision);
    if (!entry) return Promise.reject(new ApiRequestError(404, 'revision_not_found', 'revision_not_found', null));
    return delay({ data: project.data, note: entry.note, createdAt: entry.createdAt });
  },
  restoreRevision: (id: string, revision: number) => {
    const state = load();
    const project = find(state, id);
    project.meta = { ...project.meta, revision: project.meta.revision + 1, updatedAt: now() };
    project.revisions.unshift({ revision: project.meta.revision, note: `restored from ${revision}`, createdAt: now(), createdByName: USER.name });
    save(state);
    return delay({ project: { revision: project.meta.revision }, data: project.data });
  },
  studies: (projectId: string) => delay({ studies: load().studies.filter((study) => study.projectId === projectId) }),
  createStudy: (projectId: string, name: string) => {
    const state = load();
    const study: StudyPayload = {
      id: uid(), projectId, name, notes: '', status: 'draft', elements: [], createdAt: now(), updatedAt: now(),
    };
    state.studies.push(study);
    save(state);
    return delay({ study });
  },
  study: (studyId: string) => {
    const study = load().studies.find((entry) => entry.id === studyId);
    if (!study) return Promise.reject(new ApiRequestError(404, 'study_not_found', 'study_not_found', null));
    return delay({ study, computed: studyStandardTime(study.elements) });
  },
  saveStudy: (studyId: string, input: { name?: string; notes?: string; elements: StudyElementPayload[]; status?: string }) => {
    const state = load();
    const study = state.studies.find((entry) => entry.id === studyId);
    if (!study) return Promise.reject(new ApiRequestError(404, 'study_not_found', 'study_not_found', null));
    study.elements = input.elements;
    study.name = input.name ?? study.name;
    study.notes = input.notes ?? study.notes;
    study.status = input.status ?? study.status;
    study.updatedAt = now();
    save(state);
    return delay({ study, computed: studyStandardTime(study.elements) });
  },
  deleteStudy: (studyId: string) => {
    const state = load();
    state.studies = state.studies.filter((entry) => entry.id !== studyId);
    save(state);
    return delay({ ok: true });
  },
  applyStudy: (studyId: string, mappings: { elementId: string; taskId: string }[]) => {
    const state = load();
    const study = state.studies.find((entry) => entry.id === studyId);
    if (!study) return Promise.reject(new ApiRequestError(404, 'study_not_found', 'study_not_found', null));
    const project = find(state, study.projectId);
    const computed = studyStandardTime(study.elements);
    const applied: { taskId: string; duration: number }[] = [];
    const skipped: { taskId: string; reason: string }[] = [];
    project.data = {
      ...project.data,
      tasks: project.data.tasks.map((task) => {
        const mapping = mappings.find((entry) => entry.taskId === task.id);
        if (!mapping) return task;
        const element = computed.elements.find((entry) => entry.id === mapping.elementId);
        if (!element || !element.complete || !element.perCycleStandardTime) {
          skipped.push({ taskId: task.id, reason: 'element_has_no_observations' });
          return task;
        }
        const duration = Math.round(element.perCycleStandardTime * 100) / 100;
        applied.push({ taskId: task.id, duration });
        return { ...task, duration };
      }),
    };
    if (!applied.length) return Promise.reject(new ApiRequestError(409, 'nothing_to_apply', 'nothing_to_apply', { skipped }));
    project.meta = { ...project.meta, revision: project.meta.revision + 1, updatedAt: now() };
    project.revisions.unshift({ revision: project.meta.revision, note: `standard times from study "${study.name}"`, createdAt: now(), createdByName: USER.name });
    save(state);
    return delay({ project: { revision: project.meta.revision }, data: project.data, applied, skipped });
  },
  elementTemplates: async () => delay({ templates: demoTemplates }),
  saveElementTemplate: async (body: { operationName: string; entries: Array<{ name: string; typicalSeconds: number }> }) => {
    const row = {
      id: `tpl_${demoTemplates.length + 1}`,
      operation_name: body.operationName,
      entries: body.entries,
      saved_at: new Date().toISOString(),
    };
    demoTemplates.unshift(row);
    return delay({ template: { id: row.id, operationName: row.operation_name, entries: row.entries } });
  },
  deleteElementTemplate: async (id: string) => {
    const index = demoTemplates.findIndex((row) => row.id === id);
    if (index >= 0) demoTemplates.splice(index, 1);
    return delay({ deleted: id });
  },
  aiVideoDraft: async (_body: {
    durationSec: number;
    language?: 'ar' | 'en';
    frames: { timestampSec: number; dataUrl: string }[];
  }) => Promise.reject(new ApiRequestError(503, 'ai_not_configured', 'ai_not_configured', null)),
};
