import json, sys, os
here=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(here,'..','server_src'))
import workflow_text as W
cases=json.load(open(os.path.join(here,'cases.json'),encoding='utf-8')); js=json.load(open(os.path.join(here,'js_out.json'),encoding='utf-8'))
def pick(r): return {'code':r['code'],'layoutCode':r.get('layoutCode') or '','loops':[[l['from'],l['to'],l['label']] for l in r.get('loops') or []],'ends':r.get('ends') or [],
    'entries':[[e['name'],e['id'],e['line']] for e in r.get('entries') or []],'blocks':[[b['id'],b['name'],b['shared'],b['line'],[[a['label'],a['line']] for a in b['answers']]] for b in r.get('blocks') or []],
    'issues':[[i['level'],i['code'],i['line'],i.get('x','') or '',i.get('s','') or ''] for i in r['issues']],'levels':r.get('levels')}
bad=0
for n,(c,j) in enumerate(zip(cases,js)):
    d=W.compile_doc(c['src'],c['dir'],c['rtl'],shared=c['shared'],depth_limit=c['depthLimit'],self_name=c['selfName'],steps_word='steps',notes=c.get('notes'))
    p={'ok':d['ok'],'main':pick(d['main']),'sections':{k:pick(v) for k,v in d['sections'].items()},'issues':[[i['level'],i['code'],i['line'],i.get('x','') or '',i.get('s','') or ''] for i in d['issues']],
       'uses':d['uses'],'depth':d['depth'],'depthLimit':d['depthLimit'],'depthNeeded':d['depthNeeded']}
    if p!=j:
        bad+=1
        if bad<=2:
            print('MISMATCH case',n, repr(c['src'][:160]))
            for k in p:
                if p[k]!=j.get(k): print('  ',k,'\n    py:',str(p[k])[:400],'\n    js:',str(j.get(k))[:400])
print(f'parity: {len(cases)-bad}/{len(cases)} identical')
sys.exit(1 if bad else 0)
