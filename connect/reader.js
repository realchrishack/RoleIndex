// Loaded by the web app and in the isolated world of a requested results tab.
// Read only the displayed listing fields. Never return page HTML or account data.
(() => {
  const names = {indeed:'Indeed', glassdoor:'Glassdoor', linkedin:'LinkedIn'};
  const text = s => typeof s === 'string' ? s.replace(/\s+/g,' ').trim().slice(0,300) : '';
  function queries(title, place) {
    const query = (base, args) => base+'?'+new URLSearchParams(args);
    // Glassdoor may ignore free-text states. Keep city names in links.
    const stateIds = {
      al:'105', 'alabama':'105',
      ak:'496', 'alaska':'496',
      az:'483', 'arizona':'483',
      ar:'1892', 'arkansas':'1892',
      ca:'2280', 'california':'2280',
      co:'2519', 'colorado':'2519',
      ct:'2697', 'connecticut':'2697',
      de:'3523', 'delaware':'3523',
      dc:'1211', 'district of columbia':'1211',
      fl:'3318', 'florida':'3318',
      ga:'3426', 'georgia':'3426',
      hi:'1385', 'hawaii':'1385',
      id:'132', 'idaho':'132',
      il:'302', 'illinois':'302',
      in:'2124', 'indiana':'2124',
      ia:'2733', 'iowa':'2733',
      ks:'3107', 'kansas':'3107',
      ky:'1141', 'kentucky':'1141',
      la:'2792', 'louisiana':'2792',
      me:'758', 'maine':'758',
      md:'3201', 'maryland':'3201',
      ma:'3399', 'massachusetts':'3399',
      mi:'527', 'michigan':'527',
      mn:'1775', 'minnesota':'1775',
      ms:'1553', 'mississippi':'1553',
      mo:'386', 'missouri':'386',
      mt:'669', 'montana':'669',
      ne:'792', 'nebraska':'792',
      nv:'2756', 'nevada':'2756',
      nh:'2403', 'new hampshire':'2403',
      nj:'39', 'new jersey':'39',
      nm:'1181', 'new mexico':'1181',
      ny:'428', 'new york':'428',
      nc:'1282', 'north carolina':'1282',
      nd:'3517', 'north dakota':'3517',
      oh:'2235', 'ohio':'2235',
      ok:'847', 'oklahoma':'847',
      or:'3163', 'oregon':'3163',
      pa:'3185', 'pennsylvania':'3185',
      ri:'3156', 'rhode island':'3156',
      sc:'3411', 'south carolina':'3411',
      sd:'1502', 'south dakota':'1502',
      tn:'1968', 'tennessee':'1968',
      tx:'1347', 'texas':'1347',
      ut:'255', 'utah':'255',
      vt:'1765', 'vermont':'1765',
      va:'323', 'virginia':'323',
      wa:'3020', 'washington':'3020',
      wv:'1939', 'west virginia':'1939',
      wi:'481', 'wisconsin':'481',
      wy:'1258', 'wyoming':'1258',
      pr:'1618', 'puerto rico':'1618',
    };
    const key=place.trim().toLowerCase();
    const area=Object.hasOwn(stateIds,key) ? {locT:'S',locId:stateIds[key]} : {locKeyword:place};
    return {
      indeed:query('https://www.indeed.com/jobs',{q:title,l:place}),
      glassdoor:query('https://www.glassdoor.com/Job/jobs.htm',{'sc.keyword':title,...area}),
      linkedin:query('https://www.linkedin.com/jobs/search/',{keywords:title,location:place})
    };
  }
  function listing(provider, raw, fallback='') {
    if (!Object.hasOwn(names,provider)) return '';
    const host = provider+'.com', origin='https://www.'+host;
    let url;
    try { url=new URL(raw || '/',origin); } catch {return '';}
    if (url.protocol!=='https:' || url.port || url.username || url.password ||
        !(url.hostname===host || url.hostname.endsWith('.'+host))) return '';
    const p=url.searchParams;
    if (provider==='linkedin') {
      const id=url.pathname.match(/^\/jobs\/view\/(?:[^/]*-)?(\d{6,18})\/?$/)?.[1] || fallback;
      return /^\d{6,18}$/.test(id) ? origin+'/jobs/view/'+id+'/' : '';
    }
    if (provider==='indeed') {
      const id=p.get('jk') || fallback;
      return /^[a-f\d]{16}$/i.test(id) ? origin+'/viewjob?jk='+id.toLowerCase() : '';
    }
    const id=p.get('jl') || p.get('jobListingId') || fallback;
    if (!/^\d{6,20}$/.test(id)) return '';
    return /^\/job-listing\/[a-zA-Z0-9,_%-]+\.htm$/.test(url.pathname) ?
      origin+url.pathname+'?jl='+id : origin+'/partner/jobListing.htm?jobListingId='+id;
  }
  const rules={
    indeed:{
      card:'.job_seen_beacon, .jobsearch-SerpJobCard, .resultContent, .jobsearch-ResultsList > li, [data-testid="slider_item"]',
      job:'a[data-jk], a.jcs-JobTitle, a[href*="jk="]',
      title:'[class~="jobTitle"] span[title], .jobTitle a, a.jcs-JobTitle, [data-testid="jobTitle"]',
      employer:'[data-testid="company-name"], .companyName, .company',
      place:'[data-testid="text-location"], .companyLocation, .location',
      age:'[data-testid="myJobsStateDate"], [data-testid="job-age"], .date',
      id:'data-jk'
    },
    glassdoor:{
      card:'[data-jobid], [data-test="jobListing"], [data-test="jobCard"], li[class*="JobsList_jobListItem"]',
      job:'a[data-test="job-title"], a[href*="jl="], a[href*="jobListingId="]',
      title:'[data-test="job-title"], [class*="JobCard_jobTitle"]',
      employer:'[data-test="employer-name"], [class*="EmployerProfile_employerName"], [class*="EmployerProfile_compactEmployerName"], [class*="JobCard_employerName"]',
      place:'[data-test="emp-location"], [data-test="location"], [class*="JobCard_location"]',
      age:'[data-test="job-age"], [data-test="job-age-text"], [class*="JobCard_listingAge"]',
      id:'data-jobid'
    },
    linkedin:{
      card:'.job-search-card, .base-search-card, .job-card-container, [data-occludable-job-id], .jobs-search-results__list-item, .jobs-search__results-list > li, [componentkey^="job-card-component-ref-"]',
      job:'a[href*="/jobs/view/"]',
      title:'.base-search-card__title, .job-card-list__title--link strong, .job-card-list__title, .job-card-list__title--link, .job-card-container__link strong, [data-testid="job-title"]',
      employer:'.base-search-card__subtitle, .job-card-container__primary-description, .artdeco-entity-lockup__subtitle, .job-card-container__company-name, [data-testid="company-name"]',
      place:'.job-search-card__location, .job-card-container__metadata-item, .artdeco-entity-lockup__caption, [data-testid="job-location"]',
      age:'time, .job-card-container__footer-job-state',
      id:'data-job-id'
    }
  };
  // Some LinkedIn search cards are buttons. The card ID is the job ID,
  // and the title is repeated for screen readers. Read the visible copy once.
  function linkedCard(card) {
    const id=card.getAttribute('componentkey')?.match(/^job-card-component-ref-(\d{6,18})$/)?.[1];
    if (!id) return null;
    const [heading, company, place, ...details]=card.querySelectorAll('p');
    const title=text((heading?.querySelector('[aria-hidden="true"]') || heading)?.textContent)
      .replace(/^Selected,\s*/i,'').replace(/\s*\(Verified job\)$/i,'').trim();
    if (!title || !text(company?.textContent) || !text(place?.textContent)) return null;
    const age=details.map(n=>text(n.textContent)).find(s=>/^(?:\d+\s*(?:[mhd]|minutes?|hours?|days?)(?: ago)?|just now|today)$/i.test(s));
    return {provider:'linkedin',url:listing('linkedin','',id),title,company:text(company.textContent),
      location:text(place.textContent),date:text(card.querySelector('time')?.getAttribute('datetime') || age)};
  }
  function collect(root, only) {
    const rows = new Map();
    for (const [provider,r] of Object.entries(rules)) {
      if (only && only!==provider) continue;
      for (const card of root.querySelectorAll(r.card)) {
        if (rows.size>=500) return [...rows.values()];
        if (card.closest('[hidden],[aria-hidden="true"]') ||
            /\b(?:no longer accepting applications|job (?:has )?expired|applications closed)\b/i.test(card.textContent)) continue;
        if (provider==='linkedin') {
          const result=linkedCard(card);
          if (result) {rows.set(result.url,result);continue;}
        }
        const get = s => text(card.querySelector(s)?.textContent);
        const link = card.querySelector(r.job);
        const urn=provider==='linkedin' && card.getAttribute('data-entity-urn')?.match(/^urn:li:jobPosting:(\d{6,18})$/);
        const fallback = link?.getAttribute(r.id) || card.getAttribute(r.id) || card.getAttribute('data-occludable-job-id') || urn?.[1] || '';
        const url = listing(provider,link?.getAttribute('href'),fallback);
        if (!url || rows.has(url)) continue;
        const title = (text(card.querySelector('a[href*="/jobs/view/"] strong')?.textContent) || get(r.title) || text(link?.textContent)).replace(/(?:\s+with verification|\s*Verified job)$/i,'').trim();
        const company = (text(card.querySelector('[class*="EmployerProfile_compactEmployerName"]')?.textContent) ||
          get(r.employer)).replace(/\s+\d\.\d\s*★?$/,'');
        if (!title || !company) continue;
        const date = card.querySelector('time')?.getAttribute('datetime');
        rows.set(url,{provider, title, company, url, location:get(r.place), date:text(date) || get(r.age)});
      }
    }
    return [...rows.values()];
  }
  globalThis.RoleIndexReader = {names,queries,listing,collect};
})();
