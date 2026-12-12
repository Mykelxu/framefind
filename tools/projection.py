"""Exact PCA for the portable demo. Kept separate from model inference."""
def project(frames,embeddings):
    import numpy as np
    vectors=np.asarray(embeddings,dtype=np.float64)
    centered=vectors-vectors.mean(axis=0)
    gram=centered@centered.T
    values,directions=np.linalg.eigh(gram)
    indices=np.argsort(values)[::-1][:2]
    chosen=np.maximum(0,values[indices])
    xy=directions[:,indices]*np.sqrt(chosen)
    for axis in range(2):
        anchor=np.argmax(np.abs(xy[:,axis]))
        if xy[anchor,axis]<0:xy[:,axis]*=-1
    scale=np.max(np.abs(xy))
    if scale>0:xy/=scale
    explained=float(chosen.sum()/max(1e-12,float(np.trace(gram))))
    return {'method':'PCA','explainedVariance':round(explained,7),'points':[{'frameId':frame['id'],'x':round(float(point[0]),7),'y':round(float(point[1]),7),'timestamp':frame['timestamp'],'thumbnailUrl':frame['thumbnailUrl']} for frame,point in zip(frames,xy)]}
