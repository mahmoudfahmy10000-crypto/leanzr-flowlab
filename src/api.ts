/** Typed access to the FlowLab server. Errors carry the code the UI shows. */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  mustChangePassword: boolean;
  /** May look across every factory. Granted by configuration, never by a screen. */
  isSuperAdmin?: boolean;
}
export interface OrgInfo { id: string; name: string; role: OrgRole; sector?: string | null }
export type OrgRole = 'owner' | 'engineer' | 'viewer';
export interface OrgMember { id: string; name: string; email: string; role: OrgRole; disabled_at?: string | null; last_login_at?: string | null }
export interface FactorySummary { id: string; name: string; role: OrgRole }
export interface AdminOrgRow {
  id: string; name: string; plan: string; subscription_status: string; created_at: string;
  members: string; projects: string; last_activity: string | null;
}
export interface AdminOrgDetail {
  org: { id: string; name: string; plan: string; subscription_status: string; created_at: string };
  members: { name: string; email: string; role: OrgRole; disabled_at: string | null }[];
  projects: { id: string; name: string; revision: number; updated_at: string }[];
}
export interface ProjectMeta {
  id: string; name: string; partNumber: string; plantLocation: string; revision: number;
  archived: boolean; createdAt: string; updatedAt: string; updatedBy: string; createdBy: string;
  updatedByName?: string; createdByName?: string; access?: 'read' | 'write'; shared?: boolean;
  shares?: { id: string; name: string; email: string; role: string }[];
}
export interface BillingPlanOffer { id: 'starter' | 'pro'; lines: number | null; members: number | null; configured: boolean }
export interface BillingState {
  plan: string;
  subscriptionStatus: string;
  trialEnds: string | null;
  trialDaysLeft: number;
  trialExpired: boolean;
  checkoutAvailable: boolean;
  portalAvailable: boolean;
  limits: { lines: number | null; members: number | null };
  usage: { lines: number; members: number };
  plans: BillingPlanOffer[];
}
export interface RevisionEntry { revision: number; note: string; createdAt: string; createdByName: string }
export interface VideoMark {
  startSec: number;
  endSec: number;
  cycleIndex: number;
}

export interface StudyElementPayload {
  id: string; name: string; taskId?: string | null; rating: number; allowance: number;
  frequency: number; cycles: number[]; notes?: string;
  /** VA / NVAR / NVA / walk / wait. Absent means the linked task decides. */
  classification?: 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait';
  /** A small JPEG data URL taken during the study, for the printed work instruction. */
  photo?: string;
  /** Optional local video timestamps for jumping back to a recorded cycle. */
  videoMarks?: VideoMark[];
  /** The motions this element was composed from, so a study can calibrate the library. */
  motions?: import('./utils/motion-library.ts').MotionStep[];
}
export interface StudyPayload {
  id: string; projectId: string; name: string; notes: string; status: string;
  elements: StudyElementPayload[]; revision?: number; createdAt: string; updatedAt: string;
}

export { ApiRequestError } from './api-error.ts';

import { ApiRequestError as RequestError } from './api-error.ts';

const baseUrl = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

/** A saved element template as the server returns it: names in order, with the duration each had. */
export interface ElementTemplateRow {
  id: string;
  operation_name: string;
  entries: Array<{ name: string; typicalSeconds: number }>;
  saved_at: string;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      credentials: 'same-origin',
      ...init,
      headers: {
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    // The server is not there. This is a different thing from "the server said no",
    // and the screens say so instead of blaming the password.
    throw new RequestError(0, 'network_unreachable', 'network_unreachable', null);
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = text; }
  }
  if (!response.ok) {
    const body = (payload ?? {}) as { error?: string; message?: string };
    throw new RequestError(response.status, body.error ?? 'request_failed', body.message ?? body.error ?? 'request_failed', payload);
  }
  return payload as T;
}

const post = <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T>(path: string, body: unknown) => request<T>(path, { method: 'PUT', body: JSON.stringify(body) });
const del = <T>(path: string) => request<T>(path, { method: 'DELETE' });

export interface StudyComputedRow {
  id: string; name: string; n: number; observedMean: number | null; normalTime: number | null;
  standardTime: number | null; perCycleStandardTime: number | null; rating: number; allowance: number;
  frequency: number; requiredSamples: number | null; cvPercent: number | null; complete: boolean;
}
export interface StudyComputed {
  elements: StudyComputedRow[];
  measuredCount: number;
  totalCount: number;
  standardTimePerUnit: number | null;
  needsMoreCycles: string[];
}

interface ProjectRow {
  id: string; name: string; part_number: string | null; plant_location: string | null; data: unknown;
  revision: number; archived: boolean; created_by: string | null; updated_by: string | null; updated_at: string;
  access?: 'read' | 'write';
}

