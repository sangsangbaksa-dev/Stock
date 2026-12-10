import pandas as pd, numpy as np
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
S=P['Stocks']; prevC=C.shift(1)
noadj=((base/prevC-1).abs()<0.003)
chg=S/S.shift(1)
dil=(chg>=1.01)&noadj&(chg<5)
canc=(chg<=0.995)&noadj&(chg>0.5)
elig=(common.values[None,:]) & ~bad.fillna(False) & (amt_med20>=4e8) & traded
rank=MC.rank(axis=1,ascending=False)
L=np.log1p(ret.fillna(0)).values; cs=np.cumsum(L,axis=0); n=len(dates)
I=np.nan_to_num(intra.values)
E=elig.values
for name,mask in (('dilution>=1%',dil),('cancel<=-0.5%',canc)):
    m=(mask&elig).values
    m[:-1]=m[:-1]&np.vstack([E[1:],E[-1:]])[:-1]
    ii,cc=np.nonzero(m[:-61])
    ent=ii+1
    for h in (20,60):
        end=ent+h-1
        r=np.expm1(np.log1p(I[ent,cc])+cs[end,cc]-cs[ent,cc])
        M=np.expm1(np.log1p(I)+cs[np.minimum(np.arange(n)+h-1,n-1)]-cs)
        ctrl=np.nanmean(np.where(np.vstack([E[:1],E[:-1]]),M,np.nan),axis=1)
        ab=r-ctrl[ent]
        df=pd.DataFrame({'d':dates[ent],'ab':ab,'big':rank.values[ii,cc]<=200})
        for era,sel in (('2013-2019',df.d<'2020'),('2020-2026',df.d>='2020')):
            for sz in (True,False):
                g=df[sel&(df.big==sz)&(df.d>='2013')]
                dm=g.groupby('d').ab.mean()
                print(f'{name:14s} h{h} {era} {"top200" if sz else "rest  "} n={len(g):5d} ab={g.ab.mean()*1e4:6.0f}bp t(day)={dm.mean()/dm.std()*np.sqrt(len(dm)):5.1f}')
