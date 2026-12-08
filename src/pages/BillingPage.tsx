import React, { useEffect, useState } from 'react';
import { api, ApiRequestError, type BillingState, type SessionUser } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, ghostButtonClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { navigate } from '../router.ts';

/** A limit the server sent as null means no limit. It is never rendered as a zero. */
const limitText = (value: number | null | undefined, unlimited: string) => (value === null || value === undefined ? unlimited : String(value));

const PLAN_WORDS: Record<string, string> = { trial: 'Trial', starter: 'Starter', pro: 'Pro', past_due: 'Payment late', canceled: 'Cancelled' };
const STATUS_WORDS: Record<string, string> = {
  trialing: 'On trial', active: 'Active', past_due: 'Payment late', unpaid: 'Unpaid',
  incomplete: 'Payment not finished', incomplete_expired: 'Payment expired', canceled: 'Cancelled', paused: 'Paused',
};

export function BillingPage({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const { t } = useI18n();
  const [state, setState] = useState<BillingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'starter' | 'pro' | 'portal' | null>(null);
  // The app routes on the hash, so the return marker from Stripe arrives inside it.
  const [returned] = useState<'done' | 'cancelled' | null>(() => {
    const checkout = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('checkout');
    return checkout === 'done' || checkout === 'cancelled' ? checkout : null;
  });

  const load = async () => {
    try {
      setState(await api.billing());
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    }
  };

  useEffect(() => { void load(); }, []);

  const go = async (target: 'starter' | 'pro' | 'portal') => {
    setBusy(target);
    setError(null);
    try {
      const result = target === 'portal' ? await api.billingPortal() : await api.checkout(target);
      if (!result.url) {
        setError(t('Payments are not set up on this installation yet.'));
        return;
      }
      window.location.assign(result.url);
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    } finally {
      setBusy(null);
    }
  };

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-slate-100">
        {error ? <Banner tone="danger">{error}</Banner> : <Spinner />}
      </div>
    );
  }

  const unlimited = t('Unlimited');
  const planLabel = (plan: string) => t(PLAN_WORDS[plan] ?? 'Current plan');
  const statusLabel = (status: string) => t(STATUS_WORDS[status] ?? 'Status');
  const offerFor = (id: 'starter' | 'pro') => state.plans.find((plan) => plan.id === id);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Subscription')}</div>
            <div className="text-xs text-slate-400">{t('Signed in as')} {user.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate('/projects')}>{t('Back to projects')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        {error && <Banner tone="danger">{error}</Banner>}
        {returned === 'done' && <Banner tone="ok">{t('Payment received. The plan updates as soon as the payment provider confirms it.')}</Banner>}
        {returned === 'cancelled' && <Banner tone="info">{t('Checkout was cancelled. Nothing was charged.')}</Banner>}
        {state.trialExpired && <Banner tone="danger">{t('The trial has ended. Everything can still be read and exported, and saving new work resumes when the factory subscribes.')}</Banner>}

        <section className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-sm text-slate-400">{t('Current plan')}</div>
              <div className="text-2xl font-bold">{planLabel(state.plan)}</div>
            </div>
            <div className="text-sm text-slate-400">{t('Status')}: {statusLabel(state.subscriptionStatus)}</div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-slate-400">{t('Lines')}</dt>
              {/* a fraction reads left-to-right even on an Arabic page, or 0 of 3 looks like 3 of 0 */}
              <dd dir="ltr" className="text-end">{state.usage.lines} / {limitText(state.limits.lines, unlimited)}</dd>
            </div>
            <div>
              <dt className="text-slate-400">{t('Members')}</dt>
              <dd dir="ltr" className="text-end">{state.usage.members} / {limitText(state.limits.members, unlimited)}</dd>
            </div>
            <div>
              <dt className="text-slate-400">{t('Trial ends')}</dt>
              <dd>{state.trialEnds ? new Date(state.trialEnds).toLocaleDateString() : '-'}</dd>
            </div>
            <div>
              <dt className="text-slate-400">{t('Days left')}</dt>
              <dd>{state.subscriptionStatus === 'trialing' ? state.trialDaysLeft : '-'}</dd>
            </div>
          </dl>
          {state.portalAvailable && (
            <button type="button" className={`${ghostButtonClass} mt-4`} onClick={() => void go('portal')} disabled={busy !== null}>
              {busy === 'portal' ? t('Opening...') : t('Manage subscription and invoices')}
            </button>
          )}
        </section>

        <section className="grid gap-3 sm:grid-cols-2">
          {(['starter', 'pro'] as const).map((id) => {
            const offer = offerFor(id);
            return (
              <div key={id} className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
                <div className="text-lg font-bold">{id === 'pro' ? t('Pro') : t('Starter')}</div>
                <ul className="mt-2 space-y-1 text-sm text-slate-300">
                  <li>{t('Lines')}: {limitText(offer?.lines ?? null, unlimited)}</li>
                  <li>{t('Members')}: {limitText(offer?.members ?? null, unlimited)}</li>
                </ul>
                <button
                  type="button"
                  className={`${buttonClass} mt-4 w-full`}
                  onClick={() => void go(id)}
                  disabled={busy !== null || !state.checkoutAvailable || !offer?.configured}
                >
                  {busy === id ? t('Opening...') : t('Subscribe')}
                </button>
                {!offer?.configured && <p className="mt-2 text-xs text-amber-300">{t('This plan has no price configured on the server yet.')}</p>}
              </div>
            );
          })}
        </section>

        {!state.checkoutAvailable && (
          <Banner tone="warn">{t('Payments are not set up on this installation yet, so nothing can be charged from here.')}</Banner>
        )}
      </main>
    </div>
  );
}
