import React, { useEffect } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, CheckCircle2, Clock3, Droplets, Flame, MapPin, Phone, ShieldCheck, Wrench, Zap } from 'lucide-react';

type ProspectKey = 'ea-sewer' | 'ps-plumbing' | 'mike-fish-plumbing';

const prospectData = {
  'ea-sewer': {
    name: 'EA Sewer Cleaning',
    descriptor: 'SEWER & DRAIN SPECIALISTS',
    location: 'Detroit, Michigan',
    phone: '+1 313-978-3913',
    heroEyebrow: 'WHEN THE DRAIN STOPS, WE GET TO WORK',
    headline: <>A clear way<br/>through the <em>backup.</em></>,
    intro: 'Straightforward sewer and drain cleaning for Detroit homes. Get help with stubborn clogs, backed-up drains and urgent plumbing problems.',
    primary: 'Call for drain service',
    accent: 'No opening. No charge.',
    services: ['Main drain cleaning', 'Basement backup response', 'Main sewer line clearing', 'After-hours drain service'],
    facts: [{value:'$120',label:'Local main drain service'},{value:'$180',label:'After-hours service after 6 PM'}],
    promise: 'If we don’t open it, no charge.',
    detail: 'A simple promise: if the drain is not opened, you are not charged for the service.',
    palette: 'ea',
    layout: 'emergency',
    phoneLabel: 'Speak with the team',
    serviceArea: 'Serving Detroit and nearby communities'
  },
  'ps-plumbing': {
    name: 'PS Plumbing Services',
    descriptor: 'PLUMBING • DRAINS • EMERGENCY SERVICE',
    location: 'Detroit, Michigan',
    phone: '+1 313-996-9250',
    heroEyebrow: 'DEPENDABLE PLUMBING, WITHOUT THE RUNAROUND',
    headline: <>When home<br/>needs a <em>plumber.</em></>,
    intro: 'From drain snaking and sump pumps to water heaters and gas lines, get a clear next step when something at home needs attention.',
    primary: 'Call PS Plumbing',
    accent: 'Here when plumbing cannot wait.',
    services: ['Drain snaking from $60', 'Hot water tank replacement', 'Sump pump service', 'Gas line installation', 'Flooded basement pumping', '24-hour emergency plumbing'],
    facts: [{value:'$60+',label:'Starting drain snaking price'},{value:'24/7',label:'Emergency availability'}],
    promise: 'Clear answers. Practical plumbing help.',
    detail: 'Tell us what is happening. We will help you understand the next step and the service your home may need.',
    palette: 'ps',
    layout: 'trust',
    phoneLabel: 'Talk to a plumber',
    serviceArea: 'Detroit, Michigan and surrounding areas'
  },
  'mike-fish-plumbing': {
    name: 'Mike Fish Plumbing',
    descriptor: 'FAMILY-OWNED PLUMBING',
    location: 'Justin, Texas • DFW Metro',
    phone: '+1 817-637-3131',
    email: 'mfish553@gmail.com',
    heroEyebrow: 'A FAMILY NAME IN PLUMBING',
    headline: <>Good work.<br/><em>Good people.</em><br/>No guesswork.</>,
    intro: 'Plumbing support for homes across Justin and the DFW area. From water heaters and leaks to gas lines and urgent repairs, get in touch with a local team.',
    primary: 'Call Mike Fish Plumbing',
    accent: 'Family-owned service. Built on experience.',
    services: ['24/7 emergency plumbing', 'Water heater installation', 'Gas fireplace replacement', 'Slab and yard pipe repairs', 'Leak detection'],
    facts: [{value:'Family-owned',label:'A local plumbing business'},{value:'24/7',label:'Emergency plumbing'}],
    promise: 'The right help, right when you need it.',
    detail: 'Describe the issue and the team can help you work out the next step for your home.',
    palette: 'mike',
    layout: 'heritage',
    phoneLabel: 'Call the plumbing team',
    serviceArea: 'Justin, Texas and the DFW Metro'
  }
} as const;

const serviceIcons = [Droplets, Wrench, Flame, ShieldCheck, Zap, Clock3];

