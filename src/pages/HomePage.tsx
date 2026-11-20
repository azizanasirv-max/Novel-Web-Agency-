import React, { useEffect } from 'react';
import { ArrowRight, ArrowUpRight, Check, CheckCircle2, Globe2, Layers3, MessageSquareText, ShieldCheck, Sparkles, Workflow, Zap } from 'lucide-react';

interface HomePageProps {
  navigate: (path: string) => void;
  user: any | null;
}

const services = [
  { icon: Globe2, number: '01', title: 'Professional websites', body: 'A polished, mobile-first website that makes your services clear and gives customers a simple way to reach you.' },
  { icon: Workflow, number: '02', title: 'Managed project delivery', body: 'A structured process from business information and agreement through design, review and launch.' },
  { icon: MessageSquareText, number: '03', title: 'Ongoing website care', body: 'A direct channel for updates and support, with project communication organized in your private workspace.' }
];

const steps = [
  { number: '01', title: 'Understand your business', body: 'We collect the essential details about your business, services and goals before work begins.' },
  { number: '02', title: 'Design and build', body: 'Your website is prepared for mobile and desktop, then shared for your review.' },
  { number: '03', title: 'Review and launch', body: 'You follow progress, share feedback and keep your project details in one secure place.' }
];

export const HomePage: React.FC<HomePageProps> = ({ navigate, user }) => {\n  useEffect(() => {\n    const nodes = document.querySelectorAll<HTMLElement>('.nwa-reveal');\n    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { nodes.forEach(node => node.classList.add('is-visible')); return; }\n    const observer = new IntersectionObserver(entries => entries.forEach(entry => { if (entry.isIntersecting) { entry.target.classList.add('is-visible'); observer.unobserve(entry.target); } }), { threshold: 0.12, rootMargin: '0px 0px -35px 0px' });\n    nodes.forEach(node => observer.observe(node));\n    return () => observer.disconnect();\n  }, []);
  const dashboardPath = user?.role === 'admin' ? '/admin' : user?.role === 'client' ? '/portal' : '/client-login';

  return (
    <div className="nwa-public"><div className="nwa-scroll-progress" aria-hidden="true" />
      <section className="nwa-hero">
        <div className="nwa-hero-glow nwa-hero-glow-one" />
        <div className="nwa-hero-glow nwa-hero-glow-two" />
        <div className="nwa-public-container nwa-hero-grid">
          <div className="nwa-hero-copy">
            <div className="nwa-eyebrow nwa-eyebrow-light"><Sparkles size={14}/> DIGITAL PRESENCE, BUILT WITH PURPOSE</div>
            <h1>A better website starts with a <span>clearer first impression.</span></h1>
            <p className="nwa-hero-description">We help local businesses present themselves professionally online with thoughtful websites, a clear delivery process and reliable ongoing support.</p>
            <div className="nwa-hero-actions">
              <a href="#services" className="nwa-button nwa-button-lime">Explore what we do <ArrowRight size={16}/></a>
              <button type="button" onClick={() => navigate(dashboardPath)} className="nwa-button nwa-button-glass">{user ? 'Open my workspace' : 'Client sign in'} <ArrowUpRight size={16}/></button>
            </div>
            <div className="nwa-hero-points">
              <span><CheckCircle2 size={15}/> Mobile-first design</span>
              <span><CheckCircle2 size={15}/> Clear project communication</span>
              <span><CheckCircle2 size={15}/> Ongoing support options</span>
            </div>
          </div>
          <div className="nwa-hero-visual" aria-label="Illustration of a professionally designed business website">
            <div className="nwa-orbit nwa-orbit-one"/>
            <div className="nwa-orbit nwa-orbit-two"/>
            <div className="nwa-browser">
              <div className="nwa-browser-bar"><div className="nwa-browser-dots"><i/><i/><i/></div><div className="nwa-browser-address">yourbusiness.com</div><span className="nwa-browser-lock"><ShieldCheck size={12}/> Secure</span></div>
              <div className="nwa-browser-content">
                <div className="nwa-site-nav"><span className="nwa-site-logo"><span>N</span> YOUR BUSINESS</span><div><i/><i/><i/></div></div>
                <div className="nwa-site-hero">
                  <div className="nwa-site-kicker">WELCOME TO YOUR NEXT CHAPTER</div>
                  <div className="nwa-site-title">Make a great<br/>first impression.</div>
                  <div className="nwa-site-line"/><div className="nwa-site-line short"/>
                  <div className="nwa-site-cta">Explore our services <ArrowUpRight size={11}/></div>
                </div>
                <div className="nwa-site-bottom"><div><Globe2 size={15}/><span>Built for your business</span></div><div><Zap size={15}/><span>Ready for every screen</span></div></div>
              </div>
            </div>
            <div className="nwa-float-card nwa-float-card-top"><span className="nwa-float-icon"><Check size={15}/></span><span><b>Project progress</b><small>Clear at every step</small></span></div>
            <div className="nwa-float-card nwa-float-card-bottom"><span className="nwa-float-icon nwa-float-icon-soft"><MessageSquareText size={15}/></span><span><b>One place to connect</b><small>Your private client workspace</small></span></div>
          </div>
        </div>
        <div className="nwa-hero-bottom"><div className="nwa-public-container nwa-hero-bottom-inner"><span>DESIGNED FOR REAL BUSINESSES</span><div><span><Check size={14}/> Clear communication</span><span><Check size={14}/> Practical delivery</span><span><Check size={14}/> Professional presence</span></div></div></div>
      </section>

      <section id="services" className="nwa-public-section nwa-services-section nwa-reveal">
        <div className="nwa-public-container">
          <div className="nwa-section-heading"><div><div className="nwa-eyebrow"><span/> WHAT WE DO</div><h2>Everything you need to show up <em>professionally.</em></h2></div><p>From the first conversation to the final review, we keep the work focused, the process understandable and your project easy to follow.</p></div>
          <div className="nwa-service-grid">{services.map(item=>{const Icon=item.icon;return <article className="nwa-service-card nwa-reveal" key={item.number}><div className="nwa-service-top"><span className="nwa-service-icon"><Icon size={20}/></span><span>{item.number}</span></div><h3>{item.title}</h3><p>{item.body}</p><div className="nwa-service-rule"/></article>;})}</div>
        </div>
      </section>

      <section className="nwa-process-section nwa-reveal">
        <div className="nwa-public-container nwa-process-grid">
          <div className="nwa-process-intro"><div className="nwa-eyebrow"><span/> A STRAIGHTFORWARD PROCESS</div><h2>Good work.<br/><em>Clear steps.</em></h2><p>You always know what stage your project is at and where to go when you need something.</p><button onClick={()=>navigate(dashboardPath)} className="nwa-text-link">{user?'Go to your workspace':'Client workspace'} <ArrowUpRight size={16}/></button></div>
          <div className="nwa-steps">{steps.map((step,index)=><article className="nwa-step" key={step.number}><div className="nwa-step-number">{step.number}</div><div className="nwa-step-content"><h3>{step.title}</h3><p>{step.body}</p></div><div className="nwa-step-check"><Check size={16}/></div></article>)}</div>
        </div>
      </section>

      <section className="nwa-workspace-promo nwa-reveal">
        <div className="nwa-public-container"><div className="nwa-promo-card"><div className="nwa-promo-decoration"/><div className="nwa-promo-copy"><div className="nwa-eyebrow nwa-eyebrow-light"><Layers3 size={14}/> YOUR PROJECT, ORGANIZED</div><h2>Your work deserves a workspace as clear as the result.</h2><p>Clients can review website progress, follow projects, check payment records and send requests through one private portal.</p><button onClick={()=>navigate(dashboardPath)} className="nwa-button nwa-button-lime">{user?'Open my workspace':'Client sign in'} <ArrowRight size={16}/></button></div><div className="nwa-promo-preview"><div className="nwa-preview-top"><span>CLIENT WORKSPACE</span><span className="nwa-preview-status"><i/> PRIVATE</span></div><div className="nwa-preview-welcome">Your project overview</div><div className="nwa-preview-cards"><div><span>PROJECT STATUS</span><b>In progress</b><i className="nwa-preview-progress"><i/></i></div><div><span>YOUR WEBSITE</span><b>Design review</b><small>Preview available</small></div></div><div className="nwa-preview-row"><span><MessageSquareText size={14}/> Project communication</span><span>Workspace <ArrowUpRight size={12}/></span></div></div></div></div>
      </section>

      <section className="nwa-final-cta nwa-reveal"><div className="nwa-public-container"><div><div className="nwa-eyebrow"><span/> READY WHEN YOU ARE</div><h2>Make your next online impression count.</h2><p>Explore our services or return to your private workspace.</p></div><div className="nwa-final-actions"><a href="#services" className="nwa-button nwa-button-dark">Explore services <ArrowRight size={16}/></a><button onClick={()=>navigate(dashboardPath)} className="nwa-button nwa-button-outline">{user?'Open workspace':'Client sign in'} <ArrowUpRight size={16}/></button></div></div></section>
    </div>
  );
};
