'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import { ArrowRight, KeyRound, LogOut } from 'lucide-react';
import {
  changeTemporaryPasswordAction,
  logoutAction,
} from '@/features/auth/actions/auth.actions';
import { AUTH_MIN_PASSWORD_LENGTH } from '../schemas/login.schema';
import { PasswordField } from './PasswordField';

interface ForcePasswordChangeGateProps {
  userName: string;
  userEmail: string;
}

export function ForcePasswordChangeGate({
  userName,
  userEmail,
}: ForcePasswordChangeGateProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setError('');
    setSubmitting(true);
    try {
      const res = await changeTemporaryPasswordAction({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      window.location.reload();
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logoutAction();
    } finally {
      window.location.replace('/login');
    }
  };

  return (
    <div className="min-h-dvh bg-[#F8F9FB] flex flex-col items-center justify-center px-3 py-8 sm:px-4 sm:py-10">
      <div className="w-full max-w-[460px]">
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
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 mb-2">
            <KeyRound className="h-3 w-3" />
            Password Update Required
          </div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            Change your temporary password
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Signed in as <strong className="text-slate-700">{userName}</strong> ({userEmail}). Set a new personal password before accessing the workspace.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-[10px] border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
              >
                {error}
              </div>
            )}

            <PasswordField
              id="temp-current-password"
              name="current-password"
              label="Current Temporary Password"
              value={currentPassword}
              onChange={(val) => {
                setCurrentPassword(val);
                setError('');
              }}
              autoComplete="current-password"
              placeholder="Enter temporary password from Admin"
            />

            <PasswordField
              id="temp-new-password"
              name="new-password"
              label="New Password"
              value={newPassword}
              onChange={(val) => {
                setNewPassword(val);
                setError('');
              }}
              autoComplete="new-password"
              minLength={AUTH_MIN_PASSWORD_LENGTH}
              placeholder={`Minimum ${AUTH_MIN_PASSWORD_LENGTH} characters`}
            />

            <PasswordField
              id="temp-confirm-password"
              name="confirm-password"
              label="Confirm New Password"
              value={confirmPassword}
              onChange={(val) => {
                setConfirmPassword(val);
                setError('');
              }}
              autoComplete="new-password"
              minLength={AUTH_MIN_PASSWORD_LENGTH}
              placeholder="Re-enter new password"
            />

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] bg-[#635BDB] px-4 text-sm font-medium text-white transition-colors hover:bg-[#5249C9] disabled:opacity-60"
            >
              {submitting ? 'Updating password...' : 'Update Password & Continue'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-4 pt-3 border-t border-slate-100 flex justify-center">
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 disabled:opacity-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              {signingOut ? 'Signing out...' : 'Sign out'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
