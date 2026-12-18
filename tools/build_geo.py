import json, sys, math
src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
def dp(pts, eps):
    if len(pts) < 3: return pts
    keep = [False]*len(pts); keep[0]=keep[-1]=True
    stack=[(0,len(pts)-1)]
    while stack:
        a,b=stack.pop(); ax,ay=pts[a]; bx,by=pts[b]
        dx,dy=bx-ax,by-ay; L=math.hypot(dx,dy) or 1e-12
        best,bi=0,-1
        for i in range(a+1,b):
            px,py=pts[i]
            dd=abs(dy*px-dx*py+bx*ay-by*ax)/L if (dx or dy) else math.hypot(px-ax,py-ay)
            if dd>best: best,bi=dd,i
        if best>eps: keep[bi]=True; stack+= [(a,bi),(bi,b)]
    return [p for p,k in zip(pts,keep) if k]
def area(r):
    return abs(sum(r[i][0]*r[i-1][1]-r[i-1][0]*r[i][1] for i in range(len(r))))/2
prefs=[]; total=0
for f in d['features']:
    g=f['geometry']; polys=g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
    rings=[]
    for p in polys:
        r=p[0]
        if area(r) < 0.0008: continue
        s=dp(r, 0.006)
        if len(s) < 4: continue
        rings.append([[round(x,3),round(y,3)] for x,y in s]); total+=len(s)
    big=max(rings,key=area)
    A=0;cx=0;cy=0
    for i in range(len(big)):
        x0,y0=big[i-1];x1,y1=big[i];c=x0*y1-x1*y0;A+=c;cx+=(x0+x1)*c;cy+=(y0+y1)*c
    cen=[round(cx/(3*A),3),round(cy/(3*A),3)]
    en=f['properties']['nam'].replace('Hokkai Do','Hokkaido')
    for suf in (' To',' Fu',' Ken'):
        if en.endswith(suf): en=en[:-len(suf)]
    prefs.append({'id':f['properties']['id'],'en':en,'c':cen,'ja':f['properties']['nam_ja'],'rings':rings})
prefs.sort(key=lambda p:p['id'])
with open(out,'w') as fh:
    fh.write('/* Japan prefecture outlines, simplified from dataofjapan/land (source: github.com/dataofjapan/land, based on MLIT National Land Numerical Information). */\n')
    fh.write('window.JAPAN_PREFS='+json.dumps(prefs,separators=(',',':'),ensure_ascii=False)+';\n')
print(total)
