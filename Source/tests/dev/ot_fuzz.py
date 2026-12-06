import random, sys
sys.path.insert(0,'/home/claude/build/server_src'); import server as srv
def rand_op(units):
    n=len(units); b=srv.Builder(); i=0
    while i<n:
        r=random.random(); k=random.randint(1,max(1,min(4,n-i)))
        if r<0.5: b.retain(k); i+=k
        elif r<0.75: b.delete(k); i+=k
        else: b.insert(''.join(random.choice('xyzשל😀') for _ in range(random.randint(1,3))))
    if random.random()<0.3: b.insert('Q')
    return b.ops
bad=0
for t in range(5000):
    s=''.join(random.choice('abcאב\n 😀') for _ in range(random.randint(0,12)))
    u=srv.to_units(s); a=rand_op(u); b=rand_op(u)
    ap,bp=srv.transform(a,b)
    x=srv.apply_op(srv.apply_op(u,a),bp); y=srv.apply_op(srv.apply_op(u,b),ap)
    if x!=y: bad+=1
print('transform mismatches:',bad, srv.u16('😀'), srv.from_units(srv.to_units('a😀ב'))=='a😀ב')
