import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { AdminPage } from './pages/AdminPage';
import { PortalPage } from './pages/PortalPage';
import { WebsiteWorkspacePage } from './pages/WebsiteWorkspacePage';
import { ContractsPage } from './pages/ContractsPage';

export default function App() {
  const [currentPath, setCurrentPath] = useState(window.location.pathname || '/');
  const [user, setUser] = useState<any | null>(null);
  const [loadingSession, setLoadingSession] = useState(true);
  const [isDark, setIsDark] = useState(false);

  // Sync route state with window popstate (back/forward browser navigation)
  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Fetch initial session profile and enforce role-based navigation
  const checkSession = async () => {
    // Do not restore an existing admin session while a one-time invitation
    // is being redeemed. The invitation must establish the new client session.
    const pendingQuery = new URLSearchParams(window.location.search);
    const pendingHash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (pendingQuery.get('token') || pendingHash.get('token')) {
      setUser(null);
      setLoadingSession(false);
      return;
    }

    setLoadingSession(true);
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        const activeUser = data.user || null;
        setUser(activeUser);

        // Enforce authentication and role-aware route access after restoring the session.
        const requestedPath = window.location.pathname;
        if ((requestedPath === '/admin' && activeUser?.role !== 'admin') ||
            (requestedPath === '/portal' && !activeUser)) {
          const target = activeUser?.role === 'client' ? '/portal' : '/login';
          if (requestedPath !== target) {
            window.history.replaceState({}, '', target);
            setCurrentPath(target);
          }
        }
        if (requestedPath === '/portal' && activeUser?.role === 'admin') {
          window.history.replaceState({}, '', '/admin');
          setCurrentPath('/admin');
        }

        // A one-time invitation takes precedence over any existing browser session.
        // This matters when an administrator opens a client's invitation link in
        // the same browser: do not redirect to /admin before the token is redeemed.
        const invitationParams = new URLSearchParams(window.location.search);
        const invitationHash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
        const hasPendingInvitation = Boolean(
          invitationParams.get('token') || invitationHash.get('token')
        );

        // Auto-redirect authenticated users visiting /login only when this is
        // an ordinary login visit, not a client invitation redemption.
        if (activeUser && window.location.pathname === '/login' && !hasPendingInvitation) {
          const target = activeUser.role === 'admin' ? '/admin' : '/portal';
          window.history.replaceState({}, '', target);
          setCurrentPath(target);
        }
      } else {
        setUser(null);
      }
    } catch (err) {
      setUser(null);
    } finally {
      setLoadingSession(false);
    }
  };

  useEffect(() => {
    // Magic-link credentials are normally carried in the URL fragment. Support legacy query links too.
    const params = new URLSearchParams(window.location.search);
    const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if ((params.get('token') || fragmentParams.get('token')) && window.location.pathname !== '/login') {
      const tokenSuffix = params.get('token') ? window.location.search : window.location.hash;
      const tokenUrl = `/login${tokenSuffix}`;
      window.history.replaceState({}, '', tokenUrl);
      setCurrentPath('/login');
    }

    checkSession();
  }, []);

  // Sync theme class on <html>
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  const navigate = (path: string) => {
    window.history.pushState({}, '', path);
    setCurrentPath(path);
    window.scrollTo(0, 0);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      setUser(null);
      navigate('/login');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      <Header
        currentPath={currentPath}
        navigate={navigate}
        user={user}
        onLogout={handleLogout}
        isDark={isDark}
        toggleDark={() => setIsDark(!isDark)}
      />

      <main className="flex-1">
        {loadingSession ? (
          <div className="flex min-h-[55vh] items-center justify-center text-sm text-slate-500">Loading secure workspace…</div>
        ) : currentPath === '/login' ? (
          <LoginPage navigate={navigate} onLoginSuccess={(u) => setUser(u)} />
        ) : currentPath === '/admin' ? (
          <AdminPage navigate={navigate} user={user} />
        ) : currentPath === '/portal' ? (
          <PortalPage navigate={navigate} user={user} />
         ) : currentPath === '/contracts' && user ? (
          <ContractsPage navigate={navigate} user={user} />
        ) : currentPath === '/website-editor' && user ? (
          <WebsiteWorkspacePage navigate={navigate} user={user} />
        ) : (
          <HomePage navigate={navigate} user={user} />
        )}
      </main>

      <Footer />
    </div>
  );
}
