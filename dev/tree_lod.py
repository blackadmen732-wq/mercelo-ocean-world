# Build a web LOD of a Poly Haven tree: thin the leaf cards (keep 1 in K, scale the kept
# cards up about their centre so the canopy keeps its coverage), drop the smallest twig
# islands. Writes <out>.gltf + .bin next to the source textures. Then gltf-transform
# simplifies and compresses.
import json, sys, numpy as np
src, out, K, SCALE, TWIG_KEEP = sys.argv[1], sys.argv[2], int(sys.argv[3]), float(sys.argv[4]), float(sys.argv[5])
g=json.load(open(src)); binname=g['buffers'][0]['uri']; b=open(src.rsplit('/',1)[0]+'/'+binname if '/' in src else binname,'rb').read()
def acc(i):
  a=g['accessors'][i]; bv=g['bufferViews'][a['bufferView']]
  ct={5126:np.float32,5125:np.uint32,5123:np.uint16}[a['componentType']]
  n={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}[a['type']]
  off=bv.get('byteOffset',0)+a.get('byteOffset',0)
  return np.frombuffer(b,ct,count=a['count']*n,offset=off).reshape(a['count'],n).copy()
def islands(tri,n):
  par=np.arange(n)
  def find(x):
    r=x
    while par[r]!=r: r=par[r]
    while par[x]!=r: par[x],x=r,par[x]
    return r
  for a,bb,c in tri:
    ra=find(a); par[find(bb)]=ra; par[find(c)]=ra
  return np.array([find(i) for i in range(n)])
rng=np.random.default_rng(11)
newbin=bytearray(); bvs=[]; accs=[]
def push(arr,target=None,typ='VEC3',ct=5126):
  global newbin
  while len(newbin)%4: newbin+=b'\0'
  off=len(newbin); data=arr.astype(np.float32 if ct==5126 else np.uint32).tobytes(); newbin+=data
  bvs.append({'buffer':0,'byteOffset':off,'byteLength':len(data),**({'target':target} if target else {})})
  a={'bufferView':len(bvs)-1,'componentType':ct,'count':int(arr.shape[0] if arr.ndim>1 else arr.size),'type':typ}
  if typ=='VEC3' and ct==5126: a['min']=arr.min(0).tolist(); a['max']=arr.max(0).tolist()
  accs.append(a); return len(accs)-1
mats=g['materials']
for m in g['meshes']:
  for p in m['primitives']:
    name=mats[p['material']]['name']
    tri=acc(p['indices']).reshape(-1,3); A={k:acc(v) for k,v in p['attributes'].items()}
    n=A['POSITION'].shape[0]
    if name.endswith('_leaves') or name.endswith('_branches'):
      roots=islands(tri,n); u,inv=np.unique(roots,return_inverse=True)
      if name.endswith('_leaves'):
        keep=rng.random(len(u))<1.0/K
      else:
        # keep the larger branch islands (by vertex count) and a share of the small twigs
        cnt=np.bincount(inv); thr=np.percentile(cnt,50)
        keep=(cnt>=thr)|(rng.random(len(u))<TWIG_KEEP)
      vkeep=keep[inv]
      if name.endswith('_leaves'):
        P=A['POSITION']; cen=np.zeros((len(u),3)); np.add.at(cen,inv,P); cen/=np.bincount(inv)[:,None]
        A['POSITION']=cen[inv]+(P-cen[inv])*SCALE
      tkeep=vkeep[tri[:,0]]
      remap=-np.ones(n,np.int64); remap[vkeep]=np.arange(vkeep.sum())
      tri=remap[tri[tkeep]]; A={k:v[vkeep] for k,v in A.items()}
      print(name,'islands',len(u),'kept',int(keep.sum()),'tris',len(tri))
    else: print(name,'tris',len(tri))
    p['indices']=push(tri.reshape(-1).astype(np.uint32),34963,'SCALAR',5125)
    for k in list(p['attributes']): p['attributes'][k]=push(A[k],34962,{'POSITION':'VEC3','NORMAL':'VEC3','TEXCOORD_0':'VEC2','TANGENT':'VEC4'}[k])
g['accessors']=accs; g['bufferViews']=bvs; g['buffers']=[{'uri':out.rsplit('/',1)[-1]+'.bin','byteLength':len(newbin)}]
open(out+'.bin','wb').write(newbin); json.dump(g,open(out+'.gltf','w'))
