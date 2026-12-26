# Shapes for the Crave logo. The ends of the C are cut along the play button's own 30 degree sides.
import math
def rot(x,y,a): return x*math.cos(a)-y*math.sin(a),x*math.sin(a)+y*math.cos(a)
def f(p): return f'{p[0]:.2f} {p[1]:.2f}'
def rtri(pts,r):
    # rounded polygon, exact arcs
    n=len(pts);d=''
    for i in range(n):
        p,q,s=pts[i-1],pts[i],pts[(i+1)%n]
        u=(p[0]-q[0],p[1]-q[1]);v=(s[0]-q[0],s[1]-q[1])
        lu=math.hypot(*u);lv=math.hypot(*v);u=(u[0]/lu,u[1]/lu);v=(v[0]/lv,v[1]/lv)
        t=math.acos(u[0]*v[0]+u[1]*v[1])/2;k=r/math.tan(t)
        a=(q[0]+u[0]*k,q[1]+u[1]*k);b=(q[0]+v[0]*k,q[1]+v[1]*k)
        sw=1 if u[0]*v[1]-u[1]*v[0]<0 else 0
        d+=('L' if d else 'M')+f(a)+(f'A{r} {r} 0 0 {sw} {f(b)}' if r else '')
    return d+'Z'
def ring(cx,R,r,ang,cut):
    # C whose ends are cut along a line at angle `cut` (deg from horizontal), through radius mid point at +-ang
    m=(R+r)/2;a=math.radians(ang);P=(m*math.cos(a),m*math.sin(a));c=math.radians(cut);D=(math.cos(c),math.sin(c))
    def hit(q):
        b=P[0]*D[0]+P[1]*D[1];t=-b+math.sqrt(b*b-(m*m-q*q)); return P[0]+D[0]*t,P[1]+D[1]*t
    o,i=hit(R),hit(r);g=lambda p,s:f((cx+p[0],128+s*p[1]))
    return f'M{g(o,-1)}A{R} {R} 0 1 0 {g(o,1)}L{g(i,1)}A{r} {r} 0 1 1 {g(i,-1)}Z'
def tri(cx,s,r): # equilateral, centroid at cx
    h=s*math.sqrt(3)/2; return rtri([(cx-h/3,128-s/2),(cx+2*h/3,128),(cx-h/3,128+s/2)],r)
