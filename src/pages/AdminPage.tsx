import React, { useState, useEffect } from 'react';
import { WorkspaceShell } from '../components/WorkspaceShell';
import {
  Shield,
  Users,
  Globe,
  Database,
  Plus,
  RefreshCw,
  AlertTriangle,
  Lock,
  FileText,
  DollarSign,
  Briefcase,
  CheckCircle,
  Clock,
  Send,
  Trash2,
  ArrowRight,
  Settings
} from 'lucide-react';
import { Prospect, Project, Payment, ClientRequest, Service, ClientService, ProjectUpdate } from '../shared/types';
import { ProductionWorkspacePage } from './ProductionWorkspacePage';
import { IntegrationsStoragePage } from './IntegrationsStoragePage';

interface AdminPageProps {
  navigate: (path: string) => void;
  user: any | null;
  onLogout?: () => void;
}

export const AdminPage: React.FC<AdminPageProps> = ({ navigate, user, onLogout }) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'prospects' | 'clients' | 'orders' | 'services' | 'websites' | 'production-engine' | 'integrations-storage' | 'projects' | 'payments' | 'requests' | 'settings'>('overview');
  
  const [overview, setOverview] = useState<any>(null);
  const [clients, setClients] = useState<any[]>([]);
  const [websites, setWebsites] = useState<any[]>([]);
  const [websiteBuilds, setWebsiteBuilds] = useState<Record<string, any[]>>({});
  const [prospects, setProspects] = useState<Prospect[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [projectUpdates, setProjectUpdates] = useState<ProjectUpdate[]>([]);
  const [projectDueDate, setProjectDueDate] = useState('');
  const [projectPriority, setProjectPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>('normal');
  const [projectInternalNotes, setProjectInternalNotes] = useState('');
  const [projectUpdateMessage, setProjectUpdateMessage] = useState('');
  const [projectUpdateVisibility, setProjectUpdateVisibility] = useState<'client' | 'internal'>('client');
  const [projectOperationsMessage, setProjectOperationsMessage] = useState<string | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [requests, setRequests] = useState<ClientRequest[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [clientServices, setClientServices] = useState<ClientService[]>([]);
  const [serviceClientId, setServiceClientId] = useState('');
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [serviceCategory, setServiceCategory] = useState<'website' | 'maintenance' | 'design' | 'other'>('website');
  const [servicePrice, setServicePrice] = useState('');
  const [assignmentPrice, setAssignmentPrice] = useState('');
  const [assignmentFrequency, setAssignmentFrequency] = useState<'one_time' | 'monthly'>('one_time');
  const [serviceFrequency, setServiceFrequency] = useState<'one_time' | 'monthly'>('one_time');
  const [serviceMessage, setServiceMessage] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // New Prospect Modal
  const [showAddProspect, setShowAddProspect] = useState(false);
  const [newBiz, setNewBiz] = useState('');
  const [newContact, setNewContact] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newNotes, setNewNotes] = useState('');
  // Client onboarding form
  const [clientName, setClientName] = useState('');
  const [clientCompany, setClientCompany] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [creatingClient, setCreatingClient] = useState(false);
  const [clientActionMessage, setClientActionMessage] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<{ name: string; email: string; url: string; expiresAt: string } | null>(null);
  const [invitationCopied, setInvitationCopied] = useState(false);
  const [websiteClientId, setWebsiteClientId] = useState('');
  const [websiteName, setWebsiteName] = useState('');
  const [websiteSlug, setWebsiteSlug] = useState('');
  const [websiteMessage, setWebsiteMessage] = useState<string | null>(null);
  const [paymentClientId, setPaymentClientId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentType, setPaymentType] = useState<'setup' | 'maintenance_subscription'>('setup');
  const [paymentStatus, setPaymentStatus] = useState<'pending' | 'succeeded' | 'failed'>('succeeded');
  const [paymentMessage, setPaymentMessage] = useState<string | null>(null);
  const [whopCheckoutLinks, setWhopCheckoutLinks] = useState({ setup: '', growth: '', essential: '' });
  const [whopLinksMessage, setWhopLinksMessage] = useState<string | null>(null);
  const [savingWhopLinks, setSavingWhopLinks] = useState(false);
  const [contracts, setContracts] = useState<any[]>([]);
  const [orderPackages,setOrderPackages]=useState<any[]>([]); const [orders,setOrders]=useState<any[]>([]); const [hostingCancellations,setHostingCancellations]=useState<any[]>([]); const [orderMessage,setOrderMessage]=useState(''); const [orderBusy,setOrderBusy]=useState(false);
  const [contractClientId, setContractClientId] = useState('');
  const [contractUrl, setContractUrl] = useState('');
  const [contractTitle, setContractTitle] = useState('Website Services Agreement');
  const [contractNote, setContractNote] = useState('');
  const [contractMessage, setContractMessage] = useState('');
  const [contractBusy, setContractBusy] = useState(false);



  // New Project Modal
  const [showAddProject, setShowAddProject] = useState(false);
  const [projClientId, setProjClientId] = useState('');
  const [projName, setProjName] = useState('');

  const fetchAllData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, clRes, webRes, prosRes, projRes, payRes, reqRes, whopLinksRes, orderPackagesRes, ordersRes] = await Promise.all([
        fetch('/api/admin/overview'),
        fetch('/api/admin/clients'),
        fetch('/api/admin/websites'),
        fetch('/api/admin/prospects'),
        fetch('/api/admin/projects'),
        fetch('/api/admin/payments'),
        fetch('/api/admin/client-requests'),
        fetch('/api/admin/whop-checkout-links'),
        fetch('/api/admin/order-packages'), fetch('/api/admin/orders')
      ]);

      if (ovRes.ok) {
        const d = await ovRes.json();
        setOverview(d.metrics);
      }
      if (clRes.ok) {
        const d = await clRes.json();
        setClients(d.clients || []);
      }
      if (webRes.ok) {
        const d = await webRes.json();
        const websiteList = d.websites || [];
        setWebsites(websiteList);
        const buildEntries = await Promise.all(websiteList.map(async (site: any) => {
          const response = await fetch('/api/admin/websites/' + encodeURIComponent(site.id) + '/builds');
          if (!response.ok) return [site.id, []] as const;
          const payload = await response.json();
          return [site.id, payload.builds || []] as const;
        }));
        setWebsiteBuilds(Object.fromEntries(buildEntries));
      }
      if (prosRes.ok) {
        const d = await prosRes.json();
        setProspects(d.prospects || []);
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
      if (orderPackagesRes.ok) { const d=await orderPackagesRes.json(); setOrderPackages((d.packages||[]).map((p:any)=>({...p,price_usd:(p.price_cents/100).toFixed(2)}))); }
      if (ordersRes.ok) { const d=await ordersRes.json(); setOrders(d.orders||[]); } const hcRes=await fetch('/api/admin/hosting-cancellations'); if(hcRes.ok){const hc=await hcRes.json();setHostingCancellations(hc.requests||[]);}
      if (whopLinksRes.ok) {
        const d = await whopLinksRes.json();
        const values = Object.fromEntries((d.links || []).map((item: any) => [item.plan_key, item.checkout_url || '']));
        setWhopCheckoutLinks({ setup: values.setup || '', growth: values.growth || '', essential: values.essential || '' });
      }
      const serviceRes = await fetch('/api/admin/services');
      if (serviceRes.ok) { const d = await serviceRes.json(); setServices(d.services || []); }
    } catch (err: any) {
      setError(err.message || 'Failed to load admin data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user?.role === 'admin') {
      fetchAllData();
    }
  }, [user]);


  const fetchClientServices = async (clientId: string) => {
    setServiceClientId(clientId); setClientServices([]);
    if (!clientId) return;
    try { const res = await fetch(`/api/admin/clients/${clientId}/services`); const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Unable to load assigned services.'); setClientServices(data.client_services || []); }
    catch (err: any) { setServiceMessage(err.message || 'Unable to load assigned services.'); }
  };
  const handleCreateService = async (e: React.FormEvent) => {
    e.preventDefault(); setServiceMessage(null);
    try {
      const res = await fetch('/api/admin/services', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: serviceName, category: serviceCategory, pricing_model: serviceFrequency, base_price_cents: Math.round(Number(servicePrice || 0) * 100), currency: 'USD', is_active: true }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Service creation failed.');
      setServiceName(''); setServicePrice(''); setServiceMessage('Service added to the catalogue.'); await fetchAllData();
    } catch (err: any) { setServiceMessage(err.message || 'Service creation failed.'); }
  };
  const toggleServiceActive = async (service: Service) => {
    const res = await fetch(`/api/admin/services/${service.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_active: !service.is_active }) });
    const data = await res.json();
    if (!res.ok) { setServiceMessage(data.message || 'Unable to update service.'); return; }
    await fetchAllData();
  };
  const handleAssignService = async (e: React.FormEvent) => {
    e.preventDefault(); if (!serviceClientId || !selectedServiceId) return; setServiceMessage(null);
    const selected = services.find(s => s.id === selectedServiceId);
    try {
      const res = await fetch(`/api/admin/clients/${serviceClientId}/services`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ service_id: selectedServiceId, agreed_price_cents: Math.round(Number(assignmentPrice || 0) * 100), billing_frequency: assignmentFrequency }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Service assignment failed.');
      setServiceMessage('Service assigned to client.'); setSelectedServiceId(''); setAssignmentPrice(''); await fetchClientServices(serviceClientId);
    } catch (err: any) { setServiceMessage(err.message || 'Service assignment failed.'); }
  };
  const updateClientServiceStatus = async (assignment: ClientService, status: ClientService['status']) => {
    const res = await fetch(`/api/admin/client-services/${assignment.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    const data = await res.json(); if (!res.ok) { setServiceMessage(data.message || 'Unable to update service assignment.'); return; }
    await fetchClientServices(serviceClientId);
  };

  const assignContractLink = async (e: React.FormEvent) => {
    e.preventDefault(); setContractBusy(true); setContractMessage('');
    try {
      const res = await fetch('/api/admin/clients/' + contractClientId + '/contract', { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ signing_url:contractUrl, title:contractTitle, admin_note:contractNote }) });
      const d = await res.json(); if(!res.ok) throw new Error(d.message || 'Could not assign contract.');
      setContractMessage('Signing URL assigned to this client.'); await fetchAllData();
    } catch (err:any) { setContractMessage(err.message || 'Assignment failed.'); }
    finally { setContractBusy(false); }
  };
  const contractAction = async (id:string, action:'verify'|'reject'|'suspend'|'restore') => {
    setContractBusy(true); setContractMessage('');
    try {
      const res=await fetch('/api/admin/contracts/' + id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,admin_note:contractNote})});
      const d=await res.json(); if(!res.ok) throw new Error(d.message || 'Contract action failed.');
      setContractMessage(action==='verify'?'Contract verified.':action==='restore'?'Client progression restored.':'Client progression paused.');
      await fetchAllData();
    } catch(err:any){setContractMessage(err.message || 'Contract action failed.');}
    finally{setContractBusy(false);}
  };
  const uploadContractPdf = async (id:string, kind:'signed_pdf'|'audit_certificate', file?:File) => {
    if(!file)return;
    if(file.type!=='application/pdf'||file.size>500*1024){setContractMessage('PDF must be no larger than 500 KB.');return;}
    setContractBusy(true);setContractMessage('');
    try{
      const bytes=new Uint8Array(await file.arrayBuffer());let binary='';
      for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
      const res=await fetch('/api/admin/contracts/' + id + '/documents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({document_type:kind,filename:file.name,file_base64:btoa(binary)})});
      const d=await res.json();if(!res.ok)throw new Error(d.message || 'PDF upload failed.');
      setContractMessage(kind==='signed_pdf'?'Signed PDF uploaded for verification.':'Audit certificate uploaded.');await fetchAllData();
    }catch(err:any){setContractMessage(err.message || 'PDF upload failed.');}
    finally{setContractBusy(false);}
  };

  const updateClientStatus = async (clientId: string, status: 'active' | 'suspended' | 'archived') => {
    const res = await fetch(`/api/admin/clients/${clientId}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
    const data = await res.json(); if (!res.ok) { setClientActionMessage(data.message || 'Unable to update client status.'); return; }
    await fetchAllData();
  };

  const handleCreateProspect = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/prospects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          business_name: newBiz,
          contact_name: newContact,
          contact_email: newEmail,
          phone: newPhone,
          notes: newNotes
        })
      });
      if (!res.ok) throw new Error('Failed to create prospect');
      setShowAddProspect(false);
      setNewBiz('');
      setNewContact('');
      setNewEmail('');
      setNewPhone('');
      setNewNotes('');
      await fetchAllData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingClient(true);
    setClientActionMessage(null);
    try {
      const res = await fetch('/api/admin/clients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: clientName, company: clientCompany, contact_email: clientEmail })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to create client');
      setClientName('');
      setClientCompany('');
      setClientEmail('');
      setClientActionMessage(`Client account created for ${clientEmail}. Create a manual login link from the client list when you are ready to send it.`);
      await fetchAllData();
    } catch (err: any) {
      setClientActionMessage(err.message || 'Client creation failed.');
    } finally {
      setCreatingClient(false);
    }
  };

  const handleCreateClientLoginLink = async (client: any) => {
    setClientActionMessage(null);
    setInvitationCopied(false);
    try {
      const res = await fetch(`/api/admin/clients/${client.id}/manual-login-link`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not create the manual login link.');
      setInvitation({ name: client.name, email: client.contact_email, url: data.login_url, expiresAt: data.expires_at || '' });
      setClientActionMessage(`Manual login link created for ${client.contact_email}. Copy it from the link dialog and send it yourself.`);
      await fetchAllData();
    } catch (err: any) {
      setClientActionMessage(err.message || 'Login link could not be created.');
    }
  };

  const getInvitationEmail = () => {
    if (!invitation) return '';
    return `Hello ${invitation.name},

Your client workspace at Novel Web Agency is ready.

Use the secure button below to sign in:
OPEN YOUR CLIENT PORTAL
${invitation.url}

This invitation link:
• Expires in 12 hours
• Can only be used once
• Opens your private client workspace

If you were not expecting this invitation, you can ignore this email.

Regards,
Novel Web Agency`;
  };

  const copyInvitationEmail = async () => {
    if (!invitation) return;
    const safeUrl = invitation.url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const safeName = invitation.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;line-height:1.6"><div style="background:#0f172a;padding:28px;border-radius:16px 16px 0 0;color:#fff"><div style="font-size:12px;letter-spacing:2px;color:#a5b4fc;font-weight:700">NOVEL WEB AGENCY</div><h1 style="font-size:24px;margin:12px 0 0">Your client portal is ready</h1></div><div style="padding:28px;border:1px solid #e2e8f0;border-top:0;border-radius:0 0 16px 16px"><p>Hello ${safeName},</p><p>Your private client workspace at Novel Web Agency is ready. Use the secure button below to sign in and view your website and project updates.</p><p style="margin:28px 0"><a href="${safeUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:9px">OPEN YOUR CLIENT PORTAL</a></p><p style="font-size:13px;color:#475569">This invitation expires in <strong>12 hours</strong> and can only be used once.</p><p style="font-size:12px;color:#64748b">If you were not expecting this invitation, you can ignore this email.</p><p style="margin-top:28px">Regards,<br><strong>Novel Web Agency</strong></p></div></div>`;
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([getInvitationEmail()], { type: 'text/plain' })
        })]);
      } else {
        await navigator.clipboard.writeText(getInvitationEmail());
      }
      setInvitationCopied(true);
    } catch {
      setClientActionMessage('Clipboard access was blocked. Use the Open Gmail Draft button to prepare the message instead.');
    }
  };

  const handleCreateWebsite = async (e: React.FormEvent) => {
    e.preventDefault();
    setWebsiteMessage(null);
    try {
      const res = await fetch('/api/admin/websites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: websiteClientId, name: websiteName, slug: websiteSlug })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Website creation failed.');
      setWebsiteMessage(`Website "${data.website.name}" created for the selected client.`);
      setWebsiteName('');
      setWebsiteSlug('');
      await fetchAllData();
    } catch (err: any) {
      setWebsiteMessage(err.message || 'Website creation failed.');
    }
  };

  const saveWhopCheckoutLinks = async (e: React.FormEvent) => {
    e.preventDefault(); setWhopLinksMessage(null); setSavingWhopLinks(true);
    try {
      const res = await fetch('/api/admin/whop-checkout-links', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ links: whopCheckoutLinks }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not save Whop checkout links.');
      setWhopLinksMessage('All three Whop checkout links were saved to the database.');
      await fetchAllData();
    } catch (err: any) { setWhopLinksMessage(err.message || 'Could not save Whop checkout links.'); }
    finally { setSavingWhopLinks(false); }
  };

  const handleCreatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setPaymentMessage(null);
    const amount = Number(paymentAmount);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setPaymentMessage('Enter the amount in cents as a positive whole number.');
      return;
    }
    try {
      const res = await fetch('/api/admin/payments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ client_id: paymentClientId, amount_cents: amount, currency: 'USD', payment_type: paymentType, status: paymentStatus })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Payment record creation failed.');
      setPaymentMessage('Payment record saved.');
      setPaymentAmount('');
      await fetchAllData();
    } catch (err: any) {
      setPaymentMessage(err.message || 'Payment record creation failed.');
    }
  };

  const handleQualifyProspect = async (prospect: Prospect) => {
    try {
      const res = await fetch('/api/admin/prospects/' + encodeURIComponent(prospect.id), {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qualification_status: 'qualified' })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not qualify prospect.');
      await fetchAllData();
    } catch (err: any) { alert(err.message || 'Could not qualify prospect.'); }
  };

  const handleConvertProspect = async (id: string) => {
    try {
      const res = await fetch(`/api/admin/prospects/${id}/convert`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Conversion failed');
      alert('Prospect successfully converted to client tenant!');
      await fetchAllData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/admin/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: projClientId || clients[0]?.id,
          name: projName,
          status: 'development',
          setup_payment_status: 'pending'
        })
      });
      if (!res.ok) throw new Error('Failed to create project');
      setShowAddProject(false);
      setProjName('');
      await fetchAllData();
    } catch (err: any) {
      alert(err.message);
    }
  };


  const loadProjectOperations = async (projectId: string) => {
    setSelectedProjectId(projectId); setProjectOperationsMessage(null);
    const project = projects.find(p => p.id === projectId); if (!project) return;
    setProjectDueDate(project.due_date || ''); setProjectPriority(project.priority || 'normal');
    setProjectInternalNotes(project.internal_notes || '');
    try { const res = await fetch(`/api/admin/projects/${projectId}/updates`); const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Unable to load project history.'); setProjectUpdates(data.updates || []); }
    catch (err: any) { setProjectOperationsMessage(err.message || 'Unable to load project history.'); }
  };
  const saveProjectOperations = async () => {
    if (!selectedProjectId) return; setProjectOperationsMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${selectedProjectId}/operations`, { method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({due_date:projectDueDate || null, priority:projectPriority, internal_notes:projectInternalNotes.trim() || null}) });
      const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Unable to save project details.');
      setProjectOperationsMessage('Project operations saved.'); await fetchAllData();
    } catch (err: any) { setProjectOperationsMessage(err.message || 'Unable to save project details.'); }
  };
  const postProjectUpdate = async () => {
    if (!selectedProjectId || projectUpdateMessage.trim().length < 2) return; setProjectOperationsMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${selectedProjectId}/updates`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:projectUpdateMessage,visibility:projectUpdateVisibility})});
      const data = await res.json(); if (!res.ok) throw new Error(data.message || 'Unable to publish update.');
      setProjectUpdateMessage(''); setProjectOperationsMessage(projectUpdateVisibility === 'client' ? 'Client update published.' : 'Internal update saved.');
      await loadProjectOperations(selectedProjectId);
    } catch (err: any) { setProjectOperationsMessage(err.message || 'Unable to publish update.'); }
  };

  const handleUpdateRequestStatus = async (id: string, status: string, responseText?: string) => {
    try {
      const res = await fetch(`/api/admin/client-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, agency_response: responseText })
      });
      if (!res.ok) throw new Error('Failed to update request');
      await fetchAllData();
    } catch (err: any) {
      alert(err.message);
    }
  };

  if (!user || user.role !== 'admin') {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-amber-100 dark:bg-amber-950/80 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto shadow-sm">
          <Lock className="w-8 h-8" />
        </div>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
          Admin Role Required
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          The administrative dashboard is reserved for Agency Admins. Please sign in with an admin magic link (<code className="text-xs font-mono text-indigo-600 dark:text-indigo-400">aziza.nasir.v@gmail.com</code>).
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
    <WorkspaceShell mode="admin" user={user} onLogout={onLogout} activeSection={activeTab}
      onSelect={(id) => setActiveTab(id as typeof activeTab)} onRefresh={fetchAllData} loading={loading}
      items={[
        { id: 'overview', label: 'Overview', icon: Shield },
        { id: 'prospects', label: 'Prospects', icon: Users, count: prospects.length },
        { id: 'clients', label: 'Clients', icon: Users, count: clients.length },
        { id: 'orders', label: 'Client orders', icon: FileText, count: orders.length },
        { id: 'services', label: 'Services', icon: Briefcase, count: services.length },
        { id: 'websites', label: 'Websites', icon: Globe, count: websites.length },
        { id: 'production-engine', label: 'Production Engine', icon: Globe, count: websites.length },
        { id: 'integrations-storage', label: 'Integrations & Storage', icon: Database },
        { id: 'projects', label: 'Projects', icon: Briefcase, count: projects.length },
        { id: 'payments', label: 'Payments', icon: DollarSign, count: payments.length },
        { id: 'requests', label: 'Requests', icon: Send, count: requests.length },
        { id: 'settings', label: 'Settings', icon: Settings }
      ]}>
      <div className="flex flex-wrap items-end justify-between gap-4 mb-7">
        <div><div className="flex items-center gap-2 text-[10px] font-bold text-emerald-700 uppercase tracking-[.16em]"><Shield className="w-4 h-4"/> Agency operations</div>
          <h1 className="text-3xl font-extrabold text-slate-900 dark:text-white mt-2">Agency workspace</h1>
          <p className="mt-2 text-sm text-slate-500">Manage clients, delivery and operations from one secure workspace.</p></div>
        <button onClick={() => setShowAddProspect(true)} className="px-4 py-2.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg flex items-center gap-2 shadow-sm"><Plus className="w-4 h-4"/> Add prospect</button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-center gap-3">
          <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Total Prospects</div>
              <div className="text-2xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
                {overview?.total_prospects ?? prospects.length}
              </div>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Qualified Pipeline</div>
              <div className="text-2xl font-bold font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">
                {overview?.qualified_prospects ?? prospects.filter(p => p.qualification_status === 'qualified').length}
              </div>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Active Clients</div>
              <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                {overview?.active_clients ?? clients.length}
              </div>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Active Projects</div>
              <div className="text-2xl font-bold font-mono text-blue-600 dark:text-blue-400 tabular-nums">
                {overview?.active_projects ?? projects.length}
              </div>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Published Sites</div>
              <div className="text-2xl font-bold font-mono text-purple-600 dark:text-purple-400 tabular-nums">
                {overview?.published_websites ?? websites.length}
              </div>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
              <div className="text-xs font-medium text-slate-500">Estimated Monthly Recurring Revenue</div>
              <div className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                ${overview?.mrr_usd ?? 0}/mo
              </div>
              <div className="text-[10px] text-slate-500">Based on each client's latest successful maintenance payment; cancellations are not yet synchronized from a payment provider.</div>
            </div>
          </div>

        </div>
      )}

      {/* TAB 2: PROSPECTS */}
      {activeTab === 'prospects' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Sales Pipeline & Prospects</h3>
            <button
              onClick={() => setShowAddProspect(true)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Add Prospect
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Business / Contact</th>
                  <th className="py-3 px-3">Email & Phone</th>
                  <th className="py-3 px-3">Website Status</th>
                  <th className="py-3 px-3">Qualification</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {prospects.map(p => (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-3 font-medium text-slate-900 dark:text-white">
                      <div>{p.business_name}</div>
                      <div className="text-[11px] text-slate-500 font-normal">{p.contact_name}</div>
                    </td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-300">
                      <div>{p.contact_email}</div>
                      <div className="text-[11px] text-slate-400">{p.phone || 'No phone'}</div>
                    </td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase">
                        {p.website_status}
                      </span>
                    </td>
                    <td className="py-3 px-3">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold uppercase ${
                        p.qualification_status === 'converted'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : p.qualification_status === 'qualified'
                          ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                          : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}>
                        {p.qualification_status}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right">
                      {p.qualification_status === 'converted' ? (
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold text-[11px]">Converted</span>
                      ) : p.qualification_status === 'qualified' ? (
                        <button onClick={() => handleConvertProspect(p.id)} className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-medium text-xs shadow-sm">Convert to Client</button>
                      ) : (
                        <button onClick={() => handleQualifyProspect(p)} className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-medium text-xs shadow-sm">Mark Qualified</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CLIENTS */}
      {activeTab === 'clients' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Accounts & Invitations</h3>
            <span className="text-xs text-slate-500">{clients.length} client accounts</span>
          </div>
          <form onSubmit={handleCreateClient} className="grid grid-cols-1 md:grid-cols-4 gap-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <input required minLength={2} value={clientName} onChange={e => setClientName(e.target.value)} placeholder="Contact person" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <input required minLength={2} value={clientCompany} onChange={e => setClientCompany(e.target.value)} placeholder="Company name" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <input required type="email" value={clientEmail} onChange={e => setClientEmail(e.target.value)} placeholder="Client email address" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <button disabled={creatingClient} type="submit" className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50">{creatingClient ? 'Creating…' : 'Create Client Account'}</button>
          </form>
          {clientActionMessage && <div role="status" className="text-xs p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">{clientActionMessage}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Company</th>
                  <th className="py-3 px-3">Contact Person</th>
                  <th className="py-3 px-3">Contact Email</th>
                  <th className="py-3 px-3">Websites</th>
                  <th className="py-3 px-3">Client status</th>
                  <th className="py-3 px-3">Onboarding stage</th>
                  <th className="py-3 px-3">Access</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {clients.map(c => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{c.company}</td>
                    <td className="py-3 px-3 text-slate-700 dark:text-slate-300">{c.name}</td>
                    <td className="py-3 px-3 font-mono text-slate-600 dark:text-slate-400">{c.contact_email}</td>
                    <td className="py-3 px-3 font-mono">{c.website_count ?? 0}</td>
                    <td className="py-3 px-3">
                      <select aria-label={`Status for ${c.company}`} value={c.status} onChange={e => updateClientStatus(c.id, e.target.value as 'active' | 'suspended' | 'archived')} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-[11px] uppercase">
                        <option value="active">Active</option><option value="suspended">Suspended</option><option value="archived">Archived</option>
                      </select>
                    </td>
                    <td className="py-3 px-3 text-[11px] font-semibold"><span className={c.onboarding_stage === 'existing' || c.onboarding_stage === 'complete' ? 'text-emerald-700' : 'text-amber-700'}>{({invited:'Invitation sent',portfolio:'Portfolio',business_info:'Business information',contract:'Contract',contract_hold:'Contract on hold',payment:'Payment step',onboarding:'Onboarding',complete:'Onboarded',existing:'Existing client'} as Record<string,string>)[c.onboarding_stage || 'existing'] || 'Existing client'}</span></td>
                    <td className="py-3 px-3"><button onClick={() => handleCreateClientLoginLink(c)} className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold whitespace-nowrap">Create manual login link</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}



      {activeTab === 'orders' && (
        <section className="space-y-6">
          <div className="rounded-xl border bg-white p-6 space-y-4 dark:bg-slate-900"><h3 className="text-lg font-semibold">Three client package options</h3><p className="text-xs text-slate-500">Configure USD prices independently. Existing Whop settings are not changed.</p>
          <div className="grid gap-4 md:grid-cols-3">{orderPackages.map((p:any)=><div key={p.package_key} className="rounded-xl border p-4 space-y-3"><b className="capitalize">{p.package_key}</b><label className="block text-xs">Name<input value={p.name} onChange={e=>setOrderPackages((v:any[])=>v.map(x=>x.package_key===p.package_key?{...x,name:e.target.value}:x))} className="mt-1 w-full rounded border bg-transparent p-2"/></label><label className="block text-xs">Price (USD)<input type="number" min="1" step=".01" value={p.price_usd} onChange={e=>setOrderPackages((v:any[])=>v.map(x=>x.package_key===p.package_key?{...x,price_usd:e.target.value}:x))} className="mt-1 w-full rounded border bg-transparent p-2"/></label><label className="block text-xs">Description<textarea rows={3} value={p.description} onChange={e=>setOrderPackages((v:any[])=>v.map(x=>x.package_key===p.package_key?{...x,description:e.target.value}:x))} className="mt-1 w-full rounded border bg-transparent p-2"/></label></div>)}</div>
          <button disabled={orderBusy} onClick={async()=>{setOrderBusy(true);try{const res=await fetch('/api/admin/order-packages',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({packages:orderPackages.map(p=>({...p,price_cents:Math.round(Number(p.price_usd)*100)}))})});const d=await res.json();if(!res.ok)throw new Error(d.message||'Save failed');setOrderMessage('Package prices saved.');await fetchAllData();}catch(e:any){setOrderMessage(e.message);}finally{setOrderBusy(false);}}} className="rounded-lg bg-slate-950 px-5 py-3 text-xs font-semibold text-white">{orderBusy?'Saving…':'Save package prices'}</button>{orderMessage&&<p className="text-xs">{orderMessage}</p>}</div>
          <div className="rounded-xl border bg-white p-6 space-y-3 dark:bg-slate-900"><h3 className="text-lg font-semibold">Hosting cancellation requests</h3><p className="text-xs text-slate-500">Cancel the matching membership in Whop before confirming here.</p>{hostingCancellations.filter((r:any)=>r.status==='pending').map((r:any)=><div key={r.id} className="rounded-lg border p-3 text-sm"><b>{r.client_company||r.client_name}</b><p className="text-xs text-slate-500">{r.contact_email} · {r.hosting_plan_key} · {r.hosting_membership_id||'No membership ID'}</p><button onClick={async()=>{if(!window.confirm('Have you cancelled this membership in Whop?'))return;const res=await fetch('/api/admin/hosting-cancellations/'+r.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'confirmed',whop_cancelled:true})});const d=await res.json();setOrderMessage(d.message||'Update failed');await fetchAllData();}} className="mt-2 rounded bg-slate-950 px-3 py-2 text-xs text-white">Confirm cancellation after Whop</button><button onClick={async()=>{const note=window.prompt('Reason for rejection?')||'';const res=await fetch('/api/admin/hosting-cancellations/'+r.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'rejected',agency_note:note})});const d=await res.json();setOrderMessage(d.message||'Update failed');await fetchAllData();}} className="ml-2 rounded border px-3 py-2 text-xs">Reject</button></div>)}</div><div className="rounded-xl border bg-white p-6 space-y-3 dark:bg-slate-900"><h3 className="text-lg font-semibold">Client orders</h3>{orders.length===0?<p className="text-sm text-slate-500">No client orders yet.</p>:orders.map((o:any)=><article key={o.id} className="rounded-xl border p-4"><b>{o.client_company||o.client_name}</b><p className="text-xs text-slate-500">{o.contact_email} · {o.package_name_snapshot||'Package not selected'}</p><p className="mt-2 text-sm">{' {o.hosting_status||'not_started'} ({o.hosting_plan_key||'not selected'}) · {o.payment_status} · {o.project_progress}% complete</p><p className="text-xs text-slate-500">Agreement: {o.agreement_accepted_at?'Accepted':'Pending'} · Status: {o.project_status}</p>
            <form onSubmit={async e=>{e.preventDefault();const f=e.currentTarget;const value=(name:string)=>(f.elements.namedItem(name) as HTMLInputElement).value;const response=await fetch('/api/admin/orders/'+o.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_status:value('project_status'),project_progress:Number(value('project_progress')),delivery_url:value('delivery_url'),review_url:value('review_url')})});const result=await response.json();if(!response.ok){setOrderMessage(result.message||'Could not update order.');return;}setOrderMessage('Order progress and delivery details saved.');await fetchAllData();}} className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <select name="project_status" defaultValue={o.project_status} className="rounded border bg-transparent p-2 text-xs"><option value="not_started">Not started</option><option value="discovery">Discovery</option><option value="design">Design</option><option value="development">Development</option><option value="client_review">Client review</option><option value="launch">Launch</option><option value="delivered">Delivered</option></select>
              <input name="project_progress" type="number" min="0" max="100" defaultValue={o.project_progress} placeholder="Progress %" className="rounded border bg-transparent p-2 text-xs"/>
              <input name="delivery_url" type="url" defaultValue={o.delivery_url||''} placeholder="Final website HTTPS URL" className="rounded border bg-transparent p-2 text-xs"/>
              <input name="review_url" type="url" defaultValue={o.review_url||''} placeholder="Google review URL" className="rounded border bg-transparent p-2 text-xs"/>
              <button className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white sm:col-span-2 lg:col-span-3">Save order and delivery</button>
            </form></article>)}</div>
        </section>
      )}

      {/* STAGE 3: SERVICE CATALOGUE AND CLIENT ASSIGNMENTS */}
      {activeTab === 'services' && (
        <div className="space-y-6">
          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Service Catalogue</h3><p className="text-xs text-slate-500 mt-1">Create agency services. Default prices can be adjusted per client later.</p></div>
            <form onSubmit={handleCreateService} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <input required minLength={2} value={serviceName} onChange={e => setServiceName(e.target.value)} placeholder="Service name" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" />
              <select value={serviceCategory} onChange={e => setServiceCategory(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="website">Website</option><option value="maintenance">Maintenance</option><option value="design">Design</option><option value="other">Other</option></select>
              <select value={serviceFrequency} onChange={e => setServiceFrequency(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="one_time">One-time</option><option value="monthly">Monthly</option></select>
              <input type="number" min="0" step="0.01" value={servicePrice} onChange={e => setServicePrice(e.target.value)} placeholder="Default price (USD)" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" />
              <button type="submit" className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">Add Service</button>
            </form>
            <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase"><th className="py-3 px-2">Service</th><th className="py-3 px-2">Category</th><th className="py-3 px-2">Default price</th><th className="py-3 px-2">Billing</th><th className="py-3 px-2">Status</th><th className="py-3 px-2">Action</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {services.map(s => <tr key={s.id}><td className="py-3 px-2 font-semibold">{s.name}</td><td className="py-3 px-2 capitalize">{s.category}</td><td className="py-3 px-2">{s.currency} {(s.base_price_cents / 100).toFixed(2)}</td><td className="py-3 px-2">{s.pricing_model === 'monthly' ? 'Monthly' : s.pricing_model === 'custom' ? 'Custom' : 'One-time'}</td><td className="py-3 px-2">{s.is_active ? 'Active' : 'Inactive'}</td><td className="py-3 px-2"><button onClick={() => toggleServiceActive(s)} className="text-indigo-600 dark:text-indigo-400 font-semibold">{s.is_active ? 'Deactivate' : 'Activate'}</button></td></tr>)}
              {services.length === 0 && <tr><td colSpan={6} className="py-5 text-center text-slate-500">No services yet. Add your first service above.</td></tr>}
            </tbody></table></div>
          </section>
          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Assign Services to a Client</h3><p className="text-xs text-slate-500 mt-1">Assigned services will be visible in the selected client's portal.</p></div>
            <select value={serviceClientId} onChange={e => fetchClientServices(e.target.value)} className="w-full sm:max-w-sm px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="">Select a client</option>{clients.map(cl => <option key={cl.id} value={cl.id}>{cl.company} — {cl.name}</option>)}</select>
            {serviceClientId && <form onSubmit={handleAssignService} className="flex flex-col sm:flex-row gap-2"><select required value={selectedServiceId} onChange={e => { const id = e.target.value; const service = services.find(s => s.id === id); setSelectedServiceId(id); setAssignmentPrice(service ? (service.base_price_cents / 100).toFixed(2) : ''); setAssignmentFrequency(service?.pricing_model === 'monthly' ? 'monthly' : 'one_time'); }} className="flex-1 px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="">Choose service to assign</option>{services.filter(s => s.is_active && !clientServices.some(cs => cs.service_id === s.id)).map(s => <option key={s.id} value={s.id}>{s.name} — {s.currency} {(s.base_price_cents / 100).toFixed(2)}</option>)}</select><input type="number" min="0" step="0.01" required value={assignmentPrice} onChange={e => setAssignmentPrice(e.target.value)} placeholder="Agreed price USD" className="w-full sm:w-36 px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" /><select value={assignmentFrequency} onChange={e => setAssignmentFrequency(e.target.value as 'one_time' | 'monthly')} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="one_time">One-time</option><option value="monthly">Monthly</option></select><button disabled={!selectedServiceId} type="submit" className="px-4 py-2 rounded bg-indigo-600 text-white text-xs font-semibold disabled:opacity-50">Assign Service</button></form>}
            {serviceMessage && <div role="status" className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">{serviceMessage}</div>}
            {serviceClientId && <div className="space-y-2">{clientServices.map(a => <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs"><div><div className="font-semibold">{a.service_name}</div><div className="text-slate-500">{a.billing_frequency} · {(a.agreed_price_cents / 100).toFixed(2)} USD · Since {a.start_date}</div></div><select value={a.status} onChange={e => updateClientServiceStatus(a, e.target.value as ClientService['status'])} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent"><option value="active">Active</option><option value="paused">Paused</option><option value="cancelled">Cancelled</option></select></div>)}{clientServices.length === 0 && <p className="text-xs text-slate-500">No services assigned to this client yet.</p>}</div>}
          </section>
        </div>
      )}

      {/* WEBSITE MANAGEMENT */}
      {activeTab === 'production-engine' && (
        <ProductionWorkspacePage user={user} navigate={navigate} />
      )}

      {activeTab === 'integrations-storage' && <IntegrationsStoragePage />}

      {activeTab === 'websites' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Websites</h3><p className="text-xs text-slate-500 mt-1">Create a website after the prospect is qualified and converted. Every website remains linked to its client record.</p></div>
          <form onSubmit={handleCreateWebsite} className="grid grid-cols-1 md:grid-cols-4 gap-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <select required value={websiteClientId} onChange={e => setWebsiteClientId(e.target.value)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
              <option value="">Select client</option>
              {clients.map(client => <option key={client.id} value={client.id}>{client.company}</option>)}
            </select>
            <input required minLength={2} value={websiteName} onChange={e => setWebsiteName(e.target.value)} placeholder="Website name" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <input required minLength={2} pattern="[a-z0-9-]+" value={websiteSlug} onChange={e => setWebsiteSlug(e.target.value.toLowerCase())} placeholder="website-slug" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <button type="submit" disabled={clients.length === 0} className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50">Create Website</button>
          </form>
          {websiteMessage && <div role="status" className="text-xs p-3 rounded-lg bg-slate-100 dark:bg-slate-800">{websiteMessage}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase"><th className="py-3 px-3">Website</th><th className="py-3 px-3">Client</th><th className="py-3 px-3">Slug</th><th className="py-3 px-3">Status</th><th className="py-3 px-3">Deployment / client preview</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {websites.map(site => <tr key={site.id}><td className="py-3 px-3 font-semibold">{site.name}</td><td className="py-3 px-3">{clients.find(client => client.id === site.client_id)?.company || site.client_id}</td><td className="py-3 px-3 font-mono">/{site.slug}</td><td className="py-3 px-3 uppercase">{site.status}<button onClick={()=>{window.location.href='/website-editor?website_id='+encodeURIComponent(site.id);}} className="block mt-2 text-xs text-indigo-600 underline">Open production engine</button></td><td className="py-3 px-3 min-w-64 space-y-2"><div className="text-[10px] text-slate-500">Approval: {site.approval_status||"not_ready"}</div>{site.preview_url&&<a href={site.preview_url} target="_blank" rel="noreferrer" className="block text-emerald-700 dark:text-emerald-400 text-xs font-semibold underline" >Open approved preview</a>}<button onClick={async()=>{try{const response=await fetch('/api/admin/websites/'+encodeURIComponent(site.id)+'/builds',{method:'POST'});const data=await response.json();if(!response.ok)throw new Error(data.message||'Build failed');setWebsiteBuilds(v=>({...v,[site.id]:[{...data.build,preview_url:data.preview_url},...(v[site.id]||[])]}));setWebsiteMessage('Legacy client-review preview created. It is a temporary one-time link, separate from the deployed website URL.');await navigator.clipboard.writeText(data.preview_url).catch(()=>{});}catch(error:any){setWebsiteMessage(error.message);}}} className="rounded bg-indigo-600 text-white px-3 py-2 text-xs">Create temporary client-review preview</button>{(websiteBuilds[site.id]||[]).slice(0,1).map((build:any)=><div key={build.id} className="rounded border p-2 space-y-2"><div className="text-[10px]">Build #{build.build_number} · {build.status}</div><button onClick={async()=>{try{const response=await fetch('/api/admin/websites/'+site.id+'/builds/'+build.id+'/preview-link',{method:'POST'});const data=await response.json();if(!response.ok)throw new Error(data.message||'Could not create preview link');await navigator.clipboard.writeText(data.preview_url);setWebsiteBuilds(v=>({...v,[site.id]:(v[site.id]||[]).map(item=>item.id===build.id?{...item,preview_url:data.preview_url}:item)}));setWebsiteMessage('Preview link copied. Share it securely with the client.');}catch(error:any){setWebsiteMessage(error.message);}}} className="text-indigo-600 text-xs underline">Copy preview link</button>{build.preview_url&&<a href={build.preview_url} target="_blank" rel="noreferrer" className="ml-3 text-xs text-indigo-600 underline">Open preview</a>}{build.status==='ready'&&<button onClick={async()=>{const response=await fetch('/api/admin/websites/'+site.id+'/builds/'+build.id+'/internal-approve',{method:'POST'});const data=await response.json();if(!response.ok){setWebsiteMessage(data.message||'Internal approval failed');return;}setWebsiteMessage('Internal approval recorded. Send the preview link to the client for review.');await fetchAllData();}} className="ml-3 text-xs font-semibold text-emerald-700">Approve internally</button>}</div>)}</td></tr>)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PROJECTS */}
      {activeTab === 'projects' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Delivery Projects</h3>
            <button
              onClick={() => setShowAddProject(true)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> New Project
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Project Name</th>
                  <th className="py-3 px-3">Client Company</th>
                  <th className="py-3 px-3">Delivery Status</th>
                  <th className="py-3 px-3">Due Date</th><th className="py-3 px-3">Priority</th><th className="py-3 px-3">Setup Payment</th><th className="py-3 px-3">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {projects.map(proj => {
                  const client = clients.find(c => c.id === proj.client_id);
                  return (
                    <tr key={proj.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{proj.name}</td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{client?.company || proj.client_id}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 uppercase">
                          {proj.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">{proj.due_date || 'Not scheduled'}</td><td className="py-3 px-3 capitalize">{proj.priority || 'normal'}</td><td className="py-3 px-3"><span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">{proj.setup_payment_status}</span></td><td className="py-3 px-3"><button onClick={() => loadProjectOperations(proj.id)} className="px-3 py-1.5 rounded bg-indigo-600 text-white text-[11px] font-semibold">Manage</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selectedProjectId && (() => { const selected = projects.find(p => p.id === selectedProjectId); return <section className="mt-6 p-5 rounded-xl border border-indigo-200 dark:border-indigo-900 space-y-4">
            <div className="flex justify-between"><div><h4 className="font-semibold text-sm">Project operations</h4><p className="text-xs text-slate-500">{selected?.name}</p></div><button onClick={() => setSelectedProjectId('')} className="text-xs text-slate-500">Close</button></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="text-xs space-y-1 block">Due date<input type="date" value={projectDueDate} onChange={e=>setProjectDueDate(e.target.value)} className="w-full p-2 rounded border bg-transparent" /></label>
              <label className="text-xs space-y-1 block">Priority<select value={projectPriority} onChange={e=>setProjectPriority(e.target.value as any)} className="w-full p-2 rounded border bg-transparent"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
            </div>
            <label className="text-xs block space-y-1">Internal notes (agency only)<textarea rows={3} maxLength={5000} value={projectInternalNotes} onChange={e=>setProjectInternalNotes(e.target.value)} className="w-full p-3 rounded border bg-transparent" /></label>
            <div className="flex justify-end"><button onClick={saveProjectOperations} className="px-4 py-2 rounded bg-indigo-600 text-white text-xs font-semibold">Save details</button></div>
            <div className="border-t pt-4 space-y-3"><h5 className="font-semibold text-sm">Project update</h5><textarea rows={3} maxLength={5000} value={projectUpdateMessage} onChange={e=>setProjectUpdateMessage(e.target.value)} placeholder="Progress update or internal note..." className="w-full p-3 rounded border bg-transparent text-xs" /><div className="flex justify-between gap-2"><select value={projectUpdateVisibility} onChange={e=>setProjectUpdateVisibility(e.target.value as any)} className="p-2 rounded border bg-transparent text-xs"><option value="client">Visible to client</option><option value="internal">Internal only</option></select><button disabled={projectUpdateMessage.trim().length<2} onClick={postProjectUpdate} className="px-4 py-2 rounded bg-indigo-600 text-white text-xs disabled:opacity-50">Post update</button></div></div>
            {projectOperationsMessage && <p role="status" className="p-3 rounded bg-slate-100 dark:bg-slate-800 text-xs">{projectOperationsMessage}</p>}
            <div className="space-y-2"><h5 className="font-semibold text-sm">Project history</h5>{projectUpdates.map(u=><div key={u.id} className="p-3 rounded border text-xs"><div className="flex justify-between text-[10px] text-slate-500"><span>{u.visibility === 'client' ? 'Client visible' : 'Internal only'}</span><span>{new Date(u.created_at).toLocaleString()}</span></div><p className="mt-2 whitespace-pre-wrap">{u.message}</p></div>)}{projectUpdates.length===0&&<p className="text-xs text-slate-500">No updates recorded.</p>}</div>
          </section>; })()}
        </div>
      )}

      {/* TAB 5: PAYMENTS */}
      {activeTab === 'payments' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Payments & Subscriptions</h3>
          <form onSubmit={handleCreatePayment} className="grid grid-cols-1 md:grid-cols-4 gap-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <select required value={paymentClientId} onChange={e => setPaymentClientId(e.target.value)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
              <option value="">Select client</option>
              {clients.map(client => <option key={client.id} value={client.id}>{client.company}</option>)}
            </select>
            <input required type="number" min="1" step="1" value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} placeholder="Amount in cents (e.g. 25000)" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <select value={paymentType} onChange={e => setPaymentType(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="setup">Setup</option><option value="maintenance_subscription">Maintenance subscription</option></select>
            <button type="submit" disabled={clients.length === 0} className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50">Record Payment</button>
            <select value={paymentStatus} onChange={e => setPaymentStatus(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="succeeded">Succeeded</option><option value="pending">Pending</option><option value="failed">Failed</option></select>
            <span className="md:col-span-3 text-[11px] text-slate-500 self-center">Amounts are entered in the smallest currency unit. USD 250.00 = 25000 cents.</span>
          </form>
          {paymentMessage && <div role="status" className="text-xs p-3 rounded-lg bg-slate-100 dark:bg-slate-800">{paymentMessage}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Payment ID</th>
                  <th className="py-3 px-3">Client Company</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3">Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Transaction Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map(pay => {
                  const client = clients.find(c => c.id === pay.client_id);
                  return (
                    <tr key={pay.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 font-mono">
                      <td className="py-3 px-3 text-indigo-600 dark:text-indigo-400">{pay.id}</td>
                      <td className="py-3 px-3 text-slate-900 dark:text-white">{client?.company || pay.client_id}</td>
                      <td className="py-3 px-3 uppercase text-[11px]">{pay.payment_type}</td>
                      <td className="py-3 px-3 font-bold text-emerald-600">${(pay.amount_cents / 100).toFixed(2)} {pay.currency}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">
                          {pay.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-400">{pay.whop_transaction_id || 'manual_record'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-5">
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Legacy Whop checkout links</h3>
            <p className="mt-1 text-sm text-slate-500">Legacy links only. New managed-hosting subscriptions use the four verified Whop plans and order-specific checkout configurations; do not use this section to change their prices.</p>
          </div>
          <form onSubmit={saveWhopCheckoutLinks} className="space-y-4">
            {([
              ['setup', 'Website Launch', '$499.99 · one-time'],
              ['growth', 'Growth Care', '$89 · every 30 days'],
              ['essential', 'Essential Care', '$49 · every 30 days']
            ] as const).map(([key, label, price]) => (
              <label key={key} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                <span className="flex items-center justify-between gap-3"><span>{label}</span><span className="text-xs font-normal text-slate-500">{price}</span></span>
                <input type="url" required value={whopCheckoutLinks[key]} onChange={e => setWhopCheckoutLinks(v => ({ ...v, [key]: e.target.value }))} placeholder="https://whop.com/checkout/plan_…" className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
              </label>
            ))}
            <button type="submit" disabled={savingWhopLinks} className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{savingWhopLinks ? 'Saving…' : 'Save checkout links'}</button>
          </form>
          {whopLinksMessage && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">{whopLinksMessage}</p>}
        </div>
      )}

      {/* TAB 6: REQUESTS */}
      {activeTab === 'requests' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Change Requests</h3>
          <div className="space-y-4">
            {requests.map(req => {
              const client = clients.find(c => c.id === req.client_id);
              return (
                <div key={req.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white text-sm">{req.title}</span>
                      <div className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">Client: {client?.company || req.client_id}</div>
                    </div>
                    <span className="px-2.5 py-1 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 uppercase">
                      {req.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{req.description}</p>
                  
                  <div className="flex items-center gap-3 pt-2">
                    <button
                      onClick={() => handleUpdateRequestStatus(req.id, 'in_progress', 'Engineering team is reviewing your request.')}
                      className="px-3 py-1 bg-indigo-600 text-white rounded text-xs font-medium hover:bg-indigo-700"
                    >
                      Set In Progress
                    </button>
                    <button
                      onClick={() => handleUpdateRequestStatus(req.id, 'completed', 'Completed and deployed to production.')}
                      className="px-3 py-1 bg-emerald-600 text-white rounded text-xs font-medium hover:bg-emerald-700"
                    >
                      Mark Completed
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Add Prospect Modal */}
      {showAddProspect && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-6 border border-slate-200 dark:border-slate-800 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add New Sales Prospect</h3>
            <form onSubmit={handleCreateProspect} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Business Name</label>
                <input
                  type="text"
                  required
                  value={newBiz}
                  onChange={e => setNewBiz(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Acme Logistics"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Name</label>
                <input
                  type="text"
                  required
                  value={newContact}
                  onChange={e => setNewContact(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="John Doe"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Email</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={e => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="john@acmelogistics.com"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={newPhone}
                  onChange={e => setNewPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="+1-555-0199"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <textarea
                  value={newNotes}
                  onChange={e => setNewNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  rows={2}
                  placeholder="Interested in full website redesign and billing portal."
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddProspect(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Create Prospect
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Project Modal */}
      {showAddProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-6 border border-slate-200 dark:border-slate-800 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Create Client Delivery Project</h3>
            <form onSubmit={handleCreateProject} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Select Client Tenant</label>
                <select
                  value={projClientId}
                  onChange={e => setProjClientId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                >
                  {clients.map(c => (
                    <option key={c.id} value={c.id}>{c.company} ({c.contact_email})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={e => setProjName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Enterprise Redesign & Portal Setup"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddProject(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {invitation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="invitation-title">
          <div className="w-full max-w-xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="bg-slate-950 px-6 py-6 text-white">
              <div className="flex items-start justify-between gap-4">
                <div><div className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-300">Client onboarding</div><h3 id="invitation-title" className="mt-2 text-2xl font-semibold">Your invitation is ready</h3><p className="mt-2 text-sm text-slate-300">A secure sign-in link has been created for {invitation.name}.</p></div>
                <button type="button" onClick={() => setInvitation(null)} aria-label="Close invitation" className="rounded-lg px-3 py-1 text-slate-300 hover:bg-white/10">✕</button>
              </div>
            </div>
            <div className="space-y-5 p-6">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Recipient</div><div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">{invitation.name}</div><div className="text-xs text-slate-500">{invitation.email}</div>
                <div className="mt-4 flex flex-wrap gap-2 text-[11px]"><span className="rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-800">12-hour expiry</span><span className="rounded-full bg-indigo-100 px-3 py-1 font-semibold text-indigo-800">Single use</span></div>
              </div>
              <div className="space-y-2"><div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Email preview</div><div className="rounded-2xl border border-slate-200 p-5 dark:border-slate-700"><div className="text-sm font-semibold text-slate-900 dark:text-white">Your Novel Web Agency client portal is ready</div><p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Hello {invitation.name}, your private client workspace is ready. Use the secure link below to sign in.</p><div className="my-4"><span className="inline-flex rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">OPEN YOUR CLIENT PORTAL</span></div><p className="break-all text-xs text-indigo-600">{invitation.url}</p><p className="mt-3 text-xs text-slate-500">This link expires in 12 hours and can only be used once.</p></div></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={copyInvitationEmail} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800">{invitationCopied ? 'Email message copied' : 'Copy email message'}</button>
                <a href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(invitation.email)}&su=${encodeURIComponent('Your Novel Web Agency client portal is ready')}&body=${encodeURIComponent(getInvitationEmail())}`} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-indigo-600 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-indigo-700">Open Gmail draft</a>
              </div>
              <p className="text-[11px] leading-5 text-slate-500">For the styled sign-in button, choose Copy formatted email, open Gmail and paste into the message body. Open Gmail draft creates a pre-addressed plain-text draft with a clickable login URL. The invitation URL is private: send it only to this recipient.</p>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
};
}{(o.total_cents/100).toFixed(2)} USD · Paid ${(o.paid_cents/100).toFixed(2)} · Remaining ${((o.total_cents-o.paid_cents)/100).toFixed(2)} · Hosting: {o.hosting_status||'not_started'} ({o.hosting_plan_key||'not selected'}) · {o.payment_status} · {o.project_progress}% complete</p><p className="text-xs text-slate-500">Agreement: {o.agreement_accepted_at?'Accepted':'Pending'} · Status: {o.project_status}</p>
            <form onSubmit={async e=>{e.preventDefault();const f=e.currentTarget;const value=(name:string)=>(f.elements.namedItem(name) as HTMLInputElement).value;const response=await fetch('/api/admin/orders/'+o.id,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({project_status:value('project_status'),project_progress:Number(value('project_progress')),delivery_url:value('delivery_url'),review_url:value('review_url')})});const result=await response.json();if(!response.ok){setOrderMessage(result.message||'Could not update order.');return;}setOrderMessage('Order progress and delivery details saved.');await fetchAllData();}} className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <select name="project_status" defaultValue={o.project_status} className="rounded border bg-transparent p-2 text-xs"><option value="not_started">Not started</option><option value="discovery">Discovery</option><option value="design">Design</option><option value="development">Development</option><option value="client_review">Client review</option><option value="launch">Launch</option><option value="delivered">Delivered</option></select>
              <input name="project_progress" type="number" min="0" max="100" defaultValue={o.project_progress} placeholder="Progress %" className="rounded border bg-transparent p-2 text-xs"/>
              <input name="delivery_url" type="url" defaultValue={o.delivery_url||''} placeholder="Final website HTTPS URL" className="rounded border bg-transparent p-2 text-xs"/>
              <input name="review_url" type="url" defaultValue={o.review_url||''} placeholder="Google review URL" className="rounded border bg-transparent p-2 text-xs"/>
              <button className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white sm:col-span-2 lg:col-span-3">Save order and delivery</button>
            </form></article>)}</div>
        </section>
      )}

      {/* STAGE 3: SERVICE CATALOGUE AND CLIENT ASSIGNMENTS */}
      {activeTab === 'services' && (
        <div className="space-y-6">
          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Service Catalogue</h3><p className="text-xs text-slate-500 mt-1">Create agency services. Default prices can be adjusted per client later.</p></div>
            <form onSubmit={handleCreateService} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <input required minLength={2} value={serviceName} onChange={e => setServiceName(e.target.value)} placeholder="Service name" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" />
              <select value={serviceCategory} onChange={e => setServiceCategory(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="website">Website</option><option value="maintenance">Maintenance</option><option value="design">Design</option><option value="other">Other</option></select>
              <select value={serviceFrequency} onChange={e => setServiceFrequency(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="one_time">One-time</option><option value="monthly">Monthly</option></select>
              <input type="number" min="0" step="0.01" value={servicePrice} onChange={e => setServicePrice(e.target.value)} placeholder="Default price (USD)" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" />
              <button type="submit" className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">Add Service</button>
            </form>
            <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase"><th className="py-3 px-2">Service</th><th className="py-3 px-2">Category</th><th className="py-3 px-2">Default price</th><th className="py-3 px-2">Billing</th><th className="py-3 px-2">Status</th><th className="py-3 px-2">Action</th></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {services.map(s => <tr key={s.id}><td className="py-3 px-2 font-semibold">{s.name}</td><td className="py-3 px-2 capitalize">{s.category}</td><td className="py-3 px-2">{s.currency} {(s.base_price_cents / 100).toFixed(2)}</td><td className="py-3 px-2">{s.pricing_model === 'monthly' ? 'Monthly' : s.pricing_model === 'custom' ? 'Custom' : 'One-time'}</td><td className="py-3 px-2">{s.is_active ? 'Active' : 'Inactive'}</td><td className="py-3 px-2"><button onClick={() => toggleServiceActive(s)} className="text-indigo-600 dark:text-indigo-400 font-semibold">{s.is_active ? 'Deactivate' : 'Activate'}</button></td></tr>)}
              {services.length === 0 && <tr><td colSpan={6} className="py-5 text-center text-slate-500">No services yet. Add your first service above.</td></tr>}
            </tbody></table></div>
          </section>
          <section className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
            <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Assign Services to a Client</h3><p className="text-xs text-slate-500 mt-1">Assigned services will be visible in the selected client's portal.</p></div>
            <select value={serviceClientId} onChange={e => fetchClientServices(e.target.value)} className="w-full sm:max-w-sm px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="">Select a client</option>{clients.map(cl => <option key={cl.id} value={cl.id}>{cl.company} — {cl.name}</option>)}</select>
            {serviceClientId && <form onSubmit={handleAssignService} className="flex flex-col sm:flex-row gap-2"><select required value={selectedServiceId} onChange={e => { const id = e.target.value; const service = services.find(s => s.id === id); setSelectedServiceId(id); setAssignmentPrice(service ? (service.base_price_cents / 100).toFixed(2) : ''); setAssignmentFrequency(service?.pricing_model === 'monthly' ? 'monthly' : 'one_time'); }} className="flex-1 px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="">Choose service to assign</option>{services.filter(s => s.is_active && !clientServices.some(cs => cs.service_id === s.id)).map(s => <option key={s.id} value={s.id}>{s.name} — {s.currency} {(s.base_price_cents / 100).toFixed(2)}</option>)}</select><input type="number" min="0" step="0.01" required value={assignmentPrice} onChange={e => setAssignmentPrice(e.target.value)} placeholder="Agreed price USD" className="w-full sm:w-36 px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs" /><select value={assignmentFrequency} onChange={e => setAssignmentFrequency(e.target.value as 'one_time' | 'monthly')} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-transparent text-xs"><option value="one_time">One-time</option><option value="monthly">Monthly</option></select><button disabled={!selectedServiceId} type="submit" className="px-4 py-2 rounded bg-indigo-600 text-white text-xs font-semibold disabled:opacity-50">Assign Service</button></form>}
            {serviceMessage && <div role="status" className="p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs">{serviceMessage}</div>}
            {serviceClientId && <div className="space-y-2">{clientServices.map(a => <div key={a.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 text-xs"><div><div className="font-semibold">{a.service_name}</div><div className="text-slate-500">{a.billing_frequency} · {(a.agreed_price_cents / 100).toFixed(2)} USD · Since {a.start_date}</div></div><select value={a.status} onChange={e => updateClientServiceStatus(a, e.target.value as ClientService['status'])} className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-transparent"><option value="active">Active</option><option value="paused">Paused</option><option value="cancelled">Cancelled</option></select></div>)}{clientServices.length === 0 && <p className="text-xs text-slate-500">No services assigned to this client yet.</p>}</div>}
          </section>
        </div>
      )}

      {/* WEBSITE MANAGEMENT */}
      {activeTab === 'production-engine' && (
        <ProductionWorkspacePage user={user} navigate={navigate} />
      )}

      {activeTab === 'integrations-storage' && <IntegrationsStoragePage />}

      {activeTab === 'websites' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div><h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Websites</h3><p className="text-xs text-slate-500 mt-1">Create a website after the prospect is qualified and converted. Every website remains linked to its client record.</p></div>
          <form onSubmit={handleCreateWebsite} className="grid grid-cols-1 md:grid-cols-4 gap-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <select required value={websiteClientId} onChange={e => setWebsiteClientId(e.target.value)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
              <option value="">Select client</option>
              {clients.map(client => <option key={client.id} value={client.id}>{client.company}</option>)}
            </select>
            <input required minLength={2} value={websiteName} onChange={e => setWebsiteName(e.target.value)} placeholder="Website name" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <input required minLength={2} pattern="[a-z0-9-]+" value={websiteSlug} onChange={e => setWebsiteSlug(e.target.value.toLowerCase())} placeholder="website-slug" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <button type="submit" disabled={clients.length === 0} className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50">Create Website</button>
          </form>
          {websiteMessage && <div role="status" className="text-xs p-3 rounded-lg bg-slate-100 dark:bg-slate-800">{websiteMessage}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead><tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase"><th className="py-3 px-3">Website</th><th className="py-3 px-3">Client</th><th className="py-3 px-3">Slug</th><th className="py-3 px-3">Status</th><th className="py-3 px-3">Deployment / client preview</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {websites.map(site => <tr key={site.id}><td className="py-3 px-3 font-semibold">{site.name}</td><td className="py-3 px-3">{clients.find(client => client.id === site.client_id)?.company || site.client_id}</td><td className="py-3 px-3 font-mono">/{site.slug}</td><td className="py-3 px-3 uppercase">{site.status}<button onClick={()=>{window.location.href='/website-editor?website_id='+encodeURIComponent(site.id);}} className="block mt-2 text-xs text-indigo-600 underline">Open production engine</button></td><td className="py-3 px-3 min-w-64 space-y-2"><div className="text-[10px] text-slate-500">Approval: {site.approval_status||"not_ready"}</div>{site.preview_url&&<a href={site.preview_url} target="_blank" rel="noreferrer" className="block text-emerald-700 dark:text-emerald-400 text-xs font-semibold underline" >Open approved preview</a>}<button onClick={async()=>{try{const response=await fetch('/api/admin/websites/'+encodeURIComponent(site.id)+'/builds',{method:'POST'});const data=await response.json();if(!response.ok)throw new Error(data.message||'Build failed');setWebsiteBuilds(v=>({...v,[site.id]:[{...data.build,preview_url:data.preview_url},...(v[site.id]||[])]}));setWebsiteMessage('Legacy client-review preview created. It is a temporary one-time link, separate from the deployed website URL.');await navigator.clipboard.writeText(data.preview_url).catch(()=>{});}catch(error:any){setWebsiteMessage(error.message);}}} className="rounded bg-indigo-600 text-white px-3 py-2 text-xs">Create temporary client-review preview</button>{(websiteBuilds[site.id]||[]).slice(0,1).map((build:any)=><div key={build.id} className="rounded border p-2 space-y-2"><div className="text-[10px]">Build #{build.build_number} · {build.status}</div><button onClick={async()=>{try{const response=await fetch('/api/admin/websites/'+site.id+'/builds/'+build.id+'/preview-link',{method:'POST'});const data=await response.json();if(!response.ok)throw new Error(data.message||'Could not create preview link');await navigator.clipboard.writeText(data.preview_url);setWebsiteBuilds(v=>({...v,[site.id]:(v[site.id]||[]).map(item=>item.id===build.id?{...item,preview_url:data.preview_url}:item)}));setWebsiteMessage('Preview link copied. Share it securely with the client.');}catch(error:any){setWebsiteMessage(error.message);}}} className="text-indigo-600 text-xs underline">Copy preview link</button>{build.preview_url&&<a href={build.preview_url} target="_blank" rel="noreferrer" className="ml-3 text-xs text-indigo-600 underline">Open preview</a>}{build.status==='ready'&&<button onClick={async()=>{const response=await fetch('/api/admin/websites/'+site.id+'/builds/'+build.id+'/internal-approve',{method:'POST'});const data=await response.json();if(!response.ok){setWebsiteMessage(data.message||'Internal approval failed');return;}setWebsiteMessage('Internal approval recorded. Send the preview link to the client for review.');await fetchAllData();}} className="ml-3 text-xs font-semibold text-emerald-700">Approve internally</button>}</div>)}</td></tr>)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: PROJECTS */}
      {activeTab === 'projects' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Delivery Projects</h3>
            <button
              onClick={() => setShowAddProject(true)}
              className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> New Project
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Project Name</th>
                  <th className="py-3 px-3">Client Company</th>
                  <th className="py-3 px-3">Delivery Status</th>
                  <th className="py-3 px-3">Due Date</th><th className="py-3 px-3">Priority</th><th className="py-3 px-3">Setup Payment</th><th className="py-3 px-3">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {projects.map(proj => {
                  const client = clients.find(c => c.id === proj.client_id);
                  return (
                    <tr key={proj.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">{proj.name}</td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{client?.company || proj.client_id}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 uppercase">
                          {proj.status}
                        </span>
                      </td>
                      <td className="py-3 px-3">{proj.due_date || 'Not scheduled'}</td><td className="py-3 px-3 capitalize">{proj.priority || 'normal'}</td><td className="py-3 px-3"><span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">{proj.setup_payment_status}</span></td><td className="py-3 px-3"><button onClick={() => loadProjectOperations(proj.id)} className="px-3 py-1.5 rounded bg-indigo-600 text-white text-[11px] font-semibold">Manage</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selectedProjectId && (() => { const selected = projects.find(p => p.id === selectedProjectId); return <section className="mt-6 p-5 rounded-xl border border-indigo-200 dark:border-indigo-900 space-y-4">
            <div className="flex justify-between"><div><h4 className="font-semibold text-sm">Project operations</h4><p className="text-xs text-slate-500">{selected?.name}</p></div><button onClick={() => setSelectedProjectId('')} className="text-xs text-slate-500">Close</button></div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="text-xs space-y-1 block">Due date<input type="date" value={projectDueDate} onChange={e=>setProjectDueDate(e.target.value)} className="w-full p-2 rounded border bg-transparent" /></label>
              <label className="text-xs space-y-1 block">Priority<select value={projectPriority} onChange={e=>setProjectPriority(e.target.value as any)} className="w-full p-2 rounded border bg-transparent"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
            </div>
            <label className="text-xs block space-y-1">Internal notes (agency only)<textarea rows={3} maxLength={5000} value={projectInternalNotes} onChange={e=>setProjectInternalNotes(e.target.value)} className="w-full p-3 rounded border bg-transparent" /></label>
            <div className="flex justify-end"><button onClick={saveProjectOperations} className="px-4 py-2 rounded bg-indigo-600 text-white text-xs font-semibold">Save details</button></div>
            <div className="border-t pt-4 space-y-3"><h5 className="font-semibold text-sm">Project update</h5><textarea rows={3} maxLength={5000} value={projectUpdateMessage} onChange={e=>setProjectUpdateMessage(e.target.value)} placeholder="Progress update or internal note..." className="w-full p-3 rounded border bg-transparent text-xs" /><div className="flex justify-between gap-2"><select value={projectUpdateVisibility} onChange={e=>setProjectUpdateVisibility(e.target.value as any)} className="p-2 rounded border bg-transparent text-xs"><option value="client">Visible to client</option><option value="internal">Internal only</option></select><button disabled={projectUpdateMessage.trim().length<2} onClick={postProjectUpdate} className="px-4 py-2 rounded bg-indigo-600 text-white text-xs disabled:opacity-50">Post update</button></div></div>
            {projectOperationsMessage && <p role="status" className="p-3 rounded bg-slate-100 dark:bg-slate-800 text-xs">{projectOperationsMessage}</p>}
            <div className="space-y-2"><h5 className="font-semibold text-sm">Project history</h5>{projectUpdates.map(u=><div key={u.id} className="p-3 rounded border text-xs"><div className="flex justify-between text-[10px] text-slate-500"><span>{u.visibility === 'client' ? 'Client visible' : 'Internal only'}</span><span>{new Date(u.created_at).toLocaleString()}</span></div><p className="mt-2 whitespace-pre-wrap">{u.message}</p></div>)}{projectUpdates.length===0&&<p className="text-xs text-slate-500">No updates recorded.</p>}</div>
          </section>; })()}
        </div>
      )}

      {/* TAB 5: PAYMENTS */}
      {activeTab === 'payments' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Payments & Subscriptions</h3>
          <form onSubmit={handleCreatePayment} className="grid grid-cols-1 md:grid-cols-4 gap-2 p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <select required value={paymentClientId} onChange={e => setPaymentClientId(e.target.value)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
              <option value="">Select client</option>
              {clients.map(client => <option key={client.id} value={client.id}>{client.company}</option>)}
            </select>
            <input required type="number" min="1" step="1" value={paymentAmount} onChange={e => setPaymentAmount(e.target.value)} placeholder="Amount in cents (e.g. 25000)" className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            <select value={paymentType} onChange={e => setPaymentType(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="setup">Setup</option><option value="maintenance_subscription">Maintenance subscription</option></select>
            <button type="submit" disabled={clients.length === 0} className="px-3 py-2 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50">Record Payment</button>
            <select value={paymentStatus} onChange={e => setPaymentStatus(e.target.value as any)} className="px-3 py-2 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="succeeded">Succeeded</option><option value="pending">Pending</option><option value="failed">Failed</option></select>
            <span className="md:col-span-3 text-[11px] text-slate-500 self-center">Amounts are entered in the smallest currency unit. USD 250.00 = 25000 cents.</span>
          </form>
          {paymentMessage && <div role="status" className="text-xs p-3 rounded-lg bg-slate-100 dark:bg-slate-800">{paymentMessage}</div>}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <th className="py-3 px-3">Payment ID</th>
                  <th className="py-3 px-3">Client Company</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3">Amount</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-3">Transaction Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payments.map(pay => {
                  const client = clients.find(c => c.id === pay.client_id);
                  return (
                    <tr key={pay.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 font-mono">
                      <td className="py-3 px-3 text-indigo-600 dark:text-indigo-400">{pay.id}</td>
                      <td className="py-3 px-3 text-slate-900 dark:text-white">{client?.company || pay.client_id}</td>
                      <td className="py-3 px-3 uppercase text-[11px]">{pay.payment_type}</td>
                      <td className="py-3 px-3 font-bold text-emerald-600">${(pay.amount_cents / 100).toFixed(2)} {pay.currency}</td>
                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-800 uppercase">
                          {pay.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-400">{pay.whop_transaction_id || 'manual_record'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="max-w-3xl rounded-xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900 space-y-5">
          <div>
            <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Legacy Whop checkout links</h3>
            <p className="mt-1 text-sm text-slate-500">Legacy links only. New managed-hosting subscriptions use the four verified Whop plans and order-specific checkout configurations; do not use this section to change their prices.</p>
          </div>
          <form onSubmit={saveWhopCheckoutLinks} className="space-y-4">
            {([
              ['setup', 'Website Launch', '$499.99 · one-time'],
              ['growth', 'Growth Care', '$89 · every 30 days'],
              ['essential', 'Essential Care', '$49 · every 30 days']
            ] as const).map(([key, label, price]) => (
              <label key={key} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
                <span className="flex items-center justify-between gap-3"><span>{label}</span><span className="text-xs font-normal text-slate-500">{price}</span></span>
                <input type="url" required value={whopCheckoutLinks[key]} onChange={e => setWhopCheckoutLinks(v => ({ ...v, [key]: e.target.value }))} placeholder="https://whop.com/checkout/plan_…" className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-sm font-normal text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white" />
              </label>
            ))}
            <button type="submit" disabled={savingWhopLinks} className="rounded-lg bg-indigo-600 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">{savingWhopLinks ? 'Saving…' : 'Save checkout links'}</button>
          </form>
          {whopLinksMessage && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm dark:bg-slate-800">{whopLinksMessage}</p>}
        </div>
      )}

      {/* TAB 6: REQUESTS */}
      {activeTab === 'requests' && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
          <h3 className="text-lg font-semibold text-slate-900 dark:text-white">Client Change Requests</h3>
          <div className="space-y-4">
            {requests.map(req => {
              const client = clients.find(c => c.id === req.client_id);
              return (
                <div key={req.id} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white text-sm">{req.title}</span>
                      <div className="text-xs text-indigo-600 dark:text-indigo-400 font-medium">Client: {client?.company || req.client_id}</div>
                    </div>
                    <span className="px-2.5 py-1 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 uppercase">
                      {req.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{req.description}</p>
                  
                  <div className="flex items-center gap-3 pt-2">
                    <button
                      onClick={() => handleUpdateRequestStatus(req.id, 'in_progress', 'Engineering team is reviewing your request.')}
                      className="px-3 py-1 bg-indigo-600 text-white rounded text-xs font-medium hover:bg-indigo-700"
                    >
                      Set In Progress
                    </button>
                    <button
                      onClick={() => handleUpdateRequestStatus(req.id, 'completed', 'Completed and deployed to production.')}
                      className="px-3 py-1 bg-emerald-600 text-white rounded text-xs font-medium hover:bg-emerald-700"
                    >
                      Mark Completed
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Add Prospect Modal */}
      {showAddProspect && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-6 border border-slate-200 dark:border-slate-800 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Add New Sales Prospect</h3>
            <form onSubmit={handleCreateProspect} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Business Name</label>
                <input
                  type="text"
                  required
                  value={newBiz}
                  onChange={e => setNewBiz(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Acme Logistics"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Name</label>
                <input
                  type="text"
                  required
                  value={newContact}
                  onChange={e => setNewContact(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="John Doe"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Contact Email</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={e => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="john@acmelogistics.com"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Phone Number</label>
                <input
                  type="text"
                  value={newPhone}
                  onChange={e => setNewPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="+1-555-0199"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Notes</label>
                <textarea
                  value={newNotes}
                  onChange={e => setNewNotes(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  rows={2}
                  placeholder="Interested in full website redesign and billing portal."
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddProspect(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Create Prospect
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Project Modal */}
      {showAddProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-md w-full p-6 space-y-6 border border-slate-200 dark:border-slate-800 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Create Client Delivery Project</h3>
            <form onSubmit={handleCreateProject} className="space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Select Client Tenant</label>
                <select
                  value={projClientId}
                  onChange={e => setProjClientId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                >
                  {clients.map(c => (
                    <option key={c.id} value={c.id}>{c.company} ({c.contact_email})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={projName}
                  onChange={e => setProjName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-transparent text-slate-900 dark:text-white"
                  placeholder="Enterprise Redesign & Portal Setup"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddProject(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
                >
                  Create Project
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {invitation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="invitation-title">
          <div className="w-full max-w-xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="bg-slate-950 px-6 py-6 text-white">
              <div className="flex items-start justify-between gap-4">
                <div><div className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-300">Client onboarding</div><h3 id="invitation-title" className="mt-2 text-2xl font-semibold">Your invitation is ready</h3><p className="mt-2 text-sm text-slate-300">A secure sign-in link has been created for {invitation.name}.</p></div>
                <button type="button" onClick={() => setInvitation(null)} aria-label="Close invitation" className="rounded-lg px-3 py-1 text-slate-300 hover:bg-white/10">✕</button>
              </div>
            </div>
            <div className="space-y-5 p-6">
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Recipient</div><div className="mt-1 text-sm font-semibold text-slate-900 dark:text-white">{invitation.name}</div><div className="text-xs text-slate-500">{invitation.email}</div>
                <div className="mt-4 flex flex-wrap gap-2 text-[11px]"><span className="rounded-full bg-emerald-100 px-3 py-1 font-semibold text-emerald-800">12-hour expiry</span><span className="rounded-full bg-indigo-100 px-3 py-1 font-semibold text-indigo-800">Single use</span></div>
              </div>
              <div className="space-y-2"><div className="text-xs font-semibold text-slate-700 dark:text-slate-300">Email preview</div><div className="rounded-2xl border border-slate-200 p-5 dark:border-slate-700"><div className="text-sm font-semibold text-slate-900 dark:text-white">Your Novel Web Agency client portal is ready</div><p className="mt-3 text-sm text-slate-600 dark:text-slate-300">Hello {invitation.name}, your private client workspace is ready. Use the secure link below to sign in.</p><div className="my-4"><span className="inline-flex rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">OPEN YOUR CLIENT PORTAL</span></div><p className="break-all text-xs text-indigo-600">{invitation.url}</p><p className="mt-3 text-xs text-slate-500">This link expires in 12 hours and can only be used once.</p></div></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={copyInvitationEmail} className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800">{invitationCopied ? 'Email message copied' : 'Copy email message'}</button>
                <a href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(invitation.email)}&su=${encodeURIComponent('Your Novel Web Agency client portal is ready')}&body=${encodeURIComponent(getInvitationEmail())}`} target="_blank" rel="noopener noreferrer" className="rounded-xl bg-indigo-600 px-4 py-3 text-center text-sm font-semibold text-white hover:bg-indigo-700">Open Gmail draft</a>
              </div>
              <p className="text-[11px] leading-5 text-slate-500">For the styled sign-in button, choose Copy formatted email, open Gmail and paste into the message body. Open Gmail draft creates a pre-addressed plain-text draft with a clickable login URL. The invitation URL is private: send it only to this recipient.</p>
            </div>
          </div>
        </div>
      )}
    </WorkspaceShell>
  );
};
