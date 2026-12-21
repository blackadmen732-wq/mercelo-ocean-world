import sys; sys.path.insert(0,__import__('os').path.dirname(__file__))
from blurfix import blur
from PIL import Image
import numpy as np
S=1024; k=S/512
t=np.asarray(Image.open('t1.webp').convert('RGB').resize((S,S),Image.BICUBIC)).astype(float)/255
bg=np.array([0.925,0.91,0.91]); mask=(np.abs(t-bg).sum(2)>0.08)
rng=np.random.default_rng(3); H,W=S,S
yy,xx=np.mgrid[0:H,0:W].astype(float); rows=np.arange(H); c=np.full(H,np.nan); w=np.full(H,np.nan)
for y in rows:
  r=np.where(mask[y])[0]
  if len(r)>3: c[y]=(r.min()+r.max())/2; w[y]=(r.max()-r.min())/2
ok=~np.isnan(c); y0,y1=rows[ok].min(),rows[ok].max()
c=np.interp(rows,rows[ok],c[ok]); w=np.interp(rows,rows[ok],w[ok])
ker=np.ones(41)/41; c=np.convolve(np.pad(c,20,mode='edge'),ker,'valid'); w=np.maximum(np.convolve(np.pad(w,20,mode='edge'),ker,'valid'),3)
s=np.clip((y1-yy)/(y1-y0),0,1); u=(xx-c[:,None])/w[:,None]
def noise(sc,seed):
  r=np.random.default_rng(seed).random((int(H/sc)+2,int(W/sc)+2))
  return np.asarray(Image.fromarray((r*255).astype(np.uint8)).resize((W,H),Image.BICUBIC)).astype(float)/255
n1=noise(90,1); n2=noise(30,2); n3=noise(6,3)
N=11
uv=u*N + (n1-0.5)*0.55 + (n2-0.5)*0.12
fv=np.abs((uv%1.0)-0.5)*2
vein=np.clip(1-fv/0.30,0,1)**2 * np.clip(1.15-np.abs(u),0,1)
vein2=np.clip(1-(np.abs(((uv*2+0.5)%1.0)-0.5)*2)/0.25,0,1)**2*0.45*np.clip(1-np.abs(u),0,1)
mid=np.exp(-(u/0.08)**2); base=np.clip(1-s/0.30,0,1)**1.6
white=np.array([0.975,0.970,0.950])
col=np.ones((H,W,3))*white*(0.975+0.03*n3[...,None])
v=(vein+vein2)[...,None]
col=col*(1-0.05*v)+np.array([-0.012,0.0,-0.025])*v
gm=np.clip(base*(0.5+0.5*mid)+mid*0.22*np.clip(1-s/0.55,0,1),0,1)[...,None]
col=col*(1-gm*0.55)+np.array([0.80,0.87,0.56])*gm*0.55
pap=np.zeros((H,W))
for i in range(55):
  ss=rng.uniform(0.07,0.36); uu=rng.normal(0,0.14); py=y1-ss*(y1-y0); px=c[int(py)]+uu*w[int(py)]; r=rng.uniform(1.6,3.2)*k
  pap+=np.exp(-(((xx-px)**2+(yy-py)**2)/(r*r)))
pap=np.clip(pap,0,1)
col=col*(1-pap[...,None]*0.06)+np.array([0.92,0.93,0.72])*pap[...,None]*0.06
col=np.clip(col,0,1); col[~mask]=white*0.975
Image.fromarray((col*255).astype(np.uint8)).save('lily_petal_diff.png')
h=-mid*1.0+(vein+vein2)*0.45+(n3-0.5)*0.06+pap*0.5+(n2-0.5)*0.2
h=blur(h,1.6)
gx=np.gradient(h,axis=1)*7; gy=np.gradient(h,axis=0)*7; nz=1/np.sqrt(gx**2+gy**2+1)
nor=np.stack([-gx*nz, gy*nz, nz],2)*0.5+0.5
Image.fromarray((nor*255).astype(np.uint8)).save('lily_petal_nor.png')
a=Image.open('lily_petal_diff.png'); b=Image.open('lily_petal_nor.png')
Wd=Image.new('RGB',(1200,600)); Wd.paste(a.resize((600,600)),(0,0))
cr=np.asarray(a.crop((300,300,600,600))).astype(float); cr=np.clip((cr-200)*4,0,255).astype(np.uint8)
Wd.paste(Image.fromarray(cr),(600,0)); Wd.paste(b.crop((300,300,600,600)),(900,0)); Wd.save('preview2.jpg')
