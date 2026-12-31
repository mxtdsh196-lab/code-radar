#!/usr/bin/env python3
import urllib.request, urllib.parse, json, time, os, sys
TOK=[l.split('=',1)[1].strip() for l in open('/storage/emulated/0/Download/Operit/secrets/github.env') if l.startswith('GITHUB_TOKEN=')][0]
def api(path):
 url='https://api.github.com'+path
 req=urllib.request.Request(url,headers={'Authorization':'Bearer '+TOK,'Accept':'application/vnd.github+json','User-Agent':'code-radar-research'})
 for attempt in range(3):
  try: return json.load(urllib.request.urlopen(req,timeout=30))
  except Exception as e:
   if attempt==2: raise
   time.sleep(2+attempt*2)
queries=[
 'AI slop detector code in:name,description',
 'code quality score cli in:name,description',
 'AI code review open source in:name,description',
 'code health score static analysis in:name,description',
 'code review llm github action in:name,description',
 'maintainability index code in:name,description',
 'technical debt analyzer code in:name,description',
 'static analysis SARIF multi language in:name,description',
 'software quality gate cli in:name,description',
 'AI generated code detector in:name,description',
 'lint aggregator multi language in:name,description',
 'code complexity analyzer score in:name,description',
 'code smell detector score in:name,description',
 'security scanner SAST open source in:name,description',
 'semgrep code review in:name,description',
]
seen={}
for q in queries:
 try:
  d=api('/search/repositories?q='+urllib.parse.quote(q)+'&sort=stars&order=desc&per_page=30')
  print('QUERY',q,'total',d['total_count'],file=sys.stderr)
  for it in d['items']:
   fn=it['full_name']
   if fn not in seen:
    seen[fn]={'full_name':fn,'stars':it['stargazers_count'],'lang':it['language'],'desc':it.get('description'),'pushed':it['pushed_at'],'license':(it.get('license') or {}).get('spdx_id'),'topics':it.get('topics',[]),'queries':[q]}
   else: seen[fn]['queries'].append(q)
 except Exception as e:
  print('ERR',q,e,file=sys.stderr)
 time.sleep(1.2)
out=sorted(seen.values(),key=lambda x:-x['stars'])
json.dump(out,open('gh_candidates.json','w'),ensure_ascii=False,indent=2)
print('TOTAL UNIQUE',len(out))
for x in out[:120]:
 print(f"{x['stars']:>7} {x['full_name']:<50} {str(x['lang']):<12} {(x['desc'] or '')[:110]}")
