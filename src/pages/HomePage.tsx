import React from 'react';
import { ArrowRight, CheckCircle2, Globe2, LayoutDashboard, ShieldCheck, Sparkles, Workflow } from 'lucide-react';

interface HomePageProps {
  navigate: (path: string) => void;
  user: any | null;
}

export const HomePage: React.FC<HomePageProps> = ({ navigate, user }) => {
  const dashboardPath = user?.role === 'admin' ? '/admin' : user?.role === 'client' ? '/portal' : '/login';

  return (
    <div className="overflow-hidden">
      <section className="relative isolate bg-slate-950 text-white">
        <div className="absolute inset-0 -z-10 opacity-30" style={{ backgroundImage: 'radial-gradient(circle at 75% 20%, #4f46e5 0, transparent 32%), radial-gradient(circle at 15% 80%, #0f766e 0, transparent 30%)' }} />
        <div className="mx-auto grid max-w-7xl gap-14 px-5 py-24 sm:px-8 md:grid-cols-2 md:items-center md:py-32">
          <div className="space-y-8">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-indigo-200">
              <Sparkles className="h-3.5 w-3.5" /> Websites built for local businesses
            </div>
            <div className="space-y-5">
              <h1 className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-5xl md:text-6xl">A stronger website. A more credible business.</h1>
              <p className="max-w-xl text-base leading-8 text-slate-300 sm:text-lg">Novel Web Agency creates professional websites and provides ongoing digital support for businesses that want to earn trust and turn more visitors into customers.</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button onClick={() => navigate('/login')} className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/40 transition hover:bg-indigo-400">Client sign in <ArrowRight className="h-4 w-4" /></button>
              <a href="mailto:hello@novelwebagency.com" className="rounded-xl border border-white/20 px-5 py-3 text-sm font-semibold text-white transition hover:bg-white/10">Discuss a website</a>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-2 pt-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Clear project communication</span>
              <span className="inline-flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-400" /> Ongoing support options</span>
            </div>
          </div>
          <div className="mx-auto w-full max-w-lg">
            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-3 shadow-2xl shadow-black/30 backdrop-blur">
              <div className="rounded-2xl bg-white p-5 text-slate-900">
                <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                  <div className="flex items-center gap-2"><div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">N</div><span className="text-sm font-semibold">Your business online</span></div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-700">Professional presence</span>
                </div>
                <div className="space-y-4 py-8">
                  <div className="h-2 w-20 rounded bg-indigo-100" />
                  <div className="space-y-2"><div className="h-5 w-11/12 rounded bg-slate-200" /><div className="h-5 w-8/12 rounded bg-slate-200" /></div>
                  <div className="h-3 w-full rounded bg-slate-100" /><div className="h-3 w-10/12 rounded bg-slate-100" />
                  <div className="flex gap-3 pt-2"><div className="h-10 w-28 rounded-lg bg-indigo-600" /><div className="h-10 w-24 rounded-lg bg-slate-100" /></div>
                </div>
                <div className="grid grid-cols-3 gap-2 border-t border-slate-100 pt-4 text-center">
                  <div><Globe2 className="mx-auto h-4 w-4 text-indigo-600" /><span className="mt-1 block text-[10px] text-slate-500">Website</span></div>
                  <div><Workflow className="mx-auto h-4 w-4 text-indigo-600" /><span className="mt-1 block text-[10px] text-slate-500">Delivery</span></div>
                  <div><ShieldCheck className="mx-auto h-4 w-4 text-indigo-600" /><span className="mt-1 block text-[10px] text-slate-500">Support</span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 py-20 sm:px-8">
        <div className="mx-auto max-w-2xl text-center"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">How we help</p><h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">Everything stays clear, from first brief to launch.</h2><p className="mt-4 text-sm leading-7 text-slate-600 dark:text-slate-400">A practical website service with a straightforward place to follow progress and communicate with the agency.</p></div>
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {[{icon:Globe2,title:'Professional websites',body:'A clear, mobile-friendly website that explains your services and makes it easy for customers to contact you.'},{icon:Workflow,title:'Managed delivery',body:'Project milestones, website information and next steps are organized in one place.'},{icon:ShieldCheck,title:'Ongoing support',body:'Submit updates, review responses and keep important project communication together.'}].map((item) => {
            const Icon = item.icon;
            return <article key={item.title} className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm dark:border-slate-800 dark:bg-slate-900"><div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-300"><Icon className="h-5 w-5" /></div><h3 className="mt-5 text-lg font-semibold text-slate-900 dark:text-white">{item.title}</h3><p className="mt-2 text-sm leading-7 text-slate-600 dark:text-slate-400">{item.body}</p></article>;
          })}
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-5 pb-20 sm:px-8">
        <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-indigo-600 p-8 text-white md:flex-row md:items-center md:p-12">
          <div><h2 className="text-2xl font-semibold">Already working with Novel Web Agency?</h2><p className="mt-2 max-w-xl text-sm leading-6 text-indigo-100">Open your private workspace to review your website, follow project progress and send a request to the agency.</p></div>
          <button onClick={() => navigate(dashboardPath)} className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50">{user ? 'Open my workspace' : 'Client sign in'} <ArrowRight className="h-4 w-4" /></button>
        </div>
      </section>
      <div className="sr-only"><LayoutDashboard /></div>
    </div>
  );
};
