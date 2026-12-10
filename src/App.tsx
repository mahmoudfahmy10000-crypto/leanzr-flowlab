/** Application shell: session, language, and the route table. */
import React, { useCallback, useEffect, useState } from 'react';
import { claimStorageFor, releaseStorage } from './utils/account-storage.ts';
import { BillingPage } from './pages/BillingPage.tsx';
import { AdminPage } from './pages/AdminPage.tsx';
import { ResetPasswordPage } from './pages/ResetPasswordPage.tsx';
import { VerifyEmailPage } from './pages/VerifyEmailPage.tsx';
import { api, type OrgInfo, type SessionUser } from './api.ts';
import { I18nProvider } from './i18n/index.tsx';
import { navigate, useRoute } from './router.ts';
import { claimLastProject, lastProject } from './utils/last-project.ts';
import { LoginPage } from './pages/LoginPage.tsx';
import { ProjectsPage } from './pages/ProjectsPage.tsx';
import { ChangePasswordPage } from './pages/ChangePasswordPage.tsx';
import { StudioPage } from './pages/StudioPage.tsx';
import { MorningPage } from './pages/MorningPage.tsx';
import { SkillsPage } from './pages/SkillsPage.tsx';
import { BoardPage } from './pages/BoardPage.tsx';
import { BlocksPage } from './pages/BlocksPage.tsx';
import { LadderPage } from './pages/LadderPage.tsx';
import { ChangeoverPage } from './pages/ChangeoverPage.tsx';
import { SopPage } from './pages/SopPage.tsx';
import { LossPage } from './pages/LossPage.tsx';
import { StudyPage } from './pages/StudyPage.tsx';
import { ReportPage } from './pages/ReportPage.tsx';
import { Spinner } from './components/Shell.tsx';

interface SessionState {
  status: 'loading' | 'anon' | 'ready';
  user: SessionUser | null;
  org: OrgInfo | null;
}

function AppInner() {
  const route = useRoute();
  const [session, setSession] = useState<SessionState>({ status: 'loading', user: null, org: null });
  const [changingPassword, setChangingPassword] = useState(false);

  // A returning user lands on the line he works on, not on a list to click through.
  useEffect(() => {
    if (session.status !== 'ready' || !session.user) return;
    const raw = window.location.hash.replace(/^#/, '');
    if (raw && raw !== '/') return;
    const last = lastProject(session.user.id);
    navigate(last ? `/p/${last}` : '/projects');
  }, [session.status, session.user?.id]);

  const refresh = useCallback(async () => {
    try {
      const result = await api.me();
      claimStorageFor(result.user.id);
      claimLastProject(result.user.id);
      setSession({ status: 'ready', user: result.user, org: result.org });
    } catch {
      setSession({ status: 'anon', user: null, org: null });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const signOut = useCallback(async () => {
    try { await api.logout(); } catch { /* the session is gone either way */ }
    await releaseStorage();
    setSession({ status: 'anon', user: null, org: null });
    navigate('/projects');
  }, []);

  if (session.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner /></div>;
  }

  // Links from email have to open before anyone is signed in.
  if (route.segments[0] === 'reset') return <ResetPasswordPage />;
  if (route.segments[0] === 'verify') return <VerifyEmailPage />;

  if (!session.user) {
    return (
      <LoginPage
        onSignedIn={(user, org) => {
          claimStorageFor(user.id);
          setSession({ status: 'ready', user, org });
          navigate('/projects');
        }}
      />
    );
  }

  if (session.user.mustChangePassword || changingPassword) {
    return (
      <ChangePasswordPage
        forced={session.user.mustChangePassword}
        onDone={() => { setChangingPassword(false); void refresh(); }}
        onCancel={session.user.mustChangePassword ? undefined : () => setChangingPassword(false)}
      />
    );
  }

  const [first, id, section, third] = route.segments;
  if (first === 'admin' && session.user.isSuperAdmin) {
    return <AdminPage user={session.user} onSignOut={signOut} />;
  }
  if (first === 'billing') {
    return <BillingPage user={session.user} onSignOut={signOut} />;
  }
  if (first === 'p' && id) {
    if (section === 'study') {
      return <StudyPage projectId={id} studyId={third} onBack={() => navigate(`/p/${id}`)} />;
    }
    if (section === 'report') {
      return <ReportPage projectId={id} onBack={() => navigate(`/p/${id}`)} />;
    }
    if (section === 'skills') {
      return <SkillsPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'board') {
      return <BoardPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'blocks') {
      return <BlocksPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'ladder') {
      return <LadderPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'changeover') {
      return <ChangeoverPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'loss') {
      return <LossPage projectId={id} onSignOut={signOut} />;
    }
    if (section === 'sop') {
      return <SopPage projectId={id} studyId={third} onBack={() => navigate(`/p/${id}/study${third ? `/${third}` : ''}`)} />;
    }
    if (section === 'studio') {
      return (
        <StudioPage
          projectId={id}
          user={session.user}
          org={session.org}
          onSignOut={signOut}
          onOpenStudy={() => navigate(`/p/${id}/study`)}
          onOpenReport={() => navigate(`/p/${id}/report`)}
        />
      );
    }
    return <MorningPage projectId={id} onSignOut={signOut} />;
  }

  return (
    <ProjectsPage
      user={session.user}
      org={session.org}
      onSignOut={signOut}
      onChangePassword={() => setChangingPassword(true)}
    />
  );
}

export default function App() {
  return (
    <I18nProvider>
      <AppInner />
    </I18nProvider>
  );
}
