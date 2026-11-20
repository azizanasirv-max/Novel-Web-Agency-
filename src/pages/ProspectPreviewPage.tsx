import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, CalendarDays, CheckCircle2, Clock3, Droplets, Flame, MapPin, Phone, Send, ShieldCheck, Wrench, Zap } from 'lucide-react';

type ProspectKey = 'ea-sewer' | 'ps-plumbing' | 'mike-fish-plumbing';

const prospectData = {
  'ea-sewer': {
    name: 'EA Sewer Cleaning',
    descriptor: 'SEWER & DRAIN SPECIALISTS',
    location: 'Detroit, Michigan',
    phone: '+1 313-978-3913',
    smsNumber: '+13139783913',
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
    smsNumber: '+13139969250',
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
    smsNumber: '+18176373131',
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
  const [requestType, setRequestType] = useState<'appointment' | 'estimate'>('appointment');
  const [selectedService, setSelectedService] = useState<string>(data.services[0]);
  const [requestPrepared, setRequestPrepared] = useState(false);
  const submitRequest = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get('customer_name') || '').trim();
    const phone = String(form.get('customer_phone') || '').trim();
    const date = String(form.get('preferred_date') || 'Flexible');
    const time = String(form.get('preferred_time') || 'Flexible');
    const details = String(form.get('request_details') || '').trim();
    const message = [
      `Hello ${data.name}, I would like to ${requestType === 'appointment' ? 'request an appointment' : 'request an estimate'}.`,
      `Name: ${name}`, `My phone: ${phone}`, `Service: ${selectedService}`,
      requestType === 'appointment' ? `Preferred date: ${date}` : '',
      requestType === 'appointment' ? `Preferred time: ${time}` : '',
      details ? `Details: ${details}` : '',
      'Please contact me to confirm availability and next steps.'
    ].filter(Boolean).join('\\n');
    setRequestPrepared(true);
    window.location.href = `sms:${data.smsNumber}?body=${encodeURIComponent(message)}`;
  };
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
        <nav><a href="#services">Services</a><a href="#request">Book / quote</a><a href="#about">Why choose us</a><a className="prospect-header-call" href={`tel:${data.phone}`}><Phone size={15}/> Call now</a></nav>
      </header>

      {data.layout === 'emergency' && <section id="top" className="prospect-hero prospect-hero-emergency">
        <div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a><span className="prospect-response"><i/> Direct phone support</span></div><div className="prospect-promise-chip"><ShieldCheck size={18}/><b>{data.accent}</b></div></div>
        <div className="prospect-hero-visual"><div className="prospect-drain-graphic"><div className="prospect-pipe-ring"/><div className="prospect-pipe-ring second"/><div className="prospect-water-drop"><Droplets size={66}/></div><span className="prospect-graphic-label">DRAIN CLEARING<br/>DETROIT, MI</span></div><div className="prospect-hero-sticker"><b>NO OPENING?</b><span>NO CHARGE.</span></div></div>
      </section>}

      {data.layout === 'trust' && <section id="top" className="prospect-hero prospect-hero-trust">
        <div className="prospect-trust-photo prospect-trust-photo-real"><img src="https://images.unsplash.com/photo-1607472586893-edb57bdc0e39?auto=format&fit=crop&w=1400&q=85" alt="Professional plumber repairing pipes beneath a kitchen sink" loading="eager"/><div className="prospect-photo-shade"/><div className="prospect-photo-caption">DETROIT • RESIDENTIAL PLUMBING</div><div className="prospect-photo-tag"><Wrench size={15}/> REPAIRS • INSTALLATION • EMERGENCY</div></div>
        <div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a></div><div className="prospect-trust-points"><span><CheckCircle2/> Straightforward service</span><span><Clock3/> Emergency availability</span></div></div>
      </section>}

      {data.layout === 'heritage' && <section id="top" className="prospect-hero prospect-hero-heritage">
        <div className="prospect-heritage-backdrop">FAMILY OWNED <i>✳</i> LOCAL SERVICE <i>✳</i> SINCE 1981</div><div className="prospect-hero-copy"><div className="prospect-eyebrow"><span/> {data.heroEyebrow}</div><h1>{data.headline}</h1><p>{data.intro}</p><div className="prospect-hero-actions"><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={17}/> {data.primary}</a><a className="prospect-secondary" href={`mailto:${data.email}`}>Email the team <ArrowUpRight size={16}/></a></div><div className="prospect-heritage-badge"><span>LOCAL PLUMBING</span><b>DFW</b><small>FAMILY SERVICE</small></div></div><div className="prospect-heritage-visual"><div className="prospect-tool-illustration"><Wrench size={116}/><div className="prospect-tool-circle"/></div><div className="prospect-visual-note">HERE WHEN<br/>YOU NEED US.</div></div>
      </section>}

      <section className="prospect-proof-strip"><div><b>{data.facts[0].value}</b><span>{data.facts[0].label}</span></div><div><b>{data.facts[1].value}</b><span>{data.facts[1].label}</span></div><div><b>{data.location}</b><span>{data.serviceArea}</span></div></section>

      <section id="services" className="prospect-services"><div className="prospect-section-heading"><div className="prospect-eyebrow"><span/> WHAT WE CAN HELP WITH</div><h2>Help for the jobs<br/><em>that matter.</em></h2><p>Explore the services and call to discuss what is happening at your property.</p></div><div className="prospect-service-grid">{data.services.map((service,index)=>{const Icon=serviceIcons[index%serviceIcons.length];return <article key={service} className="prospect-service-card"><span className="prospect-service-icon"><Icon size={21}/></span><small>0{index+1}</small><h3>{service}</h3><p>Speak with the team about this service and the right next step for your property.</p><a href={`tel:${data.phone}`}>Discuss this service <ArrowUpRight size={15}/></a></article>;})}</div></section>

      <section id="request" className="prospect-request-section">
        <div className="prospect-request-intro">
          <div className="prospect-eyebrow"><span/> GET THE NEXT STEP STARTED</div>
          <h2>Tell us what<br/><em>needs fixing.</em></h2>
          <p>Request a visit or ask for an estimate in under a minute. Choose the service, share a preferred time and send the details directly by text.</p>
          <div className="prospect-request-benefits">
            <span><CheckCircle2 size={17}/> No account needed</span>
            <span><CheckCircle2 size={17}/> Quick request from your phone</span>
            <span><CheckCircle2 size={17}/> The team confirms availability</span>
          </div>
          <a className="prospect-request-call" href={`tel:${data.phone}`}><Phone size={17}/> Prefer to talk? {data.phone}</a>
        </div>
        <form className="prospect-request-form" onSubmit={submitRequest}>
          <div className="prospect-form-top"><span>REQUEST SERVICE</span><small><i/> Usually takes less than a minute</small></div>
          <div className="prospect-request-switch" role="group" aria-label="Request type">
            <button type="button" className={requestType === 'appointment' ? 'active' : ''} onClick={() => {setRequestType('appointment');setRequestPrepared(false);}}><CalendarDays size={16}/> Request appointment</button>
            <button type="button" className={requestType === 'estimate' ? 'active' : ''} onClick={() => {setRequestType('estimate');setRequestPrepared(false);}}><Send size={16}/> Get an estimate</button>
          </div>
          <label>What do you need help with?
            <select name="service" value={selectedService} onChange={event => setSelectedService(event.target.value)} required>
              {data.services.map(service => <option key={service} value={service}>{service}</option>)}
            </select>
          </label>
          <div className="prospect-form-row">
            <label>Your name<input name="customer_name" autoComplete="name" placeholder="Full name" required minLength={2}/></label>
            <label>Phone number<input name="customer_phone" type="tel" autoComplete="tel" placeholder="(555) 000-0000" required minLength={7}/></label>
          </div>
          {requestType === 'appointment' && <div className="prospect-form-row">
            <label>Preferred date<input name="preferred_date" type="date" min={new Date().toISOString().slice(0,10)} required/></label>
            <label>Preferred time<select name="preferred_time" defaultValue="" required><option value="" disabled>Select a time</option><option>Morning (8 AM–12 PM)</option><option>Afternoon (12 PM–5 PM)</option><option>Evening (5 PM–8 PM)</option><option>As soon as possible</option></select></label>
          </div>}
          <label>Describe the issue <span className="prospect-optional">(optional)</span><textarea name="request_details" rows={3} maxLength={500} placeholder="Tell us what happened, where the issue is, or any details that will help..."/></label>
          <button className="prospect-form-submit" type="submit"><Send size={17}/> {requestType === 'appointment' ? 'Send appointment request' : 'Request my estimate'} <ArrowRight size={17}/></button>
          <p className="prospect-form-note">This opens your phone's text app with your request prepared. Tap Send to contact the business. Your appointment is not confirmed until the team replies.</p>
          {requestPrepared && <p className="prospect-form-status" role="status">Your message is prepared. Complete sending it in your messaging app.</p>}
        </form>
      </section>
      <section className="prospect-next-steps">
        <div><span>01</span><b>Choose your service</b><p>Tell us what is happening and what kind of help you need.</p></div>
        <div><span>02</span><b>Send your request</b><p>Share your contact details and a time that works for you.</p></div>
        <div><span>03</span><b>Get confirmation</b><p>The business follows up to confirm availability and the next step.</p></div>
      </section>

      <section id="about" className="prospect-promise-section"><div className="prospect-promise-mark"><ShieldCheck size={34}/></div><div><div className="prospect-eyebrow"><span/> THE COMMITMENT</div><h2>{data.promise}</h2><p>{data.detail}</p></div><a className="prospect-cta" href={`tel:${data.phone}`}><Phone size={16}/> {data.phoneLabel}</a></section>

      <section className="prospect-contact"><div><div className="prospect-eyebrow"><span/> NEED A HAND?</div><h2>Let's get the<br/><em>problem moving.</em></h2><p>Call now and explain what is happening. We will help you understand the next step.</p></div><div className="prospect-contact-card"><span>CALL THE TEAM</span><a href={`tel:${data.phone}`} className="prospect-phone"><Phone size={21}/>{data.phone}</a>{'email' in data && <a className="prospect-email" href={`mailto:${data.email}`}>{data.email}</a>}<small><MapPin size={14}/>{data.location}</small></div></section>

      <footer className="prospect-footer"><a className="prospect-brand" href="#top"><span className="prospect-brand-mark">{prospect === 'ea-sewer' ? 'EA' : prospect === 'ps-plumbing' ? 'PS' : 'MF'}</span><span><b>{data.name}</b><small>{data.descriptor}</small></span></a><span>Serving {data.location}</span><a href={`tel:${data.phone}`}>Call {data.phone} <ArrowUpRight size={14}/></a></footer>
      <div className="prospect-preview-disclaimer">Private design concept prepared for review. Business details and pricing should be confirmed by the business before publication.</div>
    </main>
  );
};
