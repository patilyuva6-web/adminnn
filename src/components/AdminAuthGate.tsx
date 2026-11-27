import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { Eye, EyeOff, Lock, LogOut, MailCheck, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { auth, FIREBASE_PROJECT_ID } from '../lib/firebase';
import { BOOTSTRAP_ADMIN_EMAIL } from '../types/focusguard';

interface AdminAuthGateProps {
  user: User | null;
  authLoading: boolean;
  isAuthorizedAdmin: boolean;
  checkingRole: boolean;
  onRefreshAuth: () => Promise<void>;
  children: React.ReactNode;
}

function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';

  switch (code) {
    case 'auth/operation-not-allowed':
      return `Email/Password sign-in is not enabled yet for Firebase project ${FIREBASE_PROJECT_ID}. Open Firebase Console → Authentication → Sign-in method and enable Email/Password.`;
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid User ID or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this User ID already exists. Switch to Sign In instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Enter a valid administrator User ID email address (e.g., patilyuva6@gmail.com).';
    case 'auth/too-many-requests':
      return 'Too many failed sign-in attempts. Wait a moment before trying again.';
    default:
      return error instanceof Error ? error.message : 'Unable to complete authentication.';
  }
}

export function AdminAuthGate({
  user,
  authLoading,
  isAuthorizedAdmin,
  checkingRole,
  onRefreshAuth,
  children,
}: AdminAuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'register' | 'reset'>('signin');
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authInfo, setAuthInfo] = useState<string | null>(null);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await signInWithEmailAndPassword(auth, userId.trim(), password);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      const cred = await createUserWithEmailAndPassword(auth, userId.trim(), password);
      await sendEmailVerification(cred.user);
      setAuthInfo(
        `Admin account created for ${cred.user.email}. Check your inbox to verify your email before continuing.`
      );
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await sendPasswordResetEmail(auth, userId.trim());
      setAuthInfo(`Password reset instructions sent to ${userId.trim()}.`);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setSubmitting(true);
    setAuthError(null);
    setAuthInfo(null);
    try {
      await sendEmailVerification(user);
      setAuthInfo(`Verification email sent to ${user.email}. Click the link, then click Refresh Status.`);
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckVerification = async () => {
    setSubmitting(true);
    setAuthError(null);
    try {
      await onRefreshAuth();
    } catch (error) {
      setAuthError(formatFirebaseAuthError(error));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    setAuthError(null);
    setAuthInfo(null);
    await signOut(auth);
  };

  if (authLoading || checkingRole) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          <div className="h-5 w-40 bg-slate-200 dark:bg-slate-800 rounded animate-pulse mb-3" />
          <div className="h-4 w-64 bg-slate-100 dark:bg-slate-800/70 rounded animate-pulse mb-6" />
          <div className="h-10 w-full bg-slate-100 dark:bg-slate-800/70 rounded-lg animate-pulse" />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 rounded-lg bg-blue-700 dark:bg-blue-600 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                FocusGuard Admin
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Institutional Portal · Divisions A–F
              </p>
            </div>
          </div>

          <div className="border-t border-slate-100 dark:border-slate-800 pt-5 mb-5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg mb-4">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'signin'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Admin Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                First-Time Setup
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {mode === 'signin' &&
                'Sign in with your FocusGuard Administrator User ID and password.'}
              {mode === 'register' &&
                `Create the password for an authorized administrator account (e.g., ${BOOTSTRAP_ADMIN_EMAIL}).`}
              {mode === 'reset' &&
                'Enter your Administrator User ID email to receive a password reset link.'}
            </p>
          </div>

          {authError && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300 leading-relaxed">
              {authError}
            </div>
          )}

          {authInfo && (
            <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg text-xs text-emerald-800 dark:text-emerald-300 leading-relaxed">
              {authInfo}
            </div>
          )}

          <form
            onSubmit={
              mode === 'signin'
                ? handleSignIn
                : mode === 'register'
                  ? handleRegister
                  : handleResetPassword
            }
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="admin-user-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Admin User ID (Email)
              </label>
              <input
                id="admin-user-id"
                type="email"
                required
                autoComplete="username"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder={BOOTSTRAP_ADMIN_EMAIL}
                className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg focus:border-blue-700 dark:focus:border-blue-500"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="admin-password"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Password
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setAuthError(null);
                        setAuthInfo(null);
                      }}
                      className="text-xs text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="w-full pl-3 pr-9 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 border border-slate-200 dark:border-slate-700 rounded-lg focus:border-blue-700 dark:focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              {submitting
                ? 'Please wait...'
                : mode === 'signin'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Create Admin Account'
                    : 'Send Reset Link'}
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setAuthError(null);
                  setAuthInfo(null);
                }}
                className="w-full py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                Back to Admin Sign In
              </button>
            )}
          </form>

          <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Firestore Project</span>
            <span className="font-mono text-slate-700 dark:text-slate-300">{FIREBASE_PROJECT_ID}</span>
          </div>
        </div>
      </div>
    );
  }

  if (!user.emailVerified) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          <div className="flex items-center gap-3 text-amber-700 dark:text-amber-400 mb-4">
            <MailCheck className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Verify Administrator Email
            </h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
            Signed in as{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">{user.email}</span>.
            Verify your email address once so Firestore security rules authorize your admin session.
          </p>

          {authError && (
            <div className="mb-4 p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300">
              {authError}
            </div>
          )}
          {authInfo && (
            <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-lg text-xs text-emerald-800 dark:text-emerald-300">
              {authInfo}
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={submitting}
              onClick={handleCheckVerification}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 dark:bg-blue-600 rounded-lg hover:bg-blue-800 dark:hover:bg-blue-500 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              I&apos;ve Verified — Refresh Status
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={handleResendVerification}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Resend Verification Email
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
          <div className="flex items-center gap-3 text-red-700 dark:text-red-400 mb-4">
            <ShieldAlert className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              Unauthorized Account
            </h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
            The signed-in account{' '}
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {user.email ?? user.uid}
            </span>{' '}
            does not hold FocusGuard Administrator privileges.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-6">
            Sign in with your verified institutional administrator credentials to access FocusGuard
            Admin.
          </p>
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out & Switch Account
          </button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
