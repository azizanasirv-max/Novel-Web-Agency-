import React from 'react';
import { Database, ShieldCheck, Cpu } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 py-8 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-700 dark:text-slate-300">NexusWeb Agency Platform</span>
            <span aria-hidden="true">·</span>
            <span>Stage 1 Production Foundation</span>
            <span aria-hidden="true">·</span>
            <span>Cloudflare Workers + D1 + R2</span>
          </div>

          <div className="flex items-center gap-6">
            <span className="flex items-center gap-1">
              <Database className="w-3.5 h-3.5 text-indigo-500" /> D1 Relational Engine
            </span>
            <span className="flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" /> Multi-Tenant Enforced
            </span>
            <span className="flex items-center gap-1">
              <Cpu className="w-3.5 h-3.5 text-blue-500" /> Edge Hono API
            </span>
          </div>

          <div>
            <span>&copy; {new Date().getFullYear()} NexusWeb Inc. All rights reserved.</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
