import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { AdminPage } from './pages/AdminPage';
import { PortalPage } from './pages/PortalPage';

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

  // Fetch initial session profile
  const checkSession = async () => {
    setLoadingSession(true);
    try {
      const res = await fetch('/api/auth/session');
      if (res.ok) {
        const data = await res.json();
        setUser(data.user || null);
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
        {currentPath === '/login' ? (
          <LoginPage navigate={navigate} onLoginSuccess={(u) => setUser(u)} />
        ) : currentPath === '/admin' ? (
          <AdminPage navigate={navigate} user={user} />
        ) : currentPath === '/portal' ? (
          <PortalPage navigate={navigate} user={user} />
        ) : (
          <HomePage navigate={navigate} user={user} />
        )}
      </main>

      <Footer />
    </div>
  );
}
