import React from 'react';
import { Shield, Layout, Database, Server, Lock, ArrowRight, CheckCircle2, Zap, Layers } from 'lucide-react';

interface HomePageProps {
  navigate: (path: string) => void;
  user: any | null;
}

export const HomePage: React.FC<HomePageProps> = ({ navigate, user }) => {
  return (
    <div className="space-y-16 pb-20">
      
      {/* Hero Section */}
      <section className="pt-12 md:pt-20 px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="max-w-3xl space-y-6">
          
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Cloudflare Workers</span>
            <span aria-hidden="true">·</span>
            <span>D1 Relational Storage</span>
            <span aria-hidden="true">·</span>
            <span>R2 Object Store</span>
            <span aria-hidden="true">·</span>
            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">Stage 1 Ready</span>
          </div>

          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
            High-Performance Web Architecture & Multi-Tenant Platform
          </h1>

          <p className="text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
            NexusWeb operates agency client websites on shared, globally distributed edge infrastructure. Engineered for strict multi-tenant data isolation, passwordless authentication, and zero-latency client portal access.
          </p>

          <div className="flex flex-wrap items-center gap-4 pt-2">
            {user ? (
              user.role === 'admin' ? (
                <button
                  onClick={() => navigate('/admin')}
                  className="px-6 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors flex items-center gap-2 shadow-sm"
                >
                  <Shield className="w-4 h-4" /> Open Agency Admin Dashboard
                </button>
              ) : (
                <button
                  onClick={() => navigate('/portal')}
                  className="px-6 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors flex items-center gap-2 shadow-sm"
                >
                  <Layout className="w-4 h-4" /> Open Client Portal
                </button>
              )
            ) : (
              <button
                onClick={() => navigate('/login')}
                className="px-6 py-3 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors flex items-center gap-2 shadow-sm"
              >
                Sign In with Magic Link <ArrowRight className="w-4 h-4" />
              </button>
            )}

            <button
              onClick={() => navigate('/login')}
              className="px-6 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors"
            >
              Explore Auth & Tenant Sandbox
            </button>
          </div>
        </div>
      </section>

      {/* Core Architecture Capabilities Grid */}
      <section className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="border-t border-slate-200 dark:border-slate-800 pt-12 space-y-8">
          
          <div className="space-y-2">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              System Architecture & Core Foundations
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Stage 1 establishes the production backbone for multi-site hosting, security controls, and D1 database migrations.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            
            {/* Card 1 */}
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Shield className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                Strict Multi-Tenant Isolation
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Backend server-side authorization validates tenant boundaries on every request. Client A can never access, query, or modify Client B's websites or records.
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-500 pt-2 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Automated Vitest Isolated
              </div>
            </div>

            {/* Card 2 */}
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Lock className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                Passwordless Email Auth
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Expiring, single-use magic links with secure HTTP-only session cookies (`nexus_session`). Dev-mode email sandbox capture allows 1-click local testing.
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-500 pt-2 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Single-Use Token Enforcement
              </div>
            </div>

            {/* Card 3 */}
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
              <div className="w-10 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Database className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900 dark:text-white">
                Cloudflare D1 & R2 Bindings
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Structured SQL database schema (`migrations/0001_initial_schema.sql`) covering clients, users, websites, domains, sessions, tokens, and audit events.
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-500 pt-2 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Foreign Keys & Indexes
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interface Shell Overview */}
      <section className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto">
        <div className="rounded-2xl bg-slate-900 text-white p-8 md:p-10 space-y-6">
          <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h3 className="text-xl font-bold">Three Modular Interface Shells</h3>
              <p className="text-sm text-slate-400">
                NexusWeb isolates public marketing, administrative ops, and client management.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div
              onClick={() => navigate('/')}
              className="p-4 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700 cursor-pointer transition-colors space-y-2"
            >
              <span className="text-xs font-semibold text-indigo-400">1. Agency Public Website</span>
              <p className="text-xs text-slate-300">
                Marketing surface showcasing agency capabilities, case studies, and magic link auth portal.
              </p>
            </div>

            <div
              onClick={() => navigate('/admin')}
              className="p-4 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700 cursor-pointer transition-colors space-y-2"
            >
              <span className="text-xs font-semibold text-emerald-400">2. Private Admin Dashboard</span>
              <p className="text-xs text-slate-300">
                Protected agency dashboard for managing client tenants, site fleets, domains, and audit logs.
              </p>
            </div>

            <div
              onClick={() => navigate('/portal')}
              className="p-4 rounded-xl bg-slate-800 hover:bg-slate-750 border border-slate-700 cursor-pointer transition-colors space-y-2"
            >
              <span className="text-xs font-semibold text-blue-400">3. Passwordless Client Portal</span>
              <p className="text-xs text-slate-300">
                Dedicated client portal where customers manage their specific websites, assets, and custom domains.
              </p>
            </div>
          </div>
        </div>
      </section>

    </div>
  );
};
