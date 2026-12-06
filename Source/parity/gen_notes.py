"""Extra parity cases for block notes and named sub-flow entries (v2.7). Appends to cases.json (re-run replaces them)."""
import json, random
random.seed(27)
W=['Receive order','Check stock','Pack','Ship','אריזה','שליחה','Approval','Manager signs','x','Done']
SECT=['Approval','Shipping','בדיקה']
def line(d, in_sect):
    ind='  '*d; r=random.random()
    if r<0.32: return ind+random.choice(W)
    if r<0.44: return ind+random.choice(['note:','Note:','הערה:','notes:'])+random.choice(['',' check the ERP',' לבדוק במערכת',' a much longer note that will need to wrap over two rows'])
    if r<0.54: return ind+random.choice(['in:','entry:','כניסה:','In:'])+' '+random.choice(['Urgent','Back','דחוף','Urgent'])
    if r<0.64: return ind+'→ '+random.choice(SECT+['@Shipping'])+': '+random.choice(['Urgent','Back','דחוף','Nope'])
    if r<0.72: return ind+random.choice(W)+'?'
    if r<0.80: return ind+random.choice(['Yes:','No:','Email:'])+random.choice(['',' '+random.choice(W)])
    if r<0.88: return ind+'sub: '+random.choice(SECT+['@Shipping'])
    if r<0.92: return ind+'end: '+random.choice(W)
    return '== '+random.choice(SECT)+' =='
cases=json.load(open('cases.json',encoding='utf-8'))
cases=[c for c in cases if not c.get('v27')]
for k in range(800):
    d=0; ls=[]
    for _ in range(random.randint(3,22)):
        d=max(0,min(4,d+random.choice([-1,0,0,1]))); ls.append(line(d, False))
    sh={'Shipping':{'name':'Shipping','exits':random.choice([['Done'],['OK','Failed']]),'entries':random.choice([[],['Urgent'],['Urgent','Back']]),'steps':3,'depth':1,'cycle':False}} if random.random()<0.6 else {}
    cases.append({'src':'\n'.join(ls),'dir':random.choice(['TD','LR']),'rtl':random.random()<0.3,'v27':True,'notes':random.choice([None,True,False]),
                  'shared':sh,'depthLimit':None,'selfName':None})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases))
