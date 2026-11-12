import React, { useState } from 'react';
import { Activity, BriefcaseBusiness, ChevronRight, CircleHelp, CreditCard, FileText, Globe2, LayoutDashboard, LogOut, Menu, MessageSquareText, RefreshCw, Settings2, Users, X, type LucideIcon } from 'lucide-react';

export type WorkspaceNavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  count?: number;
};

type WorkspaceShellProps = {
  mode: 'admin' | 'client';
  user: any;
  activeSection: string;
  items: WorkspaceNavItem[];
  onSelect: (id: string) => void;
  onLogout?: () => void;
  onRefresh?: () => void;
  loading?: boolean;
  children: React.ReactNode;
};

const defaultIcons: Record<string, LucideIcon> = {
  overview: LayoutDashboard, prospects: Users, clients: Users, contracts: FileText,
  services: BriefcaseBusiness, websites: Globe2, projects: Activity,
  payments: CreditCard, requests: MessageSquareText, settings: Settings2,
  onboarding: Activity, project: BriefcaseBusiness, account: Settings2
};

export const WorkspaceShell: React.FC<WorkspaceShellProps> = ({
  mode, user, activeSection, items, onSelect, onLogout, onRefresh, loading, children
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const initials = String(user?.name || user?.email || (mode === 'admin' ? 'Agency Admin' : 'Client'))
    .split(/[\\s@._-]+/).filter(Boolean).slice(0, 2).map((part: string) => part[0].toUpperCase()).join('');
  const activeLabel = items.find(item => item.id === activeSection)?.label || 'Overview';

  const select = (id: string) => {
    onSelect(id);
    setMobileOpen(false);
  };

  return (
    <div className="nwa-workspace">
      {mobileOpen && <button className="nwa-sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <aside className={`nwa-sidebar ${mobileOpen ? 'is-open' : ''}`}>
        <div className="nwa-brand">
          <span className="nwa-brand-mark">N</span>
          <span className="nwa-brand-copy">NOVEL WEB AGENCY<small>CLIENT OPERATIONS</small></span>
          <button className="nwa-mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={18}/></button>
        </div>
        <div className="nwa-workspace-label">{mode === 'admin' ? 'AGENCY WORKSPACE' : 'CLIENT WORKSPACE'}</div>
        <nav className="nwa-nav" aria-label={mode === 'admin' ? 'Admin navigation' : 'Client navigation'}>
          {items.map(item => {
            const Icon = item.icon || defaultIcons[item.id] || LayoutDashboard;
            return <button key={item.id} type="button" onClick={() => select(item.id)} className={activeSection === item.id ? 'active' : ''} aria-current={activeSection === item.id ? 'page' : undefined}>
              <Icon size={17}/><span>{item.label}</span>{typeof item.count === 'number' && <small>{item.count}</small>}
            </button>;
          })}
        </nav>
        <div className="nwa-sidebar-bottom">
          <div className="nwa-profile">
            <span className="nwa-avatar">{initials || 'NW'}</span>
            <span className="nwa-profile-copy"><b>{user?.name || user?.email || (mode === 'admin' ? 'Agency Admin' : 'Client')}</b><small>{mode === 'admin' ? 'Administrator' : 'Client account'}</small></span>
          </div>
          {onLogout && <button type="button" className="nwa-logout" onClick={onLogout}><LogOut size={15}/> Sign out</button>}
        </div>
      </aside>
      <main className="nwa-main">
        <header className="nwa-topbar">
          <div className="nwa-topbar-left">
            <button type="button" className="nwa-icon-button nwa-mobile-menu" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={18}/></button>
            <div className="nwa-breadcrumb">Novel Web Agency <ChevronRight size={13}/><b>{activeLabel}</b></div>
          </div>
          <div className="nwa-topbar-right">
            <span className="nwa-live-label">SECURE WORKSPACE</span>
            {onRefresh && <button type="button" className="nwa-icon-button" title="Refresh data" aria-label="Refresh data" onClick={onRefresh} disabled={loading}><RefreshCw size={16} className={loading ? 'nwa-spin' : ''}/></button>}
            <span className="nwa-avatar nwa-top-avatar">{initials || 'NW'}</span>
          </div>
        </header>
        <div className="nwa-content">{children}</div>
      </main>
    </div>
  );
};
