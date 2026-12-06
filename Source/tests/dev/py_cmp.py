import json,sys
sys.path.insert(0,'/home/claude/build/server_src'); import workflow_text as W
cases=json.load(open('cases.json',encoding='utf-8')); js=json.load(open('js_out.json',encoding='utf-8'))
bad=0
for i,(c,j) in enumerate(zip(cases,js)):
    r=W.compile_workflow(c['src'],c['dir'],c['rtl'])
    p={'code':r['code'],'layoutCode':r['layoutCode'],'loops':[{'from':l['from'],'to':l['to'],'label':l['label']} for l in r['loops']],'issues':[[x['level'],x['code'],x['line'],x.get('x',''),x.get('s','')] for x in r['issues']]}
    jl=[{'from':l['from'],'to':l['to'],'label':l['label']} for l in j['loops']]
    if p['code']!=j['code'] or p['layoutCode']!=j['layoutCode'] or p['loops']!=jl or p['issues']!=j['issues']:
        bad+=1
        if bad<=3:
            print('CASE',i,repr(c['src'][:200]))
            for k in ('code','layoutCode','issues'):
                if p[k]!=j[k]: print(' diff',k,'\n  py:',str(p[k])[:300],'\n  js:',str(j[k])[:300])
print('mismatches:',bad,'of',len(cases))
