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
  Check,
  Send,
  DollarSign,
  Briefcase,
  FileText
} from 'lucide-react';
import { Client, Website, Domain, Project, Payment, ClientRequest, WebsiteHandover, ClientService, ProjectUpdate } from '../shared/types';

interface PortalPageProps {
  navigate: (path: string) => void;
  user: any | null;
}

export const PortalPage: React.FC<PortalPageProps> = ({ navigate, user }) => {
  const [activeTab, setActiveTab] = useState<'dashboard' | 'services' | 'websites' | 'requests' | 'billing' | 'handover'>('dashboard');

  const [clientInfo, setClientInfo] = useState<Client | null>(null);
  const [websites, setWebsites] = useState<Website[]>([]);
  const [domains, setDomains] = useState<Domain[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectUpdates, setProjectUpdates] = useState<(ProjectUpdate & { project_name?: string })[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [requests, setRequests] = useState<ClientRequest[]>([]);
  const [handovers, setHandovers] = useState<WebsiteHandover[]>([]);
  const [clientServices, setClientServices] = useState<ClientService[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New Domain Modal
  const [showDomainModal, setShowDomainModal] = useState(false);
  const [selectedWebsiteId, setSelectedWebsiteId] = useState('');
  const [newDomainName, setNewDomainName] = useState('');

  // New Request Form
  const [reqTitle, setReqTitle] = useState('');
  const [reqDesc, setReqDesc] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  const fetchPortalData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [clientRes, webRes, domRes, projRes, payRes, reqRes, handRes, servicesRes, updatesRes] = await Promise.all([
        fetch('/api/portal/my-client'),
        fetch('/api/portal/websites'),
        fetch('/api/portal/domains'),
        fetch('/api/portal/projects'),
        fetch('/api/portal/payments'),
        fetch('/api/portal/client-requests'),
        fetch('/api/portal/website-handovers'),
        fetch('/api/portal/my-services'),
        fetch('/api/portal/project-updates')
      ]);

      if (clientRes.ok) {
        const d = await clientRes.json();
        setClientInfo(d.client || null);
      }
      if (webRes.ok) {
        const d = await webRes.json();
        setWebsites(d.websites || []);
        if (d.websites?.length > 0 && !selectedWebsiteId) {
          setSelectedWebsiteId(d.websites[0].id);
        }
      }
      if (domRes.ok) {
        const d = await domRes.json();
        setDomains(d.domains || []);
      }
      if (projRes.ok) {
        const d = await projRes.json();
        setProjects(d.projects || []);
      }
      if (payRes.ok) {
        const d = await payRes.json();
        setPayments(d.payments || []);
      }
      if (reqRes.ok) {
        const d = await reqRes.json();
        setRequests(d.requests || []);
      }
      if (servicesRes.ok) { const d = await servicesRes.json(); setClientServices(d.client_services || []); }
      if (updatesRes.ok) { const d = await updatesRes.json(); setProjectUpdates(d.updates || []); }
      if (handRes.ok) {
        const d = await handRes.json();
        setHandovers(d.handovers || []);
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
      if (!res.ok) throw new Error(data.message || 'Failed to register domain');
      setShowDomainModal(false);
      setNewDomainName('');
      await fetchPortalData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingReq(true);
    try {
      const res = await fetch('/api/portal/client-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          website_id: selectedWebsiteId || null,
          title: reqTitle,
          description: reqDesc
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to submit request');
      setReqTitle('');
      setReqDesc('');
      await fetchPortalData();
      alert('Change request submitted successfully to agency engineering team!');
    } catch (err: any) {
      alert(err.message);
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleRequestExport = async (websiteId: string) => {
    try {
      const res = await fetch(`/api/portal/websites/${websiteId}/export-request`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Export request failed');
      alert(data.message);
      await fetchPortalData();
    } catch (err: any) {
      alert(err.message);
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
          Go to Sign In
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      
      {/* Client Tenant Isolation Banner */}
      <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div className="text-xs">
            <span className="font-semibold text-slate-900 dark:text-white block sm:inline">
              Secure client workspace:
            </span>{' '}
            <span className="text-slate-600 dark:text-slate-300">
              Authenticated as <strong className="text-indigo-600 dark:text-indigo-400">{user.email}</strong>. Your workspace is private to your organization.
            </span>
          </div>
        </div>

        <button
          onClick={fetchPortalData}
          disabled={loading}
          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh Data
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-3">
          <AlertCircle className="w-5 h-5 text-red-500 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto space-x-2 border-b border-slate-200 dark:border-slate-800 pb-2 text-xs font-medium">
        {[
          { id: 'dashboard', label: 'Overview & Organization', icon: Building },
          { id: 'services', label: `My Services (${clientServices.length})`, icon: Briefcase },
          { id: 'websites', label: `My Websites (${websites.length})`, icon: Globe },
          { id: 'requests', label: `Change Requests (${requests.length})`, icon: Send },
          { id: 'billing', label: `Billing & Subscriptions (${payments.length})`, icon: DollarSign },
          { id: 'handover', label: 'Website Ownership & Handovers', icon: ShieldCheck }
        ].map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors whitespace-nowrap ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: DASHBOARD */}
      {activeTab === 'dashboard' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
              <div className="text-xs text-slate-500 font-medium">Organization / Company</div>
              <div className="text-xl font-bold text-slate-900 dark:text-white">{clientInfo?.company || 'Loading...'}</div>
              <div className="text-xs font-mono text-slate-400">{clientInfo?.contact_email}</div>
            </div>

            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
              <div className="text-xs text-slate-500 font-medium">Active Websites</div>
              <div className="text-2xl font-bold font-mono text-indigo-600 dark:text-indigo-400">{websites.length}</div>
              <div className="text-xs text-slate-400">Website delivery managed by Novel Web Agency</div>
            </div>

            <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
              <div className="text-xs text-slate-500 font-medium">Active Maintenance Plan</div>
              <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">{payments.filter(p => p.payment_type === 'maintenance_subscription' && p.status === 'succeeded').length > 0 ? `${(payments.filter(p => p.payment_type === 'maintenance_subscription' && p.status === 'succeeded').reduce((sum, p) => sum + p.amount_cents, 0) / 100).toFixed(2)}` : 'Not set'}</div>
              <div className="text-xs text-slate-400">{payments.some(p => p.payment_type === 'maintenance_subscription' && p.status === 'succeeded') ? 'Recorded successful maintenance payments' : 'No active maintenance payment recorded'}</div>
            </div>
          </div>

          <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Active Delivery Projects</h3>
            <div className="space-y-3">
              {projects.map(proj => (
                <div key={proj.id} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between gap-3 text-xs">
                  <div><span className="font-semibold text-slate-900 dark:text-white">{proj.name}</span><div className="text-slate-500">Setup status: {proj.setup_payment_status}{proj.due_date ? ` · Due ${proj.due_date}` : ''} · Priority: {proj.priority || 'normal'}</div></div>
                  <span className="px-2.5 py-1 rounded font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 uppercase">{proj.status}</span>
                </div>
              ))}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3"><h4 className="text-sm font-semibold">Agency project updates</h4>
                {projectUpdates.map(u=><div key={u.id} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-xs"><div className="flex justify-between gap-2 text-slate-500"><strong>{u.project_name || 'Project update'}</strong><span>{new Date(u.created_at).toLocaleDateString()}</span></div><p className="mt-2 whitespace-pre-wrap">{u.message}</p></div>)}
                {projectUpdates.length===0&&<p className="text-xs text-slate-500">No updates have been shared yet.</p>}
              </div>
            </div>
          </div>
        </div>
      )}


      {/* CLIENT SERVICES */}
      {activeTab === 'services' && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5">
          <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Your Agency Services</h3><p className="text-xs text-slate-500 mt-1">Services currently assigned to your organization.</p></div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {clientServices.map(service => <div key={service.id} className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold text-slate-900 dark:text-white">{service.service_name || 'Agency service'}</h4><p className="text-xs text-slate-500 capitalize">{service.service_category || 'Service'}</p></div><span className="text-[10px] uppercase font-semibold px-2 py-1 rounded bg-slate-100 dark:bg-slate-800">{service.status}</span></div>
              <div className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">{(service.agreed_price_cents / 100).toFixed(2)} USD <span className="text-xs font-normal text-slate-500">{service.billing_frequency === 'monthly' ? '/ month' : 'one-time'}</span></div>
              <p className="text-xs text-slate-500">Start date: {service.start_date}</p>
            </div>)}
            {clientServices.length === 0 && <div className="col-span-full py-10 text-center text-sm text-slate-500">No services have been assigned to your account yet. Contact Novel Web Agency if you think this is incorrect.</div>}
          </div>
        </div>
      )}

      {/* TAB 2: WEBSITES */}
      {activeTab === 'websites' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">My Websites & Domains</h3>
            <button
              onClick={() => setShowDomainModal(true)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Request Custom Domain
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {websites.map(web => {
              const siteDomains = domains.filter(d => d.website_id === web.id);
              return (
                <div key={web.id} className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="font-bold text-slate-900 dark:text-white text-base">{web.name}</h4>
                      <span className="text-xs font-mono text-indigo-600 dark:text-indigo-400">/{web.slug}</span>
                    </div>
                    <span className="px-2.5 py-0.5 rounded text-[11px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 uppercase">
                      {web.status}
                    </span>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Custom Domains</span>
                    {siteDomains.length === 0 ? (
                      <div className="text-xs text-slate-400 italic">No custom domains registered yet.</div>
                    ) : (
                      siteDomains.map(d => (
                        <div key={d.id} className="flex items-center justify-between text-xs font-mono bg-slate-50 dark:bg-slate-800/50 p-2 rounded-lg">
                          <span>{d.domain_name}</span>
                          <span className="text-emerald-600">{d.status}</span>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      onClick={() => handleRequestExport(web.id)}
                      className="px-3 py-1.5 text-xs font-semibold rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Request Ownership Transfer / Code Export
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: REQUESTS */}
      {activeTab === 'requests' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-1 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Submit Change Request</h3>
            <form onSubmit={handleCreateRequest} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Request Title</label>
                <input
                  type="text"
                  required
                  value={reqTitle}
                  onChange={e => setReqTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Update Hero Section CTA"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Detailed Description</label>
                <textarea
                  required
                  rows={4}
                  value={reqDesc}
                  onChange={e => setReqDesc(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Please update our main headline to..."
                />
              </div>
              <button
                type="submit"
                disabled={submittingReq}
                className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold shadow-sm transition-colors"
              >
                {submittingReq ? 'Submitting...' : 'Submit Change Request'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-2 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Request History & Agency Responses</h3>
            <div className="space-y-4">
              {requests.length === 0 ? (
                <div className="text-xs text-slate-400 italic">No change requests submitted yet.</div>
              ) : (
                requests.map(req => (
                  <div key={req.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900 dark:text-white text-sm">{req.title}</span>
                      <span className="px-2.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800 uppercase">
                        {req.status}
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">{req.description}</p>
                    {req.agency_response && (
                      <div className="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 text-indigo-900 dark:text-indigo-200">
                        <span className="font-semibold block mb-0.5">Agency Response:</span>
                        {req.agency_response}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: BILLING */}
      {activeTab === 'billing' && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Invoices & Subscription Billing</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Payment ID</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3">Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map(pay => (
                  <tr key={pay.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 font-mono">
                    <td className="py-3 px-3 text-indigo-600">{pay.id}</td>
                    <td className="py-3 px-3 uppercase text-[11px]">{pay.payment_type}</td>
                    <td className="py-3 px-3 font-bold text-emerald-600">${(pay.amount_cents / 100).toFixed(2)} {pay.currency}</td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">
                        {pay.status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-400">{new Date(pay.created_at).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 5: HANDOVER */}
      {activeTab === 'handover' && (
        <div className="p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Website Ownership & Domain Handovers</h3>
          <div className="space-y-4">
            {handovers.length === 0 ? (
              <div className="text-xs text-slate-400 italic">No handover records initialized yet.</div>
            ) : (
              handovers.map(h => (
                <div key={h.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-white font-mono">{h.domain_ownership_info}</span>
                    <span className="px-2.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">
                      {h.handover_status}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Add Domain Modal */}
      {showDomainModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-6 border border-slate-200 dark:border-slate-800 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Request Custom Domain</h3>
            <form onSubmit={handleRegisterDomain} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Select Website</label>
                <select
                  value={selectedWebsiteId}
                  onChange={e => setSelectedWebsiteId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                >
                  {websites.map(w => (
                    <option key={w.id} value={w.id}>{w.name} (/{w.slug})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Domain Name</label>
                <input
                  type="text"
                  required
                  value={newDomainName}
                  onChange={e => setNewDomainName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white font-mono"
                  placeholder="myclientdomain.com"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowDomainModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Register Domain
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};
