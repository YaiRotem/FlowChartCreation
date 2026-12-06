"""Sub-flow rules on the server (shared links, loops, depth, in-use protection). Usage: python tests/sub_api.py"""
import json, urllib.request, re
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
T = C.temp_dir('sub'); D = os.path.join(T, 'data')
K = C.agent_key(D, 'Planner', '--extended', 'all')
srv, B = C.start_server(D, os.path.join(T, 'server.log'))
def req(m,path,body=None,key=None):
    h={'Content-Type':'application/json'}
    if key: h['Authorization']='Bearer '+key
    else: h['Origin']=B
    r=urllib.request.Request(B+path,data=json.dumps(body).encode() if body is not None else None,method=m,headers=h)
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
def pub(i,name,src,rev=None,links=None):
    return req('PUT','/api/diagrams/'+i,{'name':name,'code':'flowchart TD\n a-->b','src':src,'mode':'simple','author':'Dana','base_rev':rev,'subLinks':links or {}})
CK = C.Checks(); ok = CK.ok
s,j=pub('credit','Credit check','Get report\nScore ok?\n  Yes: end: Approved\n  No: end: Rejected'); ok(s==200,'shared sub-flow published')
s,j=pub('order','Order','Receive order\nsub: @Credit check\n  Approved: Ship\n  Rejected: end: Cancelled'); ok(s==200,'parent published')
s,d=req('GET','/api/diagrams/order'); ok(d.get('subLinks',{}).get('credit check',{}).get('id')=='credit','subLinks filled by server: '+json.dumps(d.get('subLinks')))
s,c=req('POST','/api/check',{'src':'Receive order\nsub: @Credit check\nShip','selfId':'order'}); ok(any(i['code']=='subNeedsAnswers' for i in c['issues']),'check: missing answers reported')
ok(c['shared']['Credit check']['exits']==['Approved','Rejected'],'check: shared facts '+json.dumps(c['shared']['Credit check'])[:120])
s,j=pub('credit','Credit check','Get report\nsub: @Order\nScore ok?\n  Yes: end: Approved\n  No: end: Rejected',rev=1); ok(s==422 and 'uses itself' in json.dumps(j),'cycle refused: '+json.dumps(j.get('problems'))[:140])
s,j=req('DELETE','/api/diagrams/credit'); ok(s==409 and 'Order' in j['error'],'delete of used sub-flow refused')
s,j=req('GET','/api/diagrams/credit/usedby'); ok(j['used_by']==[{'id':'order','name':'Order'}],'used-by list')
# rename keeps link
s,j=pub('credit','Credit verification','Get report\nScore ok?\n  Yes: end: Approved\n  No: end: Rejected',rev=1); ok(s==200,'shared sub-flow renamed')
s,c=req('POST','/api/check',{'src':'Receive order\nsub: @Credit check\n  Approved: Ship\n  Rejected: end: Cancelled','selfId':'order','subLinks':d['subLinks']})
ok(c['ok'] and c['shared']['Credit check']['current_name']=='Credit verification' and c['shared']['Credit check']['rev']==2,'renamed sub-flow still resolves by id (rev 2 visible for update prompt)')
# depth chain: L1 uses L2 ... L7
for k in range(7,0,-1):
    src='Step %d'%k + ('\nsub: @Level %d'%(k+1) if k<7 else '')
    s,j=pub('lvl%d'%k,'Level %d'%k,src); 
    if s!=200: print(' lvl',k,s,j)
s,d1=req('GET','/api/diagrams/lvl1'); ok(d1.get('depthLimit')==7,'depth limit raised automatically to %s'%d1.get('depthLimit'))
s,a=req('GET','/api/diagrams/lvl1/audit'); ok('depth limit raised to 7' in a['entries'][-1]['reason'],'audit notes raise: '+a['entries'][-1]['reason'])
# too deep: chain 22
refused=None
for k in range(22,0,-1):
    src='Deep %d'%k + ('\nsub: @Deep %d'%(k+1) if k<22 else '')
    s,j=pub('deep%d'%k,'Deep %d'%k,src)
    if s==422 and refused is None: refused=(k,j)
s,j=(422,refused[1]) if refused else (s,j); print('  first refused at level', refused and refused[0])
ok(s==422 and 'maximum is 20' in json.dumps(j),'deeper than 20 refused: %s'%json.dumps(j.get('problems'))[:120])
# agent: local sub-flows + cycle refusal
s,j=req('POST','/api/agent/diagrams',{'name':'Agent flow','text':'Start\nsub: Review\n  OK: Ship\n  Bad: end: Stop\n\n== Review ==\nLook\nGood?\n  Yes: end: OK\n  No: end: Bad','reason':'test local sub-flows'},key=K); ok(s==200,'agent creates chart with local sub-flow')
s,j=req('PUT','/api/agent/diagrams/credit',{'base_rev':2,'text':'x\nsub: @Order','reason':'try a loop'},key=K); ok(s==422 and 'uses itself' in json.dumps(j),'agent cycle refused')
s,j=req('POST','/api/agent/check',{'text':'a\nsub: Revew\n== Review ==\nb'},key=K); ok(any('Did you mean “Review”' in p['message'] for p in j['problems']),'agent check suggests: '+j['problems'][0]['message'])
srv.terminate(); CK.finish()
