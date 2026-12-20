import numpy as np
def blur(a,r):
  x=np.arange(-int(3*r)-1,int(3*r)+2); k=np.exp(-x*x/(2*r*r)); k/=k.sum()
  p=len(x)//2
  b=np.apply_along_axis(lambda v: np.convolve(np.pad(v,p,mode='edge'),k,'valid'),1,a)
  return np.apply_along_axis(lambda v: np.convolve(np.pad(v,p,mode='edge'),k,'valid'),0,b)
