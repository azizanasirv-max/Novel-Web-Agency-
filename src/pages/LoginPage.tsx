import React, { useState, useEffect } from 'react';
import { Mail, ArrowRight, CheckCircle2, AlertCircle, RefreshCw, KeyRound, Lock } from 'lucide-react';
import { DevMagicLinkDrawer } from '../components/DevMagicLinkDrawer';
import { PreviewDiagnosticsPanel } from '../components/PreviewDiagnosticsPanel';

interface LoginPageProps {
  navigate: (path: string) => void;
  onLoginSuccess: (user: any) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ navigate, onLoginSuccess }) => {
  const [email, setEmail] = useState('');
  const [clientName, setClientName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [loading, setLoading] = useState(false);
  const [magicLinkSentMessage, setMagicLinkSentMessage] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);

  useEffect(() => {
    fetch('/api/dev/preview-status').then(async (res) => {
      if (res.ok) {
        const data = await res.json();
        setPreviewMode(data.environment === 'preview' && data.database?.status === 'disabled for temporary no-storage test');
      }
    }).catch(() => undefined);
  }, []);

  const handlePreviewRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/dev/register-test-client', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, name: clientName, company: companyName })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error || 'Preview registration failed');
      onLoginSuccess(data.user);
      window.history.replaceState({}, '', '/portal');
      navigate('/portal');
    } catch (err: any) {
      setError(err.message || 'Preview registration failed');
    } finally {
      setLoading(false);
    }
  };

  // Check URL query parameters for ?token=... auto-verification
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    // Prefer URL fragments (not sent to the web server or in HTTP referrers),
    // while retaining compatibility with previously issued query-string links.
    const token = hashParams.get('token') || params.get('token');
    if (token) {
      // Remove the one-time credential from browser history before making any
      // network request, reducing exposure through screenshots, copied URLs and referrers.
      window.history.replaceState({}, '', '/login');
      handleVerifyToken(token);
    }
  }, []);

  const handleRequestMagicLink = async (targetEmail: string) => {
    setError(null);
    setMagicLinkSentMessage(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/request-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: targetEmail })
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const text = await res.text();
        const isHtml = text.trim().startsWith('<html');
        if (res.status === 403 && isHtml) {
          throw new Error('Access Denied (403): The request was blocked by infrastructure security/WAF. Please check server logs or set ENVIRONMENT=preview.');
        }
        throw new Error(`Server response error (${res.status}): ${text.slice(0, 150)}${text.length > 150 ? '...' : ''}`);
      }

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message || data.error || 'Failed to generate magic link');
      }

      setMagicLinkSentMessage(
        data.message || 'Magic link generated! Check your email or use the Dev Sandbox below.'
      );
    } catch (err: any) {
      setError(err.message || 'Error generating magic link');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyToken = async (tokenToVerify: string) => {
    setError(null);
    setLoading(true);

    try {
      const res = await fetch('/api/auth/verify-magic-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: tokenToVerify })
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const text = await res.text();
        const requestId = res.headers.get('x-request-id');
        const isHtml = /<html|<!doctype html/i.test(text);
        throw new Error(
          isHtml
            ? `The preview host or upstream security layer rejected magic-link verification before the API returned JSON (HTTP ${res.status}). Check host/WAF routing and server logs. Request ID: ${requestId || 'not supplied'}.`
            : `Unexpected verification response (HTTP ${res.status}). Request ID: ${requestId || 'not supplied'}.`
        );
      }

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.message || data.error || 'Invalid or expired authentication link');
      }

      onLoginSuccess(data.user);

      // Clean up token from browser URL address bar and redirect based on role
      const targetPath = data.user.role === 'admin' ? '/admin' : '/portal';
      window.history.replaceState({}, '', targetPath);
      navigate(targetPath);
    } catch (err: any) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-12 space-y-10">
      
      {/* Title & Introduction */}
      <div className="text-center space-y-3 max-w-xl mx-auto">
        <div className="w-12 h-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center mx-auto shadow-md">
          <Lock className="w-6 h-6" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
          Passwordless Magic Link Sign In
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          NexusWeb enforces secure, passwordless authentication. Enter your email address to receive an expiring single-use access link.
        </p>
      </div>

      {/* Main Login Card */}
      {previewMode ? (
        <div className="max-w-md mx-auto p-6 sm:p-8 bg-white dark:bg-slate-900 rounded-2xl border border-amber-300 dark:border-amber-900 shadow-sm space-y-5">
          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3 text-xs text-amber-900 dark:text-amber-200">
            <strong>Temporary preview mode</strong><br />
            This creates a browser-session test identity only. No account, email verification, or portal data is saved. The session expires after four hours.
          </div>
          <form onSubmit={handlePreviewRegistration} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Client name</label>
              <input value={clientName} onChange={e => setClientName(e.target.value)} required minLength={2} maxLength={100} placeholder="Your name" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Company name</label>
              <input value={companyName} onChange={e => setCompanyName(e.target.value)} maxLength={120} placeholder="Company (optional)" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Email address</label>
              <input type="email" value={email} onChange={e => setEmail(e.target.value)} required placeholder="client@example.com" className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent" />
            </div>
            <button type="submit" disabled={loading || !email} className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg">
              {loading ? 'Opening test portal…' : 'Register & Open Client Portal'}
            </button>
          </form>
        </div>
      ) : (
      <div className="max-w-md mx-auto p-6 sm:p-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-6">
        
        {error && (
          <div className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Authentication Failure</span>
              <span>{error}</span>
            </div>
          </div>
        )}

        {magicLinkSentMessage && (
          <div className="p-3.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900/60 text-xs text-emerald-700 dark:text-emerald-300 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold block">Magic Link Issued</span>
              <span>{magicLinkSentMessage}</span>
            </div>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (email) handleRequestMagicLink(email);
          }}
          className="space-y-4"
        >
          <div className="space-y-1.5">
            <label htmlFor="email" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@agency.com or name@client.com"
                required
                className="w-full pl-9 pr-4 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-colors"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || !email}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors flex items-center justify-center gap-2 shadow-sm"
          >
            {loading ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <>
                Send Magic Link <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </form>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-4 space-y-3">
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
            Have a Raw Magic Token?
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualToken}
              onChange={(e) => setManualToken(e.target.value)}
              placeholder="Paste token here..."
              className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono"
            />
            <button
              onClick={() => manualToken && handleVerifyToken(manualToken)}
              disabled={loading || !manualToken}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              Verify Token
            </button>
          </div>
        </div>
      </div>
      )}

      {!previewMode && (
        <div className="max-w-2xl mx-auto space-y-4">
          <PreviewDiagnosticsPanel
            onSelectEmail={(selected) => {
              setEmail(selected);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onRequestMagicLink={handleRequestMagicLink}
          />
          <DevMagicLinkDrawer
            onSelectToken={(tok) => handleVerifyToken(tok)}
            onRequestLink={handleRequestMagicLink}
          />
        </div>
      )}

    </div>
  );
};
