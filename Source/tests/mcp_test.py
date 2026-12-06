"""The MCP connector (fcc_mcp.py) end to end: an AI agent creates, reads, updates and checks workflows through it.
Usage: python tests/mcp_test.py   (starts its own server; needs the 'mcp' Python package)"""
import asyncio, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _common as C
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

T = C.temp_dir('mcp'); D = os.path.join(T, 'data')
K = C.agent_key(D, 'Planner')
KEY = os.path.join(T, 'planner.key'); open(KEY, 'w').write(K + '\n')
srv, B = C.start_server(D, os.path.join(T, 'server.log'))
CK = C.Checks(); ok = CK.ok


async def main():
    params = StdioServerParameters(command=C.PY, args=[str(C.DIST / 'fcc_mcp.py'), '--server', B, '--key-file', KEY])
    async with stdio_client(params) as (r, w):
        async with ClientSession(r, w) as s:
            init = await s.initialize()
            ok(init.server_info.name == 'flowchartcreation', f'connector answers: {init.server_info.name} {init.server_info.version}')
            names = [t.name for t in (await s.list_tools()).tools]
            ok({'workflow_guide', 'whoami', 'check_workflow', 'create_workflow', 'get_workflow', 'update_workflow', 'workflow_history', 'list_workflows'} <= set(names), 'tools listed: ' + ', '.join(names))

            async def call(n, a={}):
                res = await s.call_tool(n, a); txt = res.content[0].text
                return getattr(res, 'is_error', getattr(res, 'isError', None)), (json.loads(txt) if txt.startswith('{') else txt)

            e, g = await call('workflow_guide'); ok('one step per line' in g, 'guide text')
            ok('<->' in g and 'הלוך ושוב' in g, 'guide explains two-way arrows (English and Hebrew)')
            e, j = await call('whoami'); ok(j['name'] == 'Planner', 'whoami: ' + j['may_change'])
            e, j = await call('check_workflow', {'text': 'קבלת בקשה\nמאושר?\n  כן: פתיחת חשבון\n  לא: חזור לקבלת בקשה'})
            ok(j['ok'] and len(j['understood']['steps']) == 3, 'check Hebrew text: ' + json.dumps(j['understood'], ensure_ascii=False)[:80])
            e, j = await call('check_workflow', {'text': 'Start\nController\n  Link: <-> Sensor\nend: Done\nSensor'})
            ok(j['ok'], 'check text with a two-way arrow: ' + json.dumps(j['understood'], ensure_ascii=False)[:80])
            e, j = await call('create_workflow', {'name': 'קליטת עובד', 'text': 'קבלת בקשה\nמאושר?\n  כן: פתיחת חשבון\n  לא: חזור לקבלת בקשה\nשליחת מייל ברוכים הבאים', 'reason': 'Created the onboarding flow (Hebrew) requested by HR'})
            ok(not e and j.get('id'), 'create Hebrew workflow: ' + str(j.get('id'))); A = j['id']
            e, j = await call('get_workflow', {'id': A}); ok(j['rev'] == 1 and j['can_edit'], 'read it back, rev 1, editable')
            e, j = await call('update_workflow', {'id': A, 'base_rev': j['rev'], 'text': j['text'] + '\nהדרכה ראשונה', 'reason': 'HR asked to add the first training session'})
            ok(not e and j.get('rev') == 2, 'update: rev 2')
            e, j = await call('update_workflow', {'id': A, 'base_rev': 1, 'text': 'x', 'reason': 'stale'}); ok(e, 'stale update refused: ' + j.get('error', '')[:60])
            e, j = await call('create_workflow', {'name': 'Bad', 'text': 'Start\nOK?\n  Yes: → Nowhere', 'reason': 'test'})
            ok(e and 'Nowhere' in j['problems'][0]['message'], 'bad text refused: ' + j['problems'][0]['message'])
            e, j = await call('workflow_history', {'id': A}); acts = [(x['action'], x['reason']) for x in j['entries']]
            ok([a for a, _ in acts] == ['create', 'update'], 'history with reasons: ' + json.dumps(acts, ensure_ascii=False)[:120])
            e, j = await call('list_workflows'); ok([(x['name'], x['owner']) for x in j['items']] == [('קליטת עובד', 'agent:Planner')], 'list')
    srv.terminate()


asyncio.run(main())
CK.finish()
