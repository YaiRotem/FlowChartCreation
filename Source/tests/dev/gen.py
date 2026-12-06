import random, json
random.seed(7)
W=['Receive order','Check stock','Pack','Ship','בדיקת מלאי','אריזה','שליחה ללקוח','Approve','Manager review','תשלום','Archive','Notify customer','x','Done!','a: b','Yes','לא']
def line(depth):
    r=random.random(); ind='  '*depth if random.random()<0.9 else '\t'*depth
    if r<0.35: return ind+random.choice(W)
    if r<0.5: return ind+random.choice(W)+random.choice(['?','？',' ?','??'])
    if r<0.6: return ind+random.choice(['if ','אם ','IF '])+random.choice(W)
    if r<0.72: return ind+random.choice(['Yes:','No:','כן:','לא:','Approved:','Retry: '])+random.choice(['',' '+random.choice(W),' → '+random.choice(W)])
    if r<0.8: return ind+random.choice(['→ ','-> ','go to ','חזור ל','return to ','=> ','חזרה אל '])+random.choice(W+['Chek stok','nothing'])
    if r<0.86: return ind+random.choice(['data: ','end: ','סוף: ','נתונים: ','input: ','sub: ','start: ','end','סיום','stop.'])+random.choice(['',random.choice(W)])
    if r<0.9: return random.choice(['# Sales','# מחסן','#','## Team "A"'])
    if r<0.93: return ind+'// comment'
    if r<0.96: return ''
    return ind+random.choice(['A "quoted" <b>#1</b>','mixed עברית and English step','   spaced　step  ','Very long step name that needs to be wrapped across several lines for sure'])
cases=[]
for k in range(1500):
    n=random.randint(0,18); d=0; ls=[]
    for _ in range(n):
        d=max(0,min(4,d+random.choice([-1,0,0,1]))); ls.append(line(d))
    sep=random.choice(['\n','\n','\r\n'])
    cases.append({'src':sep.join(ls),'dir':random.choice(['TD','LR','RL','BT','xx']),'rtl':random.random()<0.3})
for f in ['/home/claude/v23test/loop1.txt','/home/claude/v23test/loop2.txt','/home/claude/v23test/heb1.txt']:
    s=open(f,encoding='utf-8').read(); cases.append({'src':s,'dir':'TD','rtl':False}); cases.append({'src':s,'dir':'LR','rtl':True})
json.dump(cases,open('cases.json','w',encoding='utf-8'),ensure_ascii=False)
print(len(cases))