/** The server speaks snake_case; the screens speak camelCase. One place converts. */
function toMeta(row: ProjectRow): ProjectMeta {
  return {
    id: row.id, name: row.name, partNumber: row.part_number ?? '', plantLocation: row.plant_location ?? '',
    revision: row.revision, archived: row.archived, createdAt: row.updated_at, updatedAt: row.updated_at,
    createdBy: row.created_by ?? '', updatedBy: row.updated_by ?? '',
    // The server decides this. A missing answer must never turn a viewer into an editor.
    access: row.access ?? 'read',
  };
}

import { studyStandardTime } from '../shared/study-math.mjs';

export const realApi = {
  me: () => request<{ user: SessionUser; org: OrgInfo | null }>('/api/me'),
  login: async (email: string, password: string) => {
    const result = await post<{ user: Omit<SessionUser, 'mustChangePassword'>; mustChangePassword: boolean }>('/api/auth/login', { email, password });
    const user = { ...result.user, mustChangePassword: result.mustChangePassword };
    // The invite form only shows for a factory owner, and the login reply does not say who this
    // is. Asking the session who it belongs to is one request and removes the reload.
    let org: OrgInfo | null = null;
    try {
      const me = await request<{ user: SessionUser & { role?: OrgRole }; org: { id: string; name: string } | null }>('/api/me');
      org = me.org ? { id: me.org.id, name: me.org.name, role: (me.user.role ?? 'viewer') as OrgRole } : null;
    } catch { org = null; }
    return { user, org };
  },
  register: (input: { email: string; name: string; password: string; orgName: string; sector?: string | null }) =>
    post<{ user: SessionUser; org: OrgInfo }>('/api/auth/register', input),
  logout: () => post<{ ok: boolean }>('/api/auth/logout'),
  changePassword: (currentPassword: string, newPassword: string) =>
    post<{ ok: boolean }>('/api/auth/change-password', { currentPassword, newPassword }),
  /** Sends a reset link. The server answers 503 when it has no way to send mail. */
  forgotPassword: (email: string) => post<{ ok: boolean }>('/api/auth/forgot-password', { email }),
  resetPassword: (token: string, password: string) => post<{ ok: boolean }>('/api/auth/reset-password', { token, password }),
  verifyEmail: (token: string) => post<{ ok: boolean }>('/api/auth/verify-email', { token }),
  resendVerification: () => post<{ ok: boolean; alreadyVerified?: boolean }>('/api/auth/resend-verification'),

  /** What this factory is paying for, how much of it it uses, and whether it can pay at all. */
  billing: () => request<BillingState>('/api/billing'),
  checkout: (plan: 'starter' | 'pro') => post<{ url: string }>('/api/billing/checkout', { plan }),
  billingPortal: () => post<{ url: string }>('/api/billing/portal'),

  /** The organisation the session belongs to, with the caller's role in it. */
  org: async () => {
    const me = await request<{ user: SessionUser & { role?: OrgRole }; org: { id: string; name: string; plan: string } | null }>('/api/me');
    const role = ((me.user as { role?: OrgRole }).role ?? 'viewer') as OrgRole;
    const members = await request<{ users: { id: string; name: string; email: string; role: OrgRole }[] }>('/api/users');
    return {
      org: { id: me.org?.id ?? '', name: me.org?.name ?? '', role } as OrgInfo,
      members: members.users as OrgMember[],
      role,
    };
  },
  addMember: async (input: { email: string; name: string; role: OrgRole }) => {
    const result = await post<{ user: OrgMember; temporaryPassword: string | null; existingAccount: boolean }>('/api/users/invite', input);
    // An address that already has an account keeps its own password and simply joins.
    return { member: result.user, temporaryPassword: result.temporaryPassword, existingAccount: result.existingAccount };
  },
  setMemberRole: (userId: string, role: 'engineer' | 'viewer') => request<{ userId: string; role: string }>(`/api/users/${userId}`, { method: 'PATCH', body: JSON.stringify({ role }) }),
  disableMember: (userId: string) => post<{ userId: string; disabled: boolean }>(`/api/users/${userId}/disable`, {}),
  enableMember: (userId: string) => post<{ userId: string; disabled: boolean }>(`/api/users/${userId}/enable`, {}),
  transferOwnership: (userId: string) => post<{ ownerId: string; previousOwnerId: string }>(`/api/users/${userId}/transfer-ownership`, {}),
  renameOrg: (name: string) => request<{ id: string; name: string }>('/api/org', { method: 'PATCH', body: JSON.stringify({ name }) }),
  factories: async () => (await request<{ orgs: FactorySummary[] }>('/api/me/orgs')).orgs,
  adminOrgs: async () => (await request<{ orgs: AdminOrgRow[] }>('/api/admin/orgs')).orgs,
  adminOrg: (id: string) => request<AdminOrgDetail>(`/api/admin/orgs/${id}`),
  adminSetOrgPlan: (id: string, plan: string, subscriptionStatus: string) => request<{ org: AdminOrgDetail['org'] }>(`/api/admin/orgs/${id}/plan`, { method: 'PATCH', body: JSON.stringify({ plan, subscriptionStatus }) }),
  switchOrg: (orgId: string) => post<{ ok: boolean; orgId: string; role: OrgRole }>('/api/auth/switch-org', { orgId }),

  projects: async () => {
    const result = await request<{ projects: ProjectRow[] }>('/api/projects');
    return { projects: result.projects.map(toMeta) };
  },
  project: async (id: string) => {
    const result = await request<{ project: ProjectRow }>(`/api/projects/${id}`);
    return { project: toMeta(result.project), data: result.project.data };
  },
  createProject: async (payload: unknown) => {
    const body = (payload ?? {}) as { name?: string; partNumber?: string; plantLocation?: string };
    const result = await post<{ project: ProjectRow }>('/api/projects', {
      name: body.name ?? 'خط جديد', partNumber: body.partNumber ?? null, plantLocation: body.plantLocation ?? null, data: payload,
    });
    return { project: toMeta(result.project), data: result.project.data };
  },
  saveProject: async (id: string, data: unknown, baseRevision: number, note?: string) => {
    try {
      const result = await put<{ project: ProjectRow }>(`/api/projects/${id}`, { data, revision: baseRevision, note });
      return { project: toMeta(result.project), data: result.project.data };
    } catch (problem) {
      // The server sends its current row; the conflict UI wants it as { revision, data, updatedAt }.
      if (problem instanceof RequestError && problem.status === 409) {
        const current = (problem.body as { current?: ProjectRow })?.current;
        if (current) {
          throw new RequestError(409, 'revision_conflict', 'revision_conflict', {
            current: { revision: current.revision, data: current.data, updatedAt: current.updated_at },
          });
        }
      }
      throw problem;
    }
  },
  duplicateProject: async (id: string, name: string) => {
    const source = await realApi.project(id);
    const copy = await realApi.createProject({ ...(source.data as Record<string, unknown>), name });
    return { project: { id: copy.project.id } };
  },
  archiveProject: (id: string) => del<{ ok: boolean }>(`/api/projects/${id}`),
  revisions: async (id: string) => {
    const result = await request<{ revisions: { revision: number; note: string | null; created_by: string | null; created_at: string }[] }>(`/api/projects/${id}/revisions`);
    return {
      revisions: result.revisions.map((entry) => ({
        revision: entry.revision, note: entry.note ?? '', createdAt: entry.created_at, createdByName: entry.created_by ?? '',
      })) as RevisionEntry[],
    };
  },
  revision: async (id: string, revision: number) => {
    throw new RequestError(501, 'not_implemented', 'not_implemented', { id, revision });
  },
  restoreRevision: async (id: string, revision: number) => {
    // The server copies the old revision forward as a new one. Re-saving what is on screen would
    // restore nothing and quietly keep the version the person asked to undo.
    const result = await post<{ project: { revision: number }; data: unknown }>(`/api/projects/${id}/restore`, { revision });
    return { project: { revision: result.project.revision }, data: result.data };
  },
  /** Hand one line to somebody outside this factory. It never widens the factory itself. */
  share: (projectId: string, email: string, access: 'read' | 'write') =>
    post<{ shared: { userId: string; email: string; access: string } }>(`/api/projects/${projectId}/share`, { email, access }),
  unshare: (projectId: string, userId: string) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/share/${userId}`, { method: 'DELETE' }),
  shares: async (projectId: string) =>
    (await request<{ shares: { user_id: string; name: string; email: string; access: string }[] }>(`/api/projects/${projectId}/shares`)).shares,

  studies: async (projectId: string) => {
    const result = await request<{ studies: { id: string; name: string; notes: string | null; status: string; elements: StudyElementPayload[]; updated_at: string }[] }>(`/api/projects/${projectId}/studies`);
    return {
      studies: result.studies.map((study) => ({
        id: study.id, projectId, name: study.name, notes: study.notes ?? '', status: study.status,
        elements: study.elements ?? [], createdAt: study.updated_at, updatedAt: study.updated_at,
      })) as StudyPayload[],
    };
  },
  createStudy: async (projectId: string, name: string) => {
    const result = await post<{ study: { id: string; name: string; notes: string | null; status: string; elements: StudyElementPayload[]; updated_at: string } }>(
      `/api/projects/${projectId}/studies`, { name },
    );
    return {
      study: {
        id: result.study.id, projectId, name: result.study.name, notes: result.study.notes ?? '', status: result.study.status,
        elements: result.study.elements ?? [], createdAt: result.study.updated_at, updatedAt: result.study.updated_at,
      } as StudyPayload,
      computed: studyStandardTime(result.study.elements ?? []) as StudyComputed,
    };
  },
  study: async (studyId: string) => {
    const result = await request<{ study: { id: string; project_id: string; name: string; notes: string | null; status: string; elements: StudyElementPayload[]; revision: number; updated_at: string } }>(`/api/studies/${studyId}`);
    return {
      study: {
        id: result.study.id, projectId: result.study.project_id, name: result.study.name, notes: result.study.notes ?? '',
        status: result.study.status, elements: result.study.elements ?? [], revision: result.study.revision,
        createdAt: result.study.updated_at, updatedAt: result.study.updated_at,
      } as StudyPayload,
      computed: studyStandardTime(result.study.elements ?? []) as StudyComputed,
    };
  },
  saveStudy: async (studyId: string, payload: { name?: string; elements?: StudyElementPayload[]; notes?: string; status?: string; revision?: number }) => {
    const result = await put<{ study: { id: string; project_id: string; name: string; notes: string | null; status: string; elements: StudyElementPayload[]; revision: number; updated_at: string } }>(
      `/api/studies/${studyId}`, payload,
    );
    return {
      study: {
        id: result.study.id, projectId: result.study.project_id, name: result.study.name, notes: result.study.notes ?? '',
        status: result.study.status, elements: result.study.elements ?? [], revision: result.study.revision,
        createdAt: result.study.updated_at, updatedAt: result.study.updated_at,
      } as StudyPayload,
      computed: studyStandardTime(result.study.elements ?? []) as StudyComputed,
    };
  },
  /**
   * Writes the measured standard times into the project as a new revision. The engine recomputes
   * every derived figure from the task durations on load, so only the durations are written.
   */
  applyStudy: async (studyId: string, mappings: { elementId: string; taskId: string }[]) => {
    const { study, computed } = await realApi.study(studyId);
    const current = await realApi.project(study.projectId);
    const times = new Map<string, number>();
    for (const row of (computed.elements ?? []) as { id: string | null; perCycleStandardTime: number | null }[]) {
      if (row.id && typeof row.perCycleStandardTime === 'number') times.set(row.id, row.perCycleStandardTime);
    }
    const data = JSON.parse(JSON.stringify(current.data ?? {})) as { tasks?: { id: string; duration: number }[] };
    const applied: string[] = [];
    for (const mapping of mappings) {
      const seconds = times.get(mapping.elementId);
      const task = (data.tasks ?? []).find((candidate) => candidate.id === mapping.taskId);
      if (typeof seconds === 'number' && Number.isFinite(seconds) && task) {
        task.duration = Math.round(seconds * 100) / 100;
        applied.push(task.id);
      }
    }
    // Nothing measured means nothing to write: say so instead of saving an identical revision.
    if (!applied.length) throw new RequestError(422, 'nothing_to_apply', 'nothing_to_apply', null);
    const saved = await realApi.saveProject(study.projectId, data, current.project.revision, `applied study ${study.name}`);
    return { applied, project: { revision: saved.project.revision } };
  },
  elementTemplates: () => request<{ templates: ElementTemplateRow[] }>('/api/element-templates'),
  saveElementTemplate: (body: {
    operationName: string;
    entries: Array<{ name: string; typicalSeconds: number }>;
    sourceStudyId?: string;
  }) =>
    request<{ template: { id: string; operationName: string; entries: Array<{ name: string; typicalSeconds: number }> } }>(
      '/api/element-templates',
      { method: 'POST', body: JSON.stringify(body) },
    ),
  deleteElementTemplate: (id: string) =>
    request<{ deleted: string }>(`/api/element-templates/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  aiVideoDraft: (body: {
    durationSec: number;
    language?: 'ar' | 'en';
    frames: { timestampSec: number; dataUrl: string }[];
  }) =>
    request<{
      operationName: string;
      summary: string;
      totalSeconds: number | null;
      elements: Array<{
        name: string;
        startSec: number;
        endSec: number;
        durationSec: number;
        classification: 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait';
        notes?: string;
      }>;
    }>('/api/ai/video-draft', { method: 'POST', body: JSON.stringify(body) }),
};

import { demoApi, exportBackup, importBackup } from './demo/mockApi.ts';

/** The demo build has no server: it uses the same interface over local storage. */
export const api = import.meta.env.VITE_DEMO === '1' ? demoApi : realApi;

/** Present only in the single-user build, where the device is the database. */
export const backup = import.meta.env.VITE_DEMO === '1'
  ? { exportAll: exportBackup, importAll: importBackup }
  : null;
