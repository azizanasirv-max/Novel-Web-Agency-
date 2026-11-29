import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, Check, CheckCircle2, ChevronDown, Globe2, Layers3, MessageSquareText, ShieldCheck, Sparkles, Workflow, Zap, Menu } from 'lucide-react';

interface HomePageProps {
  navigate: (path: string) => void;
  user: any | null;
}

const services = [
  { icon: Globe2, number: '01', title: 'Websites that win trust', body: 'Distinctive, fast websites that make your business easier to understand, remember and choose.', tag: 'DESIGN & DEVELOPMENT' },
  { icon: Workflow, number: '02', title: 'A delivery process that works', body: 'A clear path from discovery to launch, with milestones, reviews and decisions kept in one place.', tag: 'PROJECT DELIVERY' },
  { icon: Layers3, number: '03', title: 'A workspace built around you', body: 'See progress, review your website, follow payments and send requests without chasing updates.', tag: 'CLIENT EXPERIENCE' },
  { icon: Zap, number: '04', title: 'Support beyond launch', body: 'Keep your online presence current with practical maintenance and ongoing improvements.', tag: 'ONGOING CARE' }
];

const steps = [
  { number: '01', title: 'Start with clarity', body: 'We learn about your business, customers and what the website needs to achieve.' },
  { number: '02', title: 'Make it real', body: 'We design and build, then share progress so you can review the work as it takes shape.' },
  { number: '03', title: 'Launch with confidence', body: 'Approve the finished experience and keep everything organized in your workspace.' }
];

const faqs = [
  { q: 'How does a project get started?', a: 'Start a conversation with our team. We will understand your business, discuss the scope and outline the next steps before work begins.' },
  { q: 'Can I review my website before it launches?', a: 'Yes. Your project moves through a review stage so you can see the work, share feedback and approve the result before launch.' },
  { q: 'What can I do in the client workspace?', a: 'You can follow project progress, review website previews, check payment records and send support or update requests.' }
];

