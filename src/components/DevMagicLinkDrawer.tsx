import React, { useState, useEffect } from 'react';
import { Mail, Key, ArrowRight, RefreshCw, CheckCircle, UserCheck } from 'lucide-react';

interface DevMagicLinkDrawerProps {
  onSelectToken: (token: string) => void;
  onRequestLink: (email: string) => Promise<void>;
}

export const DevMagicLinkDrawer: React.FC<DevMagicLinkDrawerProps> = ({
  onSelectToken,
  onRequestLink
}) => {
  const [tokens, setTokens] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [requesting, setRequesting] = useState<string | null>(null);

  const fetchDevTokens = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/auth/dev-magic-links');
      if (res.ok) {
        const json = await res.json();
        setTokens(json.tokens || []);
      }
    } catch (err) {
      console.error('Failed to fetch dev magic links:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDevTokens();
  }, []);

  const handleQuickLogin = async (email: string) => {
    setRequesting(email);
    try {
      await onRequestLink(email);
      await fetchDevTokens();
    } finally {
      setRequesting(null);
    }
  };

  return (
    <div className="bg-slate-900 text-slate-100 rounded-xl p-5 border border-slate-800 shadow-xl space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full bg-emerald-400" />
          <h3 className="text-sm font-semibold text-white">Development Email & Magic Link Sandbox</h3>
        </div>
        <button
          onClick={fetchDevTokens}
          disabled={loading}
          className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          title="Refresh pending tokens"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <p className="text-xs text-slate-400 leading-relaxed">
        Passwordless authentication is enforced. In local dev mode, magic links are captured here for instant 1-click authentication testing across seeded roles.
      </p>

      {/* Preset Dev Roles */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
          Quick-Generate Magic Link by Role:
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            onClick={() => handleQuickLogin('admin@nexusweb.agency')}
            disabled={requesting === 'admin@nexusweb.agency'}
            className="flex flex-col text-left p-2.5 rounded-lg bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-indigo-500/50 transition-colors"
          >
            <span className="text-xs font-semibold text-indigo-400 flex items-center justify-between">
              Agency Admin
              {requesting === 'admin@nexusweb.agency' && <RefreshCw className="w-3 h-3 animate-spin" />}
            </span>
            <span className="text-[11px] text-slate-300 truncate">admin@nexusweb.agency</span>
          </button>

          <button
            onClick={() => handleQuickLogin('sarah@acme.com')}
            disabled={requesting === 'sarah@acme.com'}
            className="flex flex-col text-left p-2.5 rounded-lg bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-emerald-500/50 transition-colors"
          >
            <span className="text-xs font-semibold text-emerald-400 flex items-center justify-between">
              Client A (Acme Corp)
              {requesting === 'sarah@acme.com' && <RefreshCw className="w-3 h-3 animate-spin" />}
            </span>
            <span className="text-[11px] text-slate-300 truncate">sarah@acme.com</span>
          </button>

          <button
            onClick={() => handleQuickLogin('marcus@zenithtech.io')}
            disabled={requesting === 'marcus@zenithtech.io'}
            className="flex flex-col text-left p-2.5 rounded-lg bg-slate-800 hover:bg-slate-750 border border-slate-700 hover:border-blue-500/50 transition-colors"
          >
            <span className="text-xs font-semibold text-blue-400 flex items-center justify-between">
              Client B (Zenith)
              {requesting === 'marcus@zenithtech.io' && <RefreshCw className="w-3 h-3 animate-spin" />}
            </span>
            <span className="text-[11px] text-slate-300 truncate">marcus@zenithtech.io</span>
          </button>
        </div>
      </div>

      {/* Captured Pending Magic Links */}
      <div className="space-y-2 pt-2">
        <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider flex items-center justify-between">
          <span>Captured Magic Tokens in Database ({tokens.length}):</span>
        </div>

        {tokens.length === 0 ? (
          <div className="text-xs text-slate-500 italic p-3 bg-slate-950/50 rounded-lg border border-slate-800 text-center">
            No active tokens pending. Click any preset role button above to request a link.
          </div>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {tokens.map((tok) => (
              <div
                key={tok.id}
                className="flex items-center justify-between p-2.5 bg-slate-950 rounded-lg border border-slate-800 hover:border-indigo-500/40 transition-colors text-xs"
              >
                <div className="flex flex-col min-w-0 pr-2">
                  <span className="font-medium text-slate-200 truncate">{tok.email}</span>
                  <span className="text-[10px] font-mono text-slate-500">
                    Expires: {new Date(tok.expires_at).toLocaleTimeString()}
                  </span>
                </div>
                <button
                  onClick={() => onSelectToken(tok.token || tok.id)}
                  className="px-2.5 py-1 text-[11px] font-semibold text-indigo-300 hover:text-white bg-indigo-950/80 hover:bg-indigo-600 rounded border border-indigo-700/50 transition-colors shrink-0 flex items-center gap-1"
                >
                  Verify Link <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
