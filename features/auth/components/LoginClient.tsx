'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { ArrowRight, Mail } from 'lucide-react';
import { useWorkspace } from '@/features/providers';
import { ToastContainer } from '@/components/common/ToastContainer';
import {
  getAuthStatusAction,
  type AuthSessionStatus,
} from '@/features/auth/actions/auth.actions';
import type { LoginRole } from '@/types';
import { sanitizePostLoginRedirect } from '../utils/auth.utils';
import { PasswordField } from './PasswordField';
import { RoleSelector } from './RoleSelector';

function getSafeNextPath(): string {
  if (typeof window === 'undefined') return '/dashboard';
  const raw = new URLSearchParams(window.location.search).get('next');
  return sanitizePostLoginRedirect(raw);
}

export function LoginClient({
  initialStatus,
}: {
  initialStatus?: AuthSessionStatus;
} = {}) {
  const { authReady, isAuthenticated, loginWithCredentials } = useWorkspace();

  const [selectedRole, setSelectedRole] = useState<LoginRole>('Admin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [hasAnyUsers, setHasAnyUsers] = useState(() =>
    initialStatus ? initialStatus.hasAnyUsers : true
  );
  const [dbError, setDbError] = useState(() => initialStatus?.dbError ?? '');
  const didRedirectRef = useRef(false);

  const navigatePostAuth = useCallback(() => {
    if (didRedirectRef.current) return;
    didRedirectRef.current = true;
    // Full document navigation guarantees the fresh HttpOnly session cookie is
    // sent cleanly and avoids stale Client Router / Segment Cache bounces.
    window.location.replace(getSafeNextPath());
  }, []);

  useEffect(() => {
    if (authReady && isAuthenticated) {
      navigatePostAuth();
    }
  }, [authReady, isAuthenticated, navigatePostAuth]);

  useEffect(() => {
    if (initialStatus) return;
    const nextPath = getSafeNextPath();

    let active = true;
    getAuthStatusAction()
      .then((status) => {
        if (!active) return;
        if (!status.dbReady && status.dbError) {
          setDbError(status.dbError);
        } else {
          setDbError('');
          setHasAnyUsers(status.hasAnyUsers);
          if (status.authenticated) {
            window.location.replace(nextPath);
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initialStatus]);

  const handleSelectRole = useCallback((role: LoginRole) => {
    setSelectedRole(role);
    setError('');
  }, []);

  const handlePasswordChange = useCallback((value: string) => {
    setPassword(value);
    setError('');
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || dbError) return;

    setError('');
    setSubmitting(true);

    try {
      const res = await loginWithCredentials(email, password, selectedRole);
      if (!res.ok) {
        setError(res.error ?? 'Invalid login credentials.');
        return;
      }
      navigatePostAuth();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8F9FB] flex flex-col items-center justify-center px-3 py-8 sm:px-4 sm:py-10">
      <div className="w-full max-w-[496px]">
        {/* Brand Mark */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xs">
            <Image
              src="/arthovista-logo.png"
              alt="ArthoVista"
              width={36}
              height={36}
              priority
              className="h-full w-full object-contain"
            />
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            Sign in to ArthoVista
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Select your role and enter your workspace credentials
          </p>
        </div>

        {/* Single Centered Form Card */}
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          {dbError && (
            <div
              role="status"
              className="mb-4 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800 space-y-1"
            >
              <div>
                <strong>Database connection required:</strong> Configure{' '}
                <code className="font-mono">DATABASE_URL</code> (with pooling or{' '}
                <code className="font-mono">connection_limit=5&amp;pool_timeout=30</code> on serverless)
                and ensure schema push is complete (<code className="font-mono">npx prisma db push</code>).
              </div>
              <div className="font-mono text-[10px] text-amber-700 break-all">
                {dbError}
              </div>
            </div>
          )}

          {!dbError && !hasAnyUsers && (
            <div
              role="status"
              className="mb-4 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] text-amber-800"
            >
              No workspace administrator account has been provisioned yet. Run{' '}
              <code className="font-mono">npm run db:seed</code> to initialize
              the Admin login.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <RoleSelector
              selectedRole={selectedRole}
              onSelectRole={handleSelectRole}
            />

            {error && (
              <div
                role="alert"
                className="rounded-[10px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="login-email"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Work Email
              </label>
              <div className="relative flex items-center">
                <Mail className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="next"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setError('');
                  }}
                  placeholder="name@company.com"
                  className="h-10 w-full rounded-[10px] border border-slate-200 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#635BDB] focus:outline-none focus:ring-2 focus:ring-[#635BDB]/15"
                />
              </div>
            </div>

            <PasswordField
              id="login-password"
              name="password"
              value={password}
              onChange={handlePasswordChange}
              autoComplete="current-password"
              placeholder="Enter password"
            />

            <button
              type="submit"
              disabled={submitting || Boolean(dbError)}
              className="mt-1 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[#635BDB] px-4 text-sm font-medium text-white transition-colors hover:bg-[#5249C9] disabled:opacity-60"
            >
              {submitting ? 'Signing in...' : `Sign in as ${selectedRole}`}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>

      <ToastContainer />
    </div>
  );
}
