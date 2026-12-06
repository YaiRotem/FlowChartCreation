"""Extra parity cases for branches from plain steps (trees). Appends to cases.json (run once)."""
import json, random
random.seed(26)
W=['Receive order','Pack','Ship','אריזה','שליחה','Notify','Email customer','SMS','Archive','x','Done']
LAB=['Email:','Phone:','טלפון:','Web:','Yes:','data:','end:']
def line(d):
    ind='  '*d; r=random.random()
    if r<0.5: return ind+random.choice(W)
    if r<0.7: return ind+random.choice(LAB)+random.choice(['',' '+random.choice(W)])
    if r<0.8: return ind+random.choice(W)+'?'
    if r<0.88: return ind+'→ '+random.choice(W)
    if r<0.94: return ind+'sub: '+random.choice(['Approval','@Shipping'])
    return '== Approval =='
cases=json.load(open('cases.json',encoding='utf-8'))
cases=[c for c in cases if not c.get('tree')]
for k in range(700):
    d=0; ls=[]
    for _ in range(random.randint(2,18)):
        d=max(0,min(4,d+random.choice([-1,0,1,1]))); ls.append(line(d))
    cases.append({'src':'\n'.join(ls),'dir':random.choice(['TD','LR']),'rtl':random.random()<0.3,'tree':True,
                  'shared':{'Shipping':{'name':'Shipping','exits':random.choice([['Done'],['OK','Failed']]),'steps':3,'depth':1,'cycle':False}} if random.random()<0.5 else {},
                  'depthLimit':None,'selfName':None})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases))
