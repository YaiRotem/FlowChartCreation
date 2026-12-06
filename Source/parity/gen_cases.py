"""Shared test inputs for the browser and Python workflow checkers (both must give identical results)."""
import json, random, sys
random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 7)
W=['Receive order','Check stock','Pack','Ship','בדיקת מלאי','אריזה','שליחה ללקוח','Approve','Manager review','תשלום','Archive','Notify customer','x','Done!','a: b','Yes','לא']
SECS=['Approval','אישור','Manager review','Payment','Approvel','Legal check']
SHARED=['Credit check','בדיקת אשראי','Shipping']
def line(depth):
    r=random.random(); ind='  '*depth if random.random()<0.9 else '\t'*depth
    if r<0.30: return ind+random.choice(W)
    if r<0.42: return ind+random.choice(W)+random.choice(['?','？',' ?','??'])
    if r<0.48: return ind+random.choice(['if ','אם ','IF '])+random.choice(W)
    if r<0.60: return ind+random.choice(['Yes:','No:','כן:','לא:','Approved:','Rejected:','Retry: '])+random.choice(['',' '+random.choice(W),' → '+random.choice(W),' end: '+random.choice(W)])
    if r<0.66: return ind+random.choice(['→ ','-> ','go to ','חזור ל','return to '])+random.choice(W+['Chek stok','nothing'])
    if r<0.72: return ind+random.choice(['data: ','end: ','סוף: ','נתונים: ','input: ','start: ','end','סיום'])+random.choice(['',random.choice(W)])
    if r<0.84: return ind+random.choice(['sub: ','תת תהליך: ','sub: @','sub:@ '])+random.choice(SECS+SHARED+['Unknown'])
    if r<0.88: return random.choice(['# Sales','# מחסן','#'])
    if r<0.94: return '== '+random.choice(SECS)+' =='
    if r<0.96: return ind+'// comment'
    return ''
cases=[]
for k in range(1200):
    n=random.randint(0,24); d=0; ls=[]
    for _ in range(n):
        d=max(0,min(4,d+random.choice([-1,0,0,1]))); ls.append(line(d))
    shared={}
    for nm in SHARED:
        if random.random()<0.6:
            shared[nm]={'name':nm,'exits':random.choice([[],['Done'],['Approved','Rejected'],['OK','Failed','Later']]),'steps':random.randint(1,9),'depth':random.randint(1,6),'cycle':random.random()<0.15}
    cases.append({'src':random.choice(['\n','\r\n']).join(ls),'dir':random.choice(['TD','LR','RL','BT']),'rtl':random.random()<0.3,
                  'shared':shared,'depthLimit':random.choice([None,None,2,3,5,9]),'selfName':random.choice([None,'Order flow'])})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases),'cases')
