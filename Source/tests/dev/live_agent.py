import asyncio, json, urllib.request, subprocess, time, re, shutil
from playwright.async_api import async_playwright
D='/home/claude/v24test/ldata'; SRV='/home/claude/build/dist/FlowChartCreation'; B='http://127.0.0.1:8799'
subprocess.run(['pkill','-f','server.py --port 8799']); time.sleep(0.3); shutil.rmtree(D, ignore_errors=True)
K=re.search(r'fcc_\S+',subprocess.run(['python3','server.py','agent','--data',D,'add','Planner'],cwd=SRV,capture_output=True,text=True).stdout).group(0)
srv=subprocess.Popen(['python3','server.py','--port','8799','--data',D],cwd=SRV,stdout=open('ls.log','w'),stderr=subprocess.STDOUT); time.sleep(1.2)
def req(m,path,body=None):
    r=urllib.request.Request(B+path,data=json.dumps(body).encode() if body is not None else None,method=m,headers={'Content-Type':'application/json','Authorization':'Bearer '+K})
    try:
        with urllib.request.urlopen(r) as x: return x.status, json.loads(x.read())
    except urllib.error.HTTPError as e: return e.code, json.loads(e.read())
async def main():
    s,j=req('POST','/api/agent/diagrams',{'name':'Purchase approval','text':'Request purchase\nUnder 5000?\n  Yes: Approve automatically\n  No:\n    Manager review\n    Approved?\n      Yes: Approve\n      No: → Request purchase\nPlace order','reason':'Drafted the purchase approval flow the team asked for'})
    A=j['id']; print('created',s,A)
    async with async_playwright() as p:
        b=await p.chromium.launch(); ctx=await b.new_context(viewport={'width':1300,'height':760})
        await ctx.add_init_script("localStorage.setItem('fcc.v2.settings', JSON.stringify({author:'Dana', lang:'en', showGuide:false}))")
        pg=await ctx.new_page(); await pg.goto(B.replace('127.0.0.1','localhost')+'/?live='+A); await pg.wait_for_function('Live.on && Live.cid')
        await pg.evaluate("()=>{const e=ed(); e.focus(); e.setSelectionRange(e.value.length,e.value.length)}"); await pg.keyboard.type('\nNotify requester', delay=20)
        await pg.wait_for_timeout(2500)
        s,d=req('GET','/api/agent/diagrams/'+A); print('agent sees human edit:', 'Notify requester' in d['text'], 'rev', d['rev'])
        new=d['text'].replace('Place order','Check budget\nPlace order')
        s,u=req('PUT','/api/agent/diagrams/'+A,{'text':new,'base_rev':d['rev'],'reason':'Finance asked for a budget check before ordering'}); print('agent update', s, u.get('rev'), u.get('summary',{}).get('steps_added'))
        await pg.wait_for_timeout(1500)
        v=await pg.evaluate('ed().value'); print('human editor shows agent change:', 'Check budget' in v, '| still has own line:', 'Notify requester' in v)
        print('toast:', await pg.evaluate("$('toast').textContent"))
        await pg.screenshot(path='live_agent.png')
        await pg.evaluate(f"()=>{{ Audit.open('{A}', 'Purchase approval'); }}"); await pg.wait_for_timeout(900); await pg.screenshot(path='history.png')
        await b.close()
    srv.terminate()
asyncio.run(main())
