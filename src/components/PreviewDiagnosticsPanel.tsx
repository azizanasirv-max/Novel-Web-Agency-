import React, { useState, useEffect } from 'react';
import { Server, CheckCircle, AlertTriangle, RefreshCw, Mail, ExternalLink, UserPlus, ShieldCheck } from 'lucide-react';

interface PreviewDiagnosticsPanelProps {
  onSelectEmail: (email: string) => void;
  onRequestMagicLink: (email: string) => Promise<void>;
}

export const PreviewDiagnosticsPanel: React.FC<PreviewDiagnosticsPanelProps> = ({
  onSelectEmail,
  onRequestMagicLink
}) => {
  const [status, setStatus] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const fetchStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/dev/preview-status');
      if (res.ok) {
        const json = await res.json();
        setStatus(json);
      } else {
        // In production, this returns 404
        setStatus(null);
      }
    } catch (err) {
      console.warn('Preview status check error:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const handleCreateTestUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail || !newEmail.includes('@')) return;
    setCreatingUser(true);
    setMessage(null);
    try {
      const res = await fetch('/api/dev/register-test-client', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: newEmail, name: 'Preview Client' })
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        const text = await res.text();
        const requestId = res.headers.get('x-request-id');
        const isHtml = /<html|<!doctype html/i.test(text);
        throw new Error(
          isHtml
            ? `Preview platform rejected registration before the app API responded (HTTP ${res.status}). Check the preview host/WAF routing. Request ID: ${requestId || 'not supplied'}.`
            : `Unexpected registration response (HTTP ${res.status}). Request ID: ${requestId || 'not supplied'}.`
        );
      }
      const data = await res.json();
      if (res.ok) {
        setMessage(data.message || `User ${newEmail} is ready.`);
        setNewEmail('');
        await fetchStatus();
      } else {
        setMessage(data.message || 'Failed to create user');
      }
    } catch (err: any) {
      setMessage(err?.message || 'Network error');
    } finally {
      setCreatingUser(false);
    }
  };

  if (!status) {
    // Hidden in production or when endpoint returns 404
    return null;
  }

  const { envStatus, emailConfig, database, appUrl, configuredAppUrl } = status;

  return (
    <div className="bg-slate-900 text-slate-100 rounded-xl p-5 border border-slate-800 shadow-xl space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <Server className="w-4 h-4 text-indigo-400" />
          <h3 className="text-sm font-semibold text-white">Preview Environment & Email Diagnostics</h3>
        </div>
        <button
          onClick={fetchStatus}
          disabled={loading}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          title="Refresh diagnostics"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Preview URL & Environment Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="p-3 bg-slate-950/70 rounded-lg border border-slate-800 space-y-1">
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            Configured Preview URL (APP_URL):
          </div>
          <div className="font-mono text-indigo-300 break-all text-[11px]">
            {appUrl}
          </div>
          {!configuredAppUrl ? (
            <span className="text-[10px] text-amber-400 block">
              ⚠️ APP_URL is not set in .env. Links will default to localhost.
            </span>
          ) : (
            <span className="text-[10px] text-emerald-400 flex items-center gap-1">
              <CheckCircle className="w-3 h-3" /> Magic links will point directly to this preview domain.
            </span>
          )}
        </div>

        <div className="p-3 bg-slate-950/70 rounded-lg border border-slate-800 space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
            Environment Secrets Readiness:
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="flex items-center gap-1.5">
              {envStatus?.APP_URL ? (
                <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="text-slate-300">APP_URL</span>
            </div>
            <div className="flex items-center gap-1.5">
              {envStatus?.RESEND_API_KEY ? (
                <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="text-slate-300">RESEND_API_KEY</span>
            </div>
            <div className="flex items-center gap-1.5">
              {envStatus?.EMAIL_FROM ? (
                <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <span className="text-slate-300">EMAIL_FROM</span>
            </div>
            <div className="flex items-center gap-1.5">
              {envStatus?.RATE_LIMIT_SECRET ? (
                <CheckCircle className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <CheckCircle className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              )}
              <span className="text-slate-300">RATE_LIMIT_SECRET</span>
            </div>
          </div>
        </div>
      </div>

      {/* Mode Indicator */}
      <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 flex items-center justify-between text-xs">
        <div className="flex items-center gap-2">
          {emailConfig?.configured ? (
            <>
              <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-emerald-300 font-medium">Real Email Delivery Active</span>
              <span className="text-slate-500 text-[11px]">(Sender: {emailConfig.sender})</span>
            </>
          ) : (
            <>
              <div className="w-2 h-2 rounded-full bg-amber-400" />
              <span className="text-amber-300 font-medium">Dev Sandbox Mode</span>
              <span className="text-slate-400 text-[11px]">(Set RESEND_API_KEY to send real emails)</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-slate-400 text-[11px]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>DB: {database?.status} ({database?.userCount} users)</span>
        </div>
      </div>

      {/* Add Real Test User Form */}
      <div className="pt-1">
        <form onSubmit={handleCreateTestUser} className="space-y-2">
          <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Register a Client Test Account:</span>
          </div>
          <div className="flex gap-2">
            <input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="e.g. your-email@gmail.com"
              className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-700 bg-slate-950 text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="submit"
              disabled={creatingUser || !newEmail}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
            >
              {creatingUser ? <RefreshCw className="w-3 h-3 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
              Register Client
            </button>
          </div>
          {message && (
            <div className="text-[11px] text-indigo-300 bg-indigo-950/40 p-1.5 rounded border border-indigo-800/40">
              {message}
            </div>
          )}
        </form>
      </div>

      {/* Quick Select Existing Seed Users */}
      <div className="space-y-1.5 pt-1">
        <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
          Quick-Select Registered Users to Test Magic Link:
        </div>
        <div className="flex flex-wrap gap-1.5">
          {status.testUsers?.map((u: any) => (
            <button
              key={u.id}
              onClick={() => onSelectEmail(u.email)}
              className="px-2.5 py-1 text-xs rounded-md bg-slate-800 hover:bg-slate-750 border border-slate-700 text-slate-200 hover:text-white hover:border-indigo-500/50 transition-colors flex items-center gap-1"
            >
              <Mail className="w-3 h-3 text-slate-400" />
              <span>{u.email}</span>
              <span className="text-[10px] text-indigo-400 ml-1">({u.role})</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
