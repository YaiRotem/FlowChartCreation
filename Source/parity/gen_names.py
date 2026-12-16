"""Parity cases for sub-flow blocks with their own name (sub: Name = Sub-flow). Appends to cases.json (re-run replaces them)."""
import json, random
random.seed(31)
W=['Receive order','Check stock','Pack','Ship','אריזה','First check','Done','a = b']
SECT=['Check stock','Approval','בדיקה','a = b']
OWN=['First check','Second check','first  CHECK','בדיקה שנייה','Ready?','Pack','Check stock','x >','a:','@odd','"']
def ref():
    r=random.random(); s=random.choice(SECT+['@Shipping','@ Shipping','@Nope','Chek stock','5','@a = b','@',''])
    return s if r<0.3 else random.choice(OWN)+random.choice([' = ','=',' =','= ',' == ',' => ',' >= ',' = '])+s
def line(d):
    ind='  '*d; r=random.random()
    if r<0.20: return ind+random.choice(W)
    if r<0.50: return ind+random.choice(['sub: ','Sub:','תת-תהליך: ','Yes: sub: '])+ref()
    if r<0.74: return ind+random.choice(['→ ','go to ','Again: -> ','חזור ל','<-> '])+random.choice(OWN+SECT+['@Shipping','Shipping','Second'])+random.choice(['','','',': Urgent',': Nope','?'])
    if r<0.80: return ind+random.choice(W)+'?'
    if r<0.87: return ind+random.choice(['Yes:','No:','OK:'])+random.choice(['',' '+random.choice(W)])
    if r<0.91: return ind+'in: Urgent'
    if r<0.95: return ind+random.choice(['note: check the ERP','end: OK','end: Failed'])
    return '== '+random.choice(SECT)+' =='
cases=[c for c in json.load(open('cases.json',encoding='utf-8')) if not c.get('names')]
for k in range(1500):
    d=0; ls=[]
    for _ in range(random.randint(3,24)):
        d=max(0,min(3,d+random.choice([-1,0,0,1]))); ls.append(line(d))
    if random.random()<0.6: ls+=['== '+random.choice(SECT)+' ==','Look up','in: Urgent','Count']
    sh={'Shipping':{'name':'Shipping','exits':random.choice([['Done'],['OK','Failed']]),'entries':random.choice([[],['Urgent']]),'steps':3,'depth':1,'cycle':False}} if random.random()<0.6 else {}
    cases.append({'src':'\n'.join(ls),'dir':random.choice(['TD','LR']),'rtl':random.random()<0.3,'names':True,'notes':random.choice([None,True,False]),'shared':sh,'depthLimit':None,'selfName':None})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases))
