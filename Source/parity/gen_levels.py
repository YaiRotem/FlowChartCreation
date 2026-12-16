"""Extra parity cases for the level layout syntax (v2.9): parallel:, "..." empty levels, section: comment bands (overlapping, ended by name since 3.0). Appends to cases.json (re-run replaces them)."""
import json, random
random.seed(29)
W=['Sensor A reads','Filter','Fuse data','Pack','Ship','אריזה','שליחה','Approve','Log fault','x','Done']
def line(d):
    ind='  '*d; r=random.random()
    if r<0.30: return ind+random.choice(W)
    if r<0.40: return ind+random.choice(['parallel:','Parallel:','במקביל:','parallel :','parallel: x'])
    if r<0.52: return ind+random.choice(['...','…','... 2','...3','... 25','....'])
    if r<0.60: return random.choice(['section: Ethernet from here','קטע: תקשורת באתרנט','section: end','section:','קטע: סוף','Section: CAN bus',
                                     'section: end Ethernet from here','section: end CAN bus','section: End CAN','קטע: סוף תקשורת באתרנט','קטע: סיום תקשורת',
                                     'section: end Etherent from here','section: End of shift','Section: end can BUS','section: end x'])
    if r<0.70: return ind+random.choice(W)+'?'
    if r<0.80: return ind+random.choice(['Yes:','No:','כן:','Retry:'])+random.choice(['',' '+random.choice(W),' ...',' → '+random.choice(W)])
    if r<0.86: return ind+random.choice(['→ ','go to ','Back: → ','חזור: -> ','Retry: go to ','note: → ','in: → ','data: → ','Phase 1: ','מעבר: חזור ל','<-> ','Sync: <-> ','↔ ','אתרנט: הלוך ושוב ל','both ways to ','No: <-> '])+random.choice(W)
    if r<0.91: return random.choice(['# Field','# Control','# שטח','#'])
    if r<0.95: return ind+'end: '+random.choice(W)
    return ind+'sub: '+random.choice(['Approval','@Shipping'])
cases=json.load(open('cases.json',encoding='utf-8'))
cases=[c for c in cases if not c.get('v29')]
for k in range(1300):
    d=0; ls=[]
    for _ in range(random.randint(2,24)):
        d=max(0,min(4,d+random.choice([-1,0,0,1]))); ls.append(line(d))
    sh={'Shipping':{'name':'Shipping','exits':random.choice([['Done'],['OK','Failed']]),'entries':[],'steps':3,'depth':1,'cycle':False}} if random.random()<0.5 else {}
    cases.append({'src':'\n'.join(ls),'dir':random.choice(['TD','LR','RL','BT']),'rtl':random.random()<0.3,'v29':True,'notes':None,
                  'shared':sh,'depthLimit':None,'selfName':None})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases))
