// Compares readings and percentiles from the old and new USGS services, using the app's own code.
// Makes about 50 requests, which is a large part of the hourly limit without a key.
const R=new URL('../src/', import.meta.url).href;
const { fetchSiteTimeSeries, fetchPercentileStats, fetchAvailableParameters } = await import(R+'api/usgs.js');
const { toChartSeries, usableSeries } = await import(R+'utils/parse.js');
const { zoneLabel } = await import(R+'utils/timezone.js');
const old = async u => { for (let i=0;i<2;i++) { try { const r = await fetch('https://waterservices.usgs.gov/nwis/'+u,{signal:AbortSignal.timeout(120000)}); return r.ok ? await r.text() : 'HTTP '+r.status; } catch(e){ var m=e.message; } } return 'ERR '+m; };
const cases = [['03339000','00060','2026-07-01','2026-07-03'],['14211400','00010','2026-07-01','2026-07-03'],['09380000','00060','2026-11-01','2026-11-02'],['15356000','00060','2026-11-20','2026-11-22'],['16103000','00065','2026-12-20','2026-12-21'],['05054000','00065','2026-12-20','2026-12-22'],['50038100','00060','2026-12-01','2026-12-02'],['08159000','00060','2026-11-01','2026-11-02'],['01646500','00060','2026-10-31','2026-11-02'],['11447650','00060','2026-12-01','2026-12-02'],['08161400','00065','2026-12-01','2026-12-02']];
for (const [s,p,a,b] of cases) {
  const [ot, nw] = await Promise.all([old(`iv/?format=json&sites=${s}&startDT=${a}&endDT=${b}&parameterCd=${p}&siteStatus=all`), fetchSiteTimeSeries(s,p,a,b).catch(e=>e)]);
  let oj; try { oj = JSON.parse(ot).value.timeSeries; } catch { console.log(s,p,'old:',ot.slice(0,80)); }
  if (nw instanceof Error) { console.log(s,p,'NEW ERR',nw.message); continue; }
  const sensors = (oj??[]).flatMap(t=>t.values).filter(v=>v.value.length);
  let c; try { c = nw.series.length ? toChartSeries(nw,'#000') : null; } catch(e) { console.log('  new:',e.message); }
  const n = nw.series[0]?.data ?? [];
  const cmp = sensors.map(v => { const m=new Map(v.value.map(x=>[+new Date(x.dateTime), +x.value===-999999?null:+x.value])); let same=0,diff=0,miss=0; for (const d of n) { if(!m.has(+d.date)) miss++; else if(m.get(+d.date)===d.value) same++; else diff++; } return `${v.value.length} old readings: ${same} same, ${diff} differ, ${miss} new only; old q=${[...new Set(v.value.flatMap(x=>x.qualifiers))]}; desc=${v.method?.[0]?.methodDescription}`; });
  console.log(`\n${s} ${p} ${nw.site.name} [${n[0]?zoneLabel(n[0].date,nw.site.zone):''}] new ${n.length} first ${n[0]?.date.toISOString()} old first ${sensors[0]?.value[0].dateTime} q=${[...new Set(n.flatMap(d=>d.qualifiers))]} methods=${JSON.stringify(usableSeries(nw).map(m=>m.label))}`);
  cmp.forEach(x=>console.log('   ',x));
}
for (const s of ['03339000','08159000','14211400','01646500','09380000']) {
  const { series } = await fetchSiteTimeSeries(s,'00060','2026-12-26','2026-12-27');
  const pct = await fetchPercentileStats(s,'00060',series[0].id);
  const rows = (await old(`stat/?format=rdb&sites=${s}&parameterCd=00060&statReportType=daily&statTypeCd=all`)).split('\n').filter(l=>!l.startsWith('#')).map(l=>l.split('\t'));
  if (!(pct instanceof Map) || rows.length<3) { console.log(s,'pct',pct,rows[0]); continue; }
  const h=rows[0], ix=k=>h.indexOf(k); let max=0, cnt=0, worst;
  for (const r of rows.slice(2)) { if (r.length<5) continue; const k=r[ix('month_nu')].padStart(2,'0')+'-'+r[ix('day_nu')].padStart(2,'0'), q=pct.get(k); if(!q) { console.log('missing',k); continue; } cnt++; for (const [a,b] of [['p10_va','P10'],['p25_va','P25'],['p75_va','P75'],['p90_va','P90'],['min_va','min'],['max_va','max']]) { const o=+r[ix(a)]; if(!r[ix(a)]||!o) continue; const e=Math.abs(o-q[b])/Math.abs(o); if(e>max){max=e;worst=[k,b,o,q[b]];} } if (+r[ix('count_nu')]!==q.n) worst??=['n',k,r[ix('count_nu')],q.n]; }
  console.log(s,'percentile days',pct.size,'compared',cnt,'largest difference',(max*100).toFixed(2)+'%',worst);
}
console.log(await fetchAvailableParameters('03086500'), await fetchAvailableParameters('99999999').catch(e=>e.kind));
