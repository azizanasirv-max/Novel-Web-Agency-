import React, { useState, useEffect } from 'react';
import {
  Layout,
  Globe,
  Lock,
  ShieldCheck,
  Plus,
  RefreshCw,
  AlertCircle,
  Building,
  CheckCircle2,
  Check
} from 'lucide-react';
import { Client, Website, Domain } from '../shared/types';

interface PortalPageProps {
  navigate: (path: string) => void;
  user: any | null;
}

export const PortalPage: React.FC<PortalPageProps> = ({ navigate, user }) => {
  const [clientInfo, setClientInfo] = useState<Client | null>(null);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New Domain Form State
  const [showDomainModal, setShowDomainModal] = useState(false);
  const [selectedWebsiteId, setSelectedWebsiteId] = useState('');
  const [newDomainName, setNewDomainName] = useState('');
  const [submittingDomain, setSubmittingDomain] = useState(false);

  const fetchPortalData = async () => {
    setLoading(true);
    setError(null);
    try {
      // 1. Fetch Client Profile
      const clientRes = await fetch('/api/portal/my-client');
      if (!clientRes.ok) {
        if (clientRes.status === 401 || clientRes.status === 403) {
          throw new Error('Access denied or no client profile linked.');
        }
        throw new Error('Failed to load organization profile.');
      }
      const clientData = await clientRes.json();
      setClientInfo(clientData.client || null);

      // 2. Fetch Client's Websites (Multi-Tenant Isolated)
      const websitesRes = await fetch('/api/portal/websites');
      if (websitesRes.ok) {
        const websitesData = await websitesRes.json();
        setWebsites(websitesData.websites || []);
        if (websitesData.websites?.length > 0) {
          setSelectedWebsiteId(websitesData.websites[0].id);
        }
      }

      // 3. Fetch Client's Domains
      const domainsRes = await fetch('/api/portal/domains');
      if (domainsRes.ok) {
        const domainsData = await domainsRes.json();
        setDomains(domainsData.domains || []);
      }
    } catch (err: any) {
      setError(err.message || 'Error loading client portal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user) {
      fetchPortalData();
    }
  }, [user]);

  const handleRegisterDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientInfo || !selectedWebsiteId || !newDomainName) return;

    setSubmittingDomain(true);
    try {
      const res = await fetch('/api/portal/domains', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          website_id: selectedWebsiteId,
          client_id: clientInfo.id,
          domain_name: newDomainName,
          is_primary: true
        })
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || 'Failed to register domain.');
      }

      setShowDomainModal(false);
      setNewDomainName('');
      await fetchPortalData();
    } catch (err: any) {
      alert(err.message || 'Domain registration failed');
    } finally {
      setSubmittingDomain(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto shadow-sm">
          <Lock className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
          Client Authentication Required
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          Please sign in with your passwordless email magic link to access your organization's website portal.
        </p>
        <button
          onClick={() => navigate('/login')}
          className="px-5 py-2.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors shadow-sm"
        >
          Go to Sign In & Sandbox
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-10">
      
      {/* Client Tenant Isolation Banner */}
      <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div className="text-xs">
            <span className="font-semibold text-slate-900 dark:text-white block sm:inline">
              Multi-Tenant Boundary Active:
            </span>{' '}
            <span className="text-slate-600 dark:text-slate-300">
              Authenticated as <strong className="text-indigo-600 dark:text-indigo-400">{user.email}</strong>. Data is strictly isolated to tenant <code className="font-mono">{user.client_id || 'AGENCY-ADMIN'}</code>.
            </span>
          </div>
        </div>

        <button
          onClick={fetchPortalData}
          disabled={loading}
          className="px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-lg hover:bg-indigo-50 transition-colors shrink-0"
        >
          Refresh Portal
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Organization Info Header */}
      {clientInfo && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold text-xl">
                <Building className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                  {clientInfo.company}
                </h1>
                <p className="text-xs text-slate-500">
                  Contact: {clientInfo.name} ({clientInfo.contact_email})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-slate-400">Tenant ID: {clientInfo.id}</span>
              <span className="px-2.5 py-1 text-xs font-semibold rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400">
                {clientInfo.status}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs pt-1">
            <div>
              <span className="text-slate-400 block">Managed Websites:</span>
              <span className="font-semibold text-slate-900 dark:text-white text-base font-mono tabular-nums">
                {websites.length} Sites
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Configured Custom Domains:</span>
              <span className="font-semibold text-slate-900 dark:text-white text-base font-mono tabular-nums">
                {domains.length} Domains
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Security Scope:</span>
              <span className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1 mt-0.5">
                <CheckCircle2 className="w-3.5 h-3.5" /> Client Isolated D1 Scope
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Split: Websites & Domains */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        
        {/* Managed Websites Section */}
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layout className="w-5 h-5 text-indigo-500" /> Managed Client Websites
            </h2>
            <span className="text-xs text-slate-500">Tenant-Scoped</span>
          </div>

          {websites.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">No websites provisioned for this organization yet.</div>
          ) : (
            <div className="space-y-4">
              {websites.map((web) => (
                <div
                  key={web.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white">{web.name}</h3>
                      <span className="text-xs font-mono text-slate-500">Slug: /{web.slug}</span>
                    </div>
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-400 uppercase">
                      {web.status}
                    </span>
                  </div>

                  <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    <span className="text-slate-400">Config:</span> {web.config_json}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Custom Domains Section */}
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Globe className="w-5 h-5 text-emerald-500" /> Custom Domains Routing
            </h2>
            <button
              onClick={() => setShowDomainModal(true)}
              disabled={websites.length === 0}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1 shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" /> Add Domain
            </button>
          </div>

          {domains.length === 0 ? (
            <div className="text-xs text-slate-500 py-8 text-center">No custom domain routing configured yet.</div>
          ) : (
            <div className="space-y-3">
              {domains.map((dom) => (
                <div
                  key={dom.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between"
                >
                  <div className="space-y-0.5">
                    <div className="text-sm font-semibold font-mono text-slate-900 dark:text-white">
                      {dom.domain_name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Primary Domain · Status: <span className="text-emerald-600 dark:text-emerald-400 font-medium">{dom.status}</span>
                    </div>
                  </div>

                  <span className="px-2 py-1 text-xs font-mono bg-emerald-50 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 rounded border border-emerald-200 dark:border-emerald-800">
                    Active D1 Route
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>

      {/* Add Domain Modal */}
      {showDomainModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-4">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              Configure Custom Domain
            </h3>

            <form onSubmit={handleRegisterDomain} className="space-y-4">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Target Website
                </label>
                <select
                  value={selectedWebsiteId}
                  onChange={(e) => setSelectedWebsiteId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  {websites.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.slug})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Domain Name
                </label>
                <input
                  type="text"
                  value={newDomainName}
                  onChange={(e) => setNewDomainName(e.target.value)}
                  placeholder="e.g. portal.myclient.com"
                  required
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowDomainModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingDomain}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors shadow-sm"
                >
                  {submittingDomain ? 'Registering...' : 'Add Domain'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};
