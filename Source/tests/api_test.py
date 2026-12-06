"""Agents and permissions on the server API. Usage: python tests/api_test.py (starts its own server)."""
import json, urllib.request, re
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
T = C.temp_dir('api'); D = os.path.join(T, 'data')
def cli(*a): return C.cli(D, *a)
K1 = C.agent_key(D, 'Planner'); K2 = C.agent_key(D, 'Helper')
srv, B = C.start_server(D, os.path.join(T, 'server.log'))
def req(m,path,body=None,key=None,hdr=None):
    h={'Content-Type':'application/json'}; 
    if key: h['Authorization']='Bearer '+key
    if hdr: h.update(hdr)
    r=urllib.request.Request(B+path,data=json.dumps(body).encode() if body is not None else None,method=m,headers=h)
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
CK = C.Checks(); ok = CK.ok
s,j=req('GET','/api/agent/whoami',key='fcc_wrong'); ok(s==401,'bad key refused')
s,j=req('GET','/api/agent/whoami',key=K1); ok(s==200 and j['name']=='Planner','whoami: '+j.get('may_change',''))
s,j=req('POST','/api/agent/check',{'text':'Start\nOK?\n  Yes: Go\n  No: → Strat'},key=K1); ok(s==200 and not j['ok'] and 'no step called' in j['problems'][0]['message'],'check gives friendly error: '+j['problems'][0]['message'])
s,j=req('POST','/api/agent/diagrams',{'name':'Onboarding','text':'Receive request\nApproved?\n  Yes: Create account\n  No: → Receive request'},key=K1); ok(s==422 and 'reason' in j['error'],'reason required')
s,j=req('POST','/api/agent/diagrams',{'name':'Onboarding','text':'Start\nOK?\n  Yes: x\n  No: → Nope','reason':'test'},key=K1); ok(s==422 and j.get('problems'),'errors block saving')
s,j=req('POST','/api/agent/diagrams',{'name':'Onboarding','text':'Receive request\nApproved?\n  Yes: Create account\n  No: → Receive request\nSend welcome email','reason':'User asked for an onboarding flow'},key=K1)
ok(s==200 and j['id'].startswith('a-'),'agent creates diagram '+str(j.get('id'))); A=j['id']
s,j=req('GET','/api/agent/diagrams/'+A,key=K1); ok(j['can_edit'] and j['rev']==1 and j['owner']=='agent:Planner','own diagram editable, rev 1')
s,j=req('PUT','/api/agent/diagrams/'+A,{'text':'Receive request\nCheck documents\nApproved?\n  Yes: Create account\n  No: → Receive request\nSend welcome email','reason':'Added document check before approval'},key=K1); ok(s==422 and 'base_rev' in j['error'],'base_rev required')
s,j=req('PUT','/api/agent/diagrams/'+A,{'text':'Receive request\nCheck documents\nApproved?\n  Yes: Create account\n  No: → Receive request\nSend welcome email','reason':'Added document check before approval','base_rev':1},key=K1); ok(s==200 and j['rev']==2 and j['summary']['steps_added']==['Check documents'],'agent updates own diagram: '+json.dumps(j.get('summary')))
s,j=req('PUT','/api/agent/diagrams/'+A,{'text':'x','reason':'r','base_rev':1},key=K1); ok(s==409,'stale base_rev → conflict')
s,j=req('PUT','/api/agent/diagrams/'+A,{'name':'Hacked','reason':'mine now','base_rev':2},key=K2); ok(s==403,'other agent refused: '+j['error'][:70])
# human diagram
s,j=req('PUT','/api/diagrams/human-flow',{'name':'Human flow','code':'flowchart TD\n a-->b','src':'a\nb','mode':'simple','author':'Dana','base_rev':None},hdr={'Origin':B})
ok(s==200,'human publishes a diagram')
s,j=req('PUT','/api/agent/diagrams/human-flow',{'text':'a\nb\nc','reason':'extend','base_rev':1},key=K1); ok(s==403,'agent cannot change human diagram without permission')
cli('grant','Planner','human-flow')
s,j=req('PUT','/api/agent/diagrams/human-flow',{'text':'a\nb\nc','reason':'Added final step c as requested','base_rev':1},key=K1); ok(s==200 and j['rev']==2,'after grant, agent changes it')
s,j=req('GET','/api/diagrams/human-flow/audit'); acts=[(e['actor']['type'],e['actor']['name'],e['action'],e['reason']) for e in j['entries']]; ok(len(acts)==2 and acts[1][0]=='agent','audit: '+str(acts))
s,j=req('POST','/api/diagrams/human-flow/restore',{'rev':1,'author':'Dana'},hdr={'Origin':B}); ok(s==200 and j['rev']==3,'human restores version 1')
s,d=req('GET','/api/diagrams/human-flow'); ok(d['src']=='a\nb','restored text')
s,j=req('GET','/api/audit?agent=Planner'); ok(len(j['entries'])==3,'agent trail across diagrams: %d entries'%len(j['entries']))
print(cli('log','Planner'))
cli('revoke','Planner','all')
s,j=req('PUT','/api/agent/diagrams/human-flow',{'text':'a','reason':'r','base_rev':3},key=K1); ok(s==403,'after revoke refused again')
cli('disable','Helper'); s,j=req('GET','/api/agent/whoami',key=K2); ok(s==401,'disabled agent refused')
s,j=req('DELETE','/api/diagrams/'+A,key=K1); ok(s==403,'agent cannot use the people delete route: '+j['error'][:60])
s,j=req('PUT','/api/diagrams/'+A,{'name':'x','code':'flowchart TD\n a-->b','author':'x','force':True},key=K1); ok(s==403,'agent cannot use the people publish route')
srv.terminate(); CK.finish()