export const ProspectPreviewPage: React.FC<{ prospect: ProspectKey }> = ({ prospect }) => {
  const data = prospectData[prospect];
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${data.name} | Website Concept Preview`;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previousRobots = meta?.content;
    if (!meta) { meta = document.createElement('meta'); meta.name = 'robots'; document.head.appendChild(meta); }
    meta.content = 'noindex, nofollow';
    return () => { document.title = previousTitle; if (meta) meta.content = previousRobots || 'index, follow'; };
  }, [data.name]);

  return (
    <main className={`prospect-site prospect-${data.palette}`}>
      <div className="prospect-preview-ribbon"><span>WEBSITE CONCEPT</span><span>PRIVATE PREVIEW • NOT YET LIVE</span></div>
      <header className="prospect-header">
        <a className="prospect-brand" href="#top" aria-label={data.name + ' home'}>
          <span className="prospect-brand-mark">{prospect === 'ea-sewer' ? 'EA' : prospect === 'ps-plumbing' ? 'PS' : 'MF'}</span>
          <span><b>{data.name}</b><small>{data.descriptor}</small></span>
        </a>
        <nav><a href="#services">Services</a><a href="#about">Why choose us</a><a className="prospect-header-call" href={`tel:${data.phone}`}><Phone size={15}/> Call now</a></nav>
      </header>

      {data.layout === 'emergency' && <section id="top" className="prospect-hero prospect-hero-emergency">
        <div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a><span className="prospect-response"><i/> Direct phone support</span></div><div className="prospect-promise-chip"><ShieldCheck size={18}/><b>{data.accent}</b></div></div>
        <div className="prospect-hero-visual"><div className="prospect-drain-graphic"><div className="prospect-pipe-ring"/><div className="prospect-pipe-ring second"/><div className="prospect-water-drop"><Droplets size={66}/></div><span className="prospect-graphic-label">DRAIN CLEARING<br/>DETROIT, MI</span></div><div className="prospect-hero-sticker"><b>NO OPENING?</b><span>NO CHARGE.</span></div></div>
      </section>}

      {data.layout === 'trust' && <section id="top" className="prospect-hero prospect-hero-trust">
        <div className="prospect-trust-photo"><div className="prospect-plumbing-illustration"><div className="prospect-house"><span/><i/><b/></div><div className="prospect-pipe-shape"/></div><div className="prospect-photo-caption">DETROIT • RESIDENTIAL PLUMBING</div></div>
        <div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a></div><div className="prospect-trust-points"><span><CheckCircle2/> Straightforward service</span><span><Clock3/> Emergency availability</span></div></div>
      </section>}

      {data.layout === 'heritage' && <section id="top" className="prospect-hero prospect-hero-heritage">
        <div className="prospect-heritage-backdrop">FAMILY OWNED <i>✳</i> LOCAL SERVICE <i>✳</i> SINCE 1981</div><div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a><a className="prospect-secondary" href={`mailto:${data.email}`}>Email the team <ArrowUpRight size={16}/></a></div><div className="prospect-heritage-badge"><span>LOCAL PLUMBING</span><b>DFW</b><small>FAMILY SERVICE</small></div></div><div className="prospect-heritage-visual"><div className="prospect-tool-illustration"><Wrench size={116}/><div className="prospect-tool-circle"/></div><div className="prospect-visual-note">HERE WHEN<br/>YOU NEED US.</div></div>
      </section>}

      <section className="prospect-proof-strip"><div><b>{data.facts[0].value}</b><span>{data.facts[0].label}</span></div><div><b>{data.facts[1].value}</b><span>{data.facts[1].label}</span></div><div><b>{data.location}</b><span>{data.serviceArea}</span></div></section>

      <section id="services" className="prospect-services"><div className="prospect-section-heading"><div className="prospect-eyebrow"><span/> WHAT WE CAN HELP WITH</div><h2>Help for the jobs<br/><em>that matter.</em></h2><p>Explore the services and call to discuss what is happening at your property.</p></div><div className="prospect-service-grid">{data.services.map((service,index)=>{const Icon=serviceIcons[index%serviceIcons.length];return <article key={service} className="prospect-service-card"><span className="prospect-service-icon"><Icon size={21}/></span><small>0{index+1}</small><h3>{service}</h3><p>Speak with the team about this service and the right next step for your property.</p><a href={`tel:${data.phone}`}>Discuss this service <ArrowUpRight size={15}/></a></article>;})}</div></section>

      <section id="about" className="prospect-promise-section"><div className="prospect-promise-mark"><ShieldCheck size={34}/></div><div><div className="prospect-eyebrow"><span/> THE COMMITMENT</div><h2>{data.promise}</h2><p>{data.detail}</p></div><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={16}/> {data.phoneLabel}</a></section>

      <section className="prospect-contact"><div><div className="prospect-eyebrow"><span/> NEED A HAND?</div><h2>Let's get the<br/><em>problem moving.</em></h2><p>Call now and explain what is happening. We will help you understand the next step.</p></div><div className="prospect-contact-card"><span>CALL THE TEAM</span><a href={`tel:${data.phone}`} className="prospect-phone"><Phone size={21}/>{data.phone}</a>{'email' in data && <a className="prospect-email" href={`mailto:${data.email}`}>{data.email}</a>}<small><MapPin size={14}/>{data.location}</small></div></section>

      <footer className="prospect-footer"><a className="prospect-brand" href="#top"><span className="prospect-brand-mark">{prospect === 'ea-sewer' ? 'EA' : prospect === 'ps-plumbing' ? 'PS' : 'MF'}</span><span><b>{data.name}</b><small>{data.descriptor}</small></span></a><span>Serving {data.location}</span><a href={`tel:${data.phone}`}>Call {data.phone} <ArrowUpRight size={14}/></a></footer>
      <div className="prospect-preview-disclaimer">Private design concept prepared for review. Business details and pricing should be confirmed by the business before publication.</div>
    </main>
  );
};
