# Records sample USGS responses into tests/fixtures. Run from the repo root: python3 -I tests/fixtures/record.py
# Makes about 20 requests, and none for samples that exist: delete a file to record it again.
# Waits when USGS says the hourly limit is reached. The old service (waterservices) ends 2027-02-22.
import calendar,json,os,urllib.request,urllib.parse,time
N='https://api.waterdata.usgs.gov'; O=N+'/ogcapi/v1/collections/'; W='https://waterservices.usgs.gov/nwis/'
def get(u):
    for i in range(3):
        try: return urllib.request.urlopen(u,timeout=120).read().decode()
        except urllib.error.HTTPError as e:
            err=e; wait=int(e.headers.get('Retry-After') or 3600)+5 if e.code==429 else 2
            print('HTTP',e.code,'- waiting',wait,'s',flush=True); time.sleep(wait)
        except Exception as e: err=e; time.sleep(2)
    raise err
def path(name): return f'tests/fixtures/{name}.json'
def save(name,url,data):
    json.dump({'recorded':time.strftime('%Y-%m-%d'),'url':url,'body':data},open(path(name),'w'),indent=1,ensure_ascii=False); print(name,len(json.dumps(data)),flush=True)
def ogc(name,url,keep=lambda fs:fs):
    if os.path.exists(path(name)): return
    d=json.loads(get(url)); d['features']=keep(d['features']); d['links']=[l for l in d['links'] if l['rel']=='next']; save(name,url,d)
def old(name,url):
    if os.path.exists(path(name)): return
    d=json.loads(get(url)); ts=d['value']['timeSeries']; save(name,url,{'value':{'timeSeries':[{'sourceInfo':{k:t['sourceInfo'][k] for k in('siteName','siteCode')},'values':t['values']} for t in ts]}})
P='&properties=time_series_id,time,value,approval_status,qualifier&skipGeometry=true&limit=50000'
SP='&limit=50000&skipGeometry=true'
def shift(t,hours): return time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(calendar.timegm(time.strptime(t,'%Y-%m-%dT%H:%M:%SZ'))+hours*3600))
# The old service gets two more hours at each end, because it is an hour off on days when clocks change.
# One ordinary gage, one with an outage, one with two sensors
for s,p,a,b in [('03339000','00060','2026-07-01T06:00:00Z','2026-07-01T07:59:59Z'),
                ('15356000','00060','2026-11-20T09:00:00Z','2026-11-20T09:59:59Z'),
                ('08159000','00060','2026-11-01T05:00:00Z','2026-11-01T05:59:59Z')]:
    ogc(f'continuous-{s}',f'{O}continuous/items?f=json&monitoring_location_id=USGS-{s}&parameter_code={p}&time={a}/{b}{P}')
    old(f'old-iv-{s}',f'{W}iv/?format=json&sites={s}&parameterCd={p}&startDT={shift(a,-2)}&endDT={shift(b,2)}')
    ogc(f'location-{s}',f'{O}monitoring-locations/items?f=json&monitoring_location_number={s}')
    ogc(f'metadata-{s}',f'{O}time-series-metadata/items?f=json&monitoring_location_id=USGS-{s}{SP}',
        lambda fs:[f for f in fs if f['properties']['parameter_code'] in('00060','00065') and f['properties']['computation_identifier'] in('Instantaneous','Mean','Max','Min')])
u=N+'/statistics/v0/observationNormals?monitoring_location_id=USGS-03339000&monitoring_location_id=USGS-08159000&monitoring_location_id=USGS-08188590&parameter_code=00060&start_date=12-28&end_date=12-28&normal_type=DOY&computation_type=percentile&computation_type=minimum&computation_type=maximum'
if not os.path.exists(path('normals')): save('normals',u,json.loads(get(u)))
u=W+'stat/?format=rdb&sites=03339000,08159000&parameterCd=00060&statReportType=daily&statTypeCd=all'
if not os.path.exists(path('old-stat')):
    t=[l for l in get(u).split('\n') if l and not l.startswith('#')]
    save('old-stat',u,'\n'.join(t[:2]+[l for l in t if '\t12\t28\t' in l]))
F="&filter-lang=cql-text&filter="+urllib.parse.quote("site_type_code IN ('ST','ST-CA','ST-DCH','ST-TS')")
ids={'USGS-08159000','TX071-08161400','USGS-08158922','USGS-08155300'}
def few(fs):
    a=[f for f in fs if f['id'] in ids]; a+= [f for f in fs if f['properties']['monitoring_location_number']=='08076997']; return a
ogc('locations-TX',f'{O}monitoring-locations/items?f=json&state_code=48{F}&limit=50000&properties=monitoring_location_number,monitoring_location_name,time_zone_abbreviation,uses_daylight_savings',few)
ogc('latest-TX',f'{O}latest-continuous/items?f=json&state_code=48{F}&time=P183D&properties=monitoring_location_id{SP}',lambda fs:[f for f in fs if f['properties']['monitoring_location_id'] in ids])