export const HomePage: React.FC<HomePageProps> = ({ navigate, user }) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  useEffect(() => {
    const nodes = document.querySelectorAll<HTMLElement>('[data-reveal]');
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { nodes.forEach(node => node.classList.add('is-visible')); return; }
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); }
    }), { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, []);
  const dashboardPath = user?.role === 'admin' ? '/admin' : user?.role === 'client' ? '/portal' : '/client-login';

  return (
    <main className="nwa-redesign">
      <section className="nr-hero">
        <div className="nr-hero-grid">
          <div className="nr-hero-copy">
            <div className="nr-kicker"><span className="nr-kicker-dot"/> INDEPENDENT DIGITAL STUDIO <span className="nr-kicker-line"/></div>
            <h1>Make your<br/>business <em>impossible</em><br/>to overlook.</h1>
            <p className="nr-hero-lede">We create considered websites and a better way to manage the work behind them. Clear thinking, confident design, and a client experience that feels effortless.</p>
            <div className="nr-hero-actions">
              <a className="nr-btn nr-btn-dark" href="#services">Explore our approach <ArrowUpRight size={17}/></a>
              <button className="nr-link-button" onClick={() => navigate(dashboardPath)}>{user ? 'Open your workspace' : 'Client sign in'} <ArrowRight size={16}/></button>
            </div>
            <div className="nr-hero-note"><span><Check size={14}/> Thoughtful by design</span><span><Check size={14}/> Clear from day one</span></div>
          </div>
          <div className="nr-hero-art" aria-label="Preview of a modern business website and client workspace">
            <div className="nr-art-backdrop"/>
            <div className="nr-art-index">Nº 01 <span>THE DIGITAL FIRST IMPRESSION</span></div>
            <div className="nr-browser-card">
              <div className="nr-browser-chrome"><div><i/><i/><i/></div><span>yourbusiness.com</span><ArrowUpRight size={13}/></div>
              <div className="nr-browser-page">
                <div className="nr-mini-nav"><b>STUDIO<span>.</span></b><span>ABOUT　 SERVICES　 CONTACT</span><i><ArrowUpRight size={12}/></i></div>
                <div className="nr-mini-content">
                  <div className="nr-mini-label">A NEW PERSPECTIVE</div>
                  <div className="nr-mini-headline">Built around<br/><i>what matters.</i></div>
                  <div className="nr-mini-copy">A clearer story. A stronger presence.</div>
                  <div className="nr-mini-cta">DISCOVER MORE <ArrowUpRight size={11}/></div>
                </div>
                <div className="nr-mini-footer"><span>DESIGN WITH INTENTION</span><span>01 / 03</span></div>
              </div>
            </div>
            <div className="nr-float-status"><span className="nr-status-icon"><CheckCircle2 size={17}/></span><span><b>Looking good.</b><small>Your preview is ready</small></span><span className="nr-status-live">LIVE</span></div>
            <div className="nr-art-caption"><span>01 — DIGITAL PRESENCE</span><span>DESIGNED TO MOVE YOU FORWARD</span></div>
            <div className="nr-vertical-word">NOVEL / WEB / AGENCY</div>
          </div>
        </div>
        <a className="nr-scroll-cue" href="#services"><span>SCROLL TO EXPLORE</span><ArrowDown size={14}/></a>
      </section>

      <section className="nr-marquee" aria-label="Our approach"><div className="nr-marquee-track"><span>STRATEGY FIRST</span><i>✳</i><span>DESIGN WITH PURPOSE</span><i>✳</i><span>BUILT FOR PEOPLE</span><i>✳</i><span>SUPPORT THAT LASTS</span><i>✳</i><span>STRATEGY FIRST</span><i>✳</i><span>DESIGN WITH PURPOSE</span><i>✳</i></div></section>

      <section id="services" className="nr-services nr-section" data-reveal>
        <div className="nr-section-top"><div><div className="nr-kicker nr-kicker-light">01 / WHAT WE DO</div><h2>Good design is only<br/>the <em>beginning.</em></h2></div><p>We bring the website and the working relationship together, so the whole experience feels considered — not just the final screen.</p></div>
        <div className="nr-service-grid">{services.map(item => { const Icon = item.icon; return <article className="nr-service-card" key={item.number}><div className="nr-card-top"><span>{item.number}</span><Icon size={21}/></div><div><div className="nr-card-tag">{item.tag}</div><h3>{item.title}</h3><p>{item.body}</p></div><div className="nr-card-bottom"><span>EXPLORE CAPABILITY</span><ArrowUpRight size={16}/></div></article>; })}</div>
      </section>

      <section className="nr-section" data-reveal aria-labelledby="service-offers-title">
        <div className="nr-section-top"><div><div className="nr-kicker nr-kicker-light">02 / OUR SERVICES</div><h2 id="service-offers-title">Choose the support<br/><em>your business needs.</em></h2></div><p>Start with a professional website, or combine it with ongoing Google visibility and reputation support.</p></div>
        <div className="grid gap-5 md:grid-cols-2">
          <article className="rounded-2xl border border-slate-300 bg-white p-7 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">01 · Website only</p>
            <h3 className="mt-3 text-2xl font-bold">A professional website</h3>
            <p className="mt-3 text-sm leading-6 text-slate-600">A mobile-friendly website designed around your business, services and customer enquiries.</p>
            <ul className="mt-5 space-y-2 text-sm text-slate-700"><li>Website design and development</li><li>Mobile-responsive pages</li><li>Contact and WhatsApp links</li><li>Domain and managed hosting setup</li><li>Preview, approval and launch</li></ul>
          </article>
          <article className="rounded-2xl border border-slate-900 bg-[#13251e] p-7 text-white shadow-sm">
            <p className="text-xs font-bold uppercase tracking-wider text-[#d7f36a]">02 · Website + GBP</p>
            <h3 className="mt-3 text-2xl font-bold">Website and local visibility</h3>
            <p className="mt-3 text-sm leading-6 text-slate-300">Everything in Website Only, plus ongoing Google Business Profile and reputation management.</p>
            <ul className="mt-5 space-y-2 text-sm text-slate-100"><li>Website design and development</li><li>Google Business Profile audit and optimization</li><li>Profile updates, photos and posts</li><li>Review monitoring and professional responses</li><li>Genuine customer review-request process</li><li>Monthly activity and performance reporting</li></ul>
          </article>
        </div>
      </section>

      <section className="nr-manifesto nr-section" data-reveal><div className="nr-manifesto-number">02 / THE DIFFERENCE</div><div className="nr-manifesto-body"><h2>Less chasing.<br/><em>More moving forward.</em></h2><p>Great websites come from good collaboration. We make the process visible, keep decisions close and give you one place to see what is happening — from first draft to ongoing care.</p><button onClick={() => navigate(dashboardPath)} className="nr-btn nr-btn-outline">Explore the client workspace <ArrowUpRight size={16}/></button></div><div className="nr-manifesto-stamp"><span>BUILT ON</span><b>CLARITY</b><i>✳</i><span>MADE TO LAST</span></div></section>

      <section className="nr-process nr-section" data-reveal><div className="nr-section-top"><div><div className="nr-kicker nr-kicker-light">03 / HOW IT WORKS</div><h2>A clear path.<br/><em>Beautiful outcomes.</em></h2></div><p>No mystery, no unnecessary complexity. Just a thoughtful sequence that keeps you involved and your project moving.</p></div><div className="nr-process-grid">{steps.map((step,index)=><article className="nr-process-step" key={step.number}><div className="nr-process-number">{step.number}<span>{index===0?'DISCOVER':index===1?'CREATE':'DELIVER'}</span></div><h3>{step.title}</h3><p>{step.body}</p><div className="nr-process-line"><span/></div></article>)}</div></section>

      <section className="nr-workspace" data-reveal><div className="nr-workspace-inner"><div className="nr-workspace-copy"><div className="nr-kicker nr-kicker-light">04 / YOUR PROJECT, IN VIEW</div><h2>A better client<br/>experience is<br/><em>part of the work.</em></h2><p>Your private workspace puts the important things in reach: project stages, website previews, payment records and direct requests to our team.</p><button className="nr-btn nr-btn-paper" onClick={() => navigate(dashboardPath)}>{user ? 'Open your workspace' : 'Enter client workspace'} <ArrowUpRight size={17}/></button></div><div className="nr-dashboard-mock"><div className="nr-dash-top"><span><b>N</b> CLIENT SPACE</span><span className="nr-dash-avatar">M</span></div><div className="nr-dash-greeting">Good morning<span>.</span><small>Here is where things stand.</small></div><div className="nr-dash-project"><div><span>YOUR WEBSITE</span><b>Website redesign</b><small><i/> In progress</small></div><div className="nr-dash-progress"><span>PROJECT PROGRESS</span><b>68%</b><i><i/></i></div></div><div className="nr-dash-bottom"><span><MessageSquareText size={14}/> 2 project updates</span><span><ShieldCheck size={14}/> Private & secure</span></div></div><div className="nr-workspace-orbit"/></div></section>

      <section className="nr-faq nr-section" data-reveal><div className="nr-faq-intro"><div className="nr-kicker nr-kicker-light">05 / GOOD TO KNOW</div><h2>A few things<br/><em>you might ask.</em></h2><p>Still have a question? We are happy to talk through your project.</p><button onClick={() => navigate(dashboardPath)} className="nr-link-button nr-link-light">Talk to our team <ArrowUpRight size={16}/></button></div><div className="nr-faq-list">{faqs.map((faq,index)=><article className={openFaq===index?'nr-faq-item is-open':'nr-faq-item'} key={faq.q}><button aria-expanded={openFaq===index} onClick={() => setOpenFaq(openFaq===index?null:index)}><span><i>0{index+1}</i>{faq.q}</span><ChevronDown size={18}/></button>{openFaq===index&&<p>{faq.a}</p>}</article>)}</div></section>

      <section className="nr-final"><div className="nr-final-inner"><div className="nr-kicker">06 / YOUR NEXT CHAPTER</div><h2>Ready to make<br/>something <em>matter?</em></h2><div className="nr-final-bottom"><p>Let's build an online presence that reflects the quality of your business.</p><button onClick={() => navigate(dashboardPath)} className="nr-btn nr-btn-dark">{user ? 'Go to your workspace' : 'Start a conversation'} <ArrowUpRight size={17}/></button></div></div><span className="nr-final-mark">N.</span></section>
    </main>
  );
};
