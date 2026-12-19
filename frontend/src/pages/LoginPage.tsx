import React, { useState } from 'react';
import { apiPost, AuthSession, setAuthSession } from '../api/client';

interface LoginPageProps {
  onSuccess: (session: AuthSession) => void;
  expiredMessage?: string | null;
}

export function LoginPage({ onSuccess, expiredMessage }: LoginPageProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(expiredMessage ?? null);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiPost<AuthSession & { expiresInSeconds: number }>('/auth/login', {
        email: email.trim(),
        password,
      });
      const session: AuthSession = {
        token: res.token,
        email: res.email,
        expiresAt: res.expiresAt,
      };
      setAuthSession(session);

      // Hint Credential Management API (Chrome / Google Password Manager) when available
      const winNav = navigator as Navigator & {
        credentials?: { store?: (cred: unknown) => Promise<void> };
      };
      const PasswordCredentialCtor = (window as unknown as { PasswordCredential?: new (data: { id: string; password: string; name?: string }) => unknown }).PasswordCredential;
      if (winNav.credentials?.store && PasswordCredentialCtor) {
        try {
          const cred = new PasswordCredentialCtor({
            id: email.trim(),
            password,
            name: 'Cricket Intelligence',
          });
          await winNav.credentials.store(cred);
        } catch {
          // Browser native form manager still handles save prompt
        }
      }

      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^API \d+:\s*/, '') : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm p-6 space-y-5">
        <div className="border-b border-slate-100 pb-4">
          <h1 className="text-lg font-bold text-slate-900">Cricket Intelligence</h1>
          <p className="text-xs text-slate-500 mt-1">
            Sign in to access live match analytics, predictions &amp; ball-by-ball intelligence. Sessions expire automatically after 1 hour.
          </p>
        </div>

        {error && (
          <div role="alert" className="text-xs bg-red-50 border border-red-200 text-red-700 rounded p-2.5">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} method="post" action="/api/auth/login" className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-xs font-medium text-slate-700 mb-1">
              Email Address
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full border border-slate-300 rounded px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full border border-slate-300 rounded px-3 py-2 pr-14 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-500 hover:text-slate-800"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full bg-blue-700 hover:bg-blue-800 text-white font-medium text-sm py-2.5 rounded transition-colors disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="text-[11px] text-slate-400 text-center pt-1 border-t border-slate-100">
          Browser password saving supported (Google Password Manager) • 1-hour session security
        </div>
      </div>
    </div>
  );
}
