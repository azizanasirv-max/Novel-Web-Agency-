import React, { useState, useEffect } from 'react';
import { Mail, Lock, ArrowRight, AlertCircle, RefreshCw, ShieldCheck } from 'lucide-react';

interface LoginPageProps {
  navigate: (path: string) => void;
  onLoginSuccess: (user: any) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ navigate, onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = hashParams.get('token') || params.get('token');
    if (token) {
      window.history.replaceState({}, '', '/login');
      void handleVerifyInvitation(token);
    }
  }, []);

  const handleVerifyInvitation = async (token: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/verify-invitation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || data.error || 'This invitation is invalid or expired.');
      onLoginSuccess(data.user);
      let destination = data.user.role === 'admin' ? '/admin' : '/portal';
      if (data.user.role === 'client') {
        try { const onboarding = await fetch('/api/portal/onboarding'); const state = onboarding.ok ? await onboarding.json() : null; const stage = state?.client?.onboarding_stage || 'existing'; if (stage !== 'existing' && stage !== 'complete') destination = '/welcome'; } catch { /* Existing portal remains the safe fallback. */ }
      }
      window.history.replaceState({}, '', destination);
      navigate(destination);
    } catch (err: any) {
      setError(err.message || 'Unable to verify invitation.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/admin-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || data.error || 'Sign-in failed.');
      onLoginSuccess(data.user);
      window.history.replaceState({}, '', '/admin');
      navigate('/admin');
    } catch (err: any) {
      setError(err.message || 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-12 space-y-10">
      <div className="text-center space-y-3 max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center mx-auto shadow-md">
          <ShieldCheck className="w-6 h-6" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">Sign in to Novel Web Agency</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Administrator? Sign in with your email and password. Client? Open the private invitation link sent by the agency.
        </p>
      </div>

      <div className="max-w-md mx-auto p-6 sm:p-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        {error && (
          <div role="alert" className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <div><span className="font-semibold block">Sign-in could not be completed</span><span>{error}</span></div>
          </div>
        )}

        {loading && (
          <div className="text-center text-sm text-slate-500 flex items-center justify-center gap-2">
            <RefreshCw className="w-4 h-4 animate-spin" /> Verifying secure access…
          </div>
        )}

        <form onSubmit={handleAdminLogin} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Administrator email</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input id="email" type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} placeholder="admin@example.com" required className="w-full pl-9 pr-4 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="password" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input id="password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your administrator password" required className="w-full pl-9 pr-4 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </div>
          </div>
          <button type="submit" disabled={loading || !email.trim() || !password} className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm">
            {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <>Sign in securely <ArrowRight className="w-4 h-4" /></>}
          </button>
        </form>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 text-center text-xs text-slate-500">
          <p className="font-medium text-slate-700 dark:text-slate-300">Client access is simpler</p>
          <p className="mt-1">Open the secure, one-time invitation link from your agency. You will be taken directly to your client portal—no password setup required.</p>
        </div>
      </div>
    </div>
  );
};
