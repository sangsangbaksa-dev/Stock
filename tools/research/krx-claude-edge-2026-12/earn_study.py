import pandas as pd, numpy as np
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
e=pd.read_pickle('/tmp/research/earn_events.pkl')
e=e[e.stock_code.isin(C.columns)]
pos=dates.searchsorted(e.filed.values,side='right')   # first trading day strictly after filing date
e=e[pos<len(dates)-1].copy(); e['ei']=pos[pos<len(dates)-1]
e['sig_i']=e.ei-1  # info as of close of day before entry
ci={c:i for i,c in enumerate(C.columns)}
e['ci']=e.stock_code.map(ci)
MCv=MC.values; mc=MCv[e.sig_i.values,e.ci.values]
e['mc']=mc
e['sue_oi']=e.d_oi/e.mc; e['sue_ni']=e.d_ni/e.mc
elig=(common.values[None,:]) & ~bad.fillna(False).values & (amt_med20.values>=4e8) & traded.values
e['elig']=elig[e.sig_i.values,e.ci.values]
rank=MC.rank(axis=1,ascending=False).values
e['mcrank']=rank[e.sig_i.values,e.ci.values]
L=np.log1p(ret.fillna(0)).values; cs=np.cumsum(L,axis=0)
intraV=np.nan_to_num(intra.values)
eligEW=elig&(O.values>0)
def fwd_matrix(h):
    # return from open of day i to close of day i+h-1, for all stocks: (1+intra_i)*exp(cs[i+h-1]-cs[i])
    n=len(dates); out=np.full(C.shape,np.nan)
    end=np.minimum(np.arange(n)+h-1,n-1)
    out=np.expm1(np.log1p(intraV)+cs[end]-cs)
    out[np.arange(n)+h-1>=n]=np.nan
    return out
res={}
for h in (5,20,60):
    M=fwd_matrix(h)
    ctrl=np.nanmean(np.where(eligEW[np.maximum(np.arange(len(dates))-1,0)],M,np.nan),axis=1)
    r=M[e.ei.values,e.ci.values]; e[f'r{h}']=r; e[f'ab{h}']=r-ctrl[e.ei.values]
e=e[e.elig & e.sue_oi.notna()]
# point-in-time quintile breakpoints from the previous 4 seasons' events
e['season']=e.y.astype(str)+e.period
seas=sorted(e.season.unique(),key=lambda s:(int(s[:4]),s[4:]))
e['q']=np.nan
for i,s in enumerate(seas):
    if i<4: continue
    prev=e[e.season.isin(seas[i-4:i])].sue_oi
    bp=prev.quantile([.2,.4,.6,.8]).values
    m=e.season==s; e.loc[m,'q']=np.searchsorted(bp,e.loc[m,'sue_oi'].values)+1
e=e[e.q.notna()]
e['era']=np.where(e.filed<pd.Timestamp('2021-01-01'),'2017-2020','2021-2026')
e['size']=np.where(e.mcrank<=200,'top200','rest')
pd.to_pickle(e,'/tmp/research/earn_study.pkl')
def summ(g):
    out={'n':len(g)}
    for h in (5,20,60):
        a=g[f'ab{h}'].dropna()
        # cluster by entry date: mean per day then t
        dm=g.groupby('ei')[f'ab{h}'].mean().dropna()
        out[f'ab{h}bp']=round(a.mean()*1e4,0); out[f't{h}']=round(dm.mean()/dm.std()*np.sqrt(len(dm)),1)
    return pd.Series(out)
print(e.groupby(['era','q']).apply(summ).to_string())
print(e.groupby(['size','era','q']).apply(summ).to_string())
