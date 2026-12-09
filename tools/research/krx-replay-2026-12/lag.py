import pandas as pd, numpy as np
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
vavg20=V.rolling(20,min_periods=20).mean().shift(1)
elig=(common.values[None,:]) & ~bad.fillna(False) & (amt_med20.shift(1)>=4e8) & traded
L=np.log1p(ret.fillna(0)); cs=L.cumsum()
ev={'up4':(ret>=0.04)&(V>=1.5*vavg20),'down4':(ret<=-0.04)&(V>=1.5*vavg20)}
rows=[]
for k in (1,2,3,5,10):
    # entry at open of day t+k, exit close t+k-1+h
    tn=traded.shift(-k).fillna(False)&(O.shift(-k)>0)
    for h in (5,20):
        s=np.expm1(np.log1p(intra.shift(-k).fillna(0))+(cs.shift(-(k-1+h))-cs.shift(-k)))
        ctrl=s.where(elig.shift(-(k-1)).fillna(False)&tn).mean(axis=1)
        ex=s.sub(ctrl,axis=0)
        for n,m in ev.items():
            x=ex.where(m&elig&tn).stack(); d=x.groupby(level=0).mean()
            for lab,sel in (('13-19',d.index<'2020'),('20-26',d.index>='2020')):
                g=d[sel]; rows.append(dict(event=n,lag=k,h=h,per=lab,bp=round(g.mean()*1e4,1),t=round(g.mean()/g.std()*np.sqrt(len(g)),1)))
print(pd.DataFrame(rows).pivot_table(index=['event','h','per'],columns='lag',values=['bp','t']).to_string())
