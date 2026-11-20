import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { ProspectPreviewPage } from './pages/ProspectPreviewPage';
import { LoginPage } from './pages/LoginPage';
import { AdminPage } from './pages/AdminPage';
import { WebsiteWorkspacePage } from './pages/WebsiteWorkspacePage';
import { ClientCoordinatorPage } from './pages/ClientCoordinatorPage';
import { ClientDashboardPage } from './pages/ClientDashboardPage';
import { ClientLoginPage } from './pages/ClientLoginPage';
import { BrandLoader } from './components/BrandLoader';
import { YouTubeStudioPage } from './pages/YouTubeStudioPage';

export default function App() {
  const initialPath=window.location.pathname || '/';
  const prospectRoutes: Record<string, 'ea-sewer' | 'ps-plumbing' | 'mike-fish-plumbing'> = {
    '/preview/ea-sewer': 'ea-sewer',
    '/preview/ps-plumbing': 'ps-plumbing',
    '/preview/mike-fish-plumbing': 'mike-fish-plumbing'
  };
  const [currentPath, setCurrentPath] = useState(initialPath==='/login'?'/client-login':initialPath);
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
      const sessionScope = ['/admin','/admin-login','/website-editor'].includes(window.location.pathname) ? 'admin' : ['/portal','/portal/legacy','/welcome','/client-login'].includes(window.location.pathname) ? 'client' : '';
      const res = await fetch('/api/auth/session' + (sessionScope ? '?scope=' + sessionScope : ''));
      if (res.ok) {
        const data = await res.json();
        const activeUser = data.user || null;
        setUser(activeUser);

        // Enforce authentication and role-aware route access after restoring the session.
        const requestedPath = window.location.pathname;
        if (((requestedPath === '/admin' || requestedPath === '/admin-login') && activeUser?.role !== 'admin') ||
            ((requestedPath === '/portal' || requestedPath === '/portal/legacy' || requestedPath === '/welcome' || requestedPath==='/website-editor') && !activeUser)) {
          const target = activeUser?.role === 'client' ? '/portal' : '/admin-login';
          if (requestedPath !== target) {
            window.history.replaceState({}, '', target);
            setCurrentPath(target);
          }
        }
        if (activeUser?.role === 'client' && ['/portal','/portal/legacy','/welcome'].includes(requestedPath)) {
          const isWhopReturn = new URLSearchParams(window.location.search).get('payment_return') === '1';
          if (isWhopReturn) {
            if (requestedPath !== '/welcome') { window.history.replaceState({}, '', '/welcome' + window.location.search); setCurrentPath('/welcome'); }
          } else {
            try {
              const onboardingResponse = await fetch('/api/portal/onboarding');
              const onboardingData = onboardingResponse.ok ? await onboardingResponse.json() : null;
              const stage = onboardingData?.client?.onboarding_stage || 'existing';
              const onboardingPath = stage === 'existing' || stage === 'complete' ? '/portal' : '/welcome';
              if (requestedPath !== onboardingPath) { window.history.replaceState({}, '', onboardingPath); setCurrentPath(onboardingPath); }
            } catch { /* Keep the current authenticated route if lifecycle lookup is unavailable. */ }
          }
        }
        if (activeUser?.role === 'admin' && ['/portal','/portal/legacy','/welcome','/client-login'].includes(requestedPath)) {
          window.history.replaceState({}, '', '/client-login');
          setCurrentPath('/client-login');
        }
        if (activeUser?.role === 'client' && ['/admin','/admin-login'].includes(requestedPath)) {
          window.history.replaceState({}, '', '/portal');
          setCurrentPath('/portal');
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
        if (activeUser && ['/login','/client-login','/admin-login'].includes(window.location.pathname) && !hasPendingInvitation) {
          const target = activeUser.role === 'admin' ? '/admin' : '/portal';
          window.history.replaceState({}, '', target);
          setCurrentPath(target);
        }
      } else {
        setUser(null);
        const requestedPath=window.location.pathname;
        if(['/admin','/admin-login','/website-editor'].includes(requestedPath)){
          const target='/admin-login';window.history.replaceState({},'',target);setCurrentPath(target);
        }else if(['/portal','/portal/legacy','/welcome'].includes(requestedPath)){
          const target='/client-login';window.history.replaceState({},'',target);setCurrentPath(target);
        }
      }
    } catch (err) {
      setUser(null);
      const requestedPath=window.location.pathname;
      if(['/admin','/admin-login','/website-editor'].includes(requestedPath)){window.history.replaceState({},'','/admin-login');setCurrentPath('/admin-login');}
      else if(['/portal','/portal/legacy','/welcome'].includes(requestedPath)){window.history.replaceState({},'','/client-login');setCurrentPath('/client-login');}
    } finally {
      setLoadingSession(false);
    }
  };

  useEffect(() => {
    // Magic-link credentials are normally carried in the URL fragment. Support legacy query links too.
    const params = new URLSearchParams(window.location.search);
    const fragmentParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if ((params.get('token') || fragmentParams.get('token')) && window.location.pathname !== '/client-login') {
      const tokenSuffix = params.get('token') ? window.location.search : window.location.hash;
      const tokenUrl = `/client-login${tokenSuffix}`;
      window.history.replaceState({}, '', tokenUrl);
      setCurrentPath('/client-login');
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
    const destination=path==='/login'?'/client-login':path;
    window.history.pushState({}, '', destination);
    setCurrentPath(destination);
    window.scrollTo(0, 0);
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout?scope=' + (user?.role === 'admin' ? 'admin' : 'client'), { method: 'POST' });
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      const destination=user?.role==='admin'?'/admin-login':'/client-login';
      setUser(null);
      navigate(destination);
    }
  };

  return (
    <div className={currentPath === '/welcome' ? "min-h-screen flex flex-col bg-white text-slate-950" : "min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors"}>
      {!['/welcome','/admin','/portal','/portal/legacy','/youtube-studio'].includes(currentPath) && !prospectRoutes[currentPath] && <Header
        currentPath={currentPath}
        navigate={navigate}
        user={user}
        onLogout={handleLogout}
        isDark={isDark}
        toggleDark={() => setIsDark(!isDark)}
      />}

      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-900">Skip to main content</a>
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {currentPath === '/youtube-studio' ? (
          <YouTubeStudioPage />
        ) : loadingSession ? (
          <BrandLoader label="Securing your workspace" fullScreen/>
         ) : currentPath === '/admin-login' ? (
          user?.role==='admin' ? <AdminPage navigate={navigate} user={user} onLogout={handleLogout}/> : <LoginPage navigate={navigate} onLoginSuccess={(u) => setUser(u)} />
        ) : currentPath === '/client-login' ? (
          <ClientLoginPage navigate={navigate} onLoginSuccess={(u)=>setUser(u)}/>
        ) : currentPath === '/admin' && user?.role==='admin' ? (
          <AdminPage navigate={navigate} user={user} onLogout={handleLogout} />
        ) : currentPath === '/welcome' && user?.role === 'client' ? (
          <ClientCoordinatorPage navigate={navigate} user={user} onLogout={handleLogout} />
        ) : currentPath === '/portal' && user?.role === 'client' ? (
          <ClientDashboardPage navigate={navigate} user={user} onLogout={handleLogout} />
        ) : currentPath === '/portal/legacy' && user?.role === 'client' ? (
          <ClientDashboardPage navigate={navigate} user={user} />
            ) : currentPath === '/website-editor' && user ? (
          <WebsiteWorkspacePage navigate={navigate} user={user} />
        ) : prospectRoutes[currentPath] ? (
          <ProspectPreviewPage prospect={prospectRoutes[currentPath]} />
        ) : (
          <HomePage navigate={navigate} user={user} />
        )}
      </main>

      {!user && currentPath !== '/welcome' && currentPath !== '/youtube-studio' && !prospectRoutes[currentPath] && <Footer />}
    </div>
  );
}
