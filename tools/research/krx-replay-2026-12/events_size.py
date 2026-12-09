import pandas as pd, numpy as np, json
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])  # reuse cleaned panel vars
volu=V; vavg20=V.rolling(20,min_periods=20).mean().shift(1)
mcw=MC.shift(1).where(np.repeat(common.reindex(MC.columns).values[None,:],len(MC),0))
def capw(x): return (x*mcw).sum(axis=1)/mcw.where(x.notna()).sum(axis=1)
m_on,m_ret,m_intra=capw(on),capw(ret),capw(intra)
elig=(common.values[None,:]) & ~bad.fillna(False) & (amt_med20.shift(1)>=4e8) & traded
# forward: entry at open t+1, exit at close t+h  => (1+intra_{t+1}) * prod_{k=t+2..t+h}(1+ret_k)
L=np.log1p(ret.fillna(0)); cs=L.cumsum()
mL=np.log1p(m_ret.fillna(0)); mcs=mL.cumsum()
res=[]
tradable_next=traded.shift(-1).fillna(False)&(O.shift(-1)>0)
def fwd(h):
    s=np.expm1(np.log1p(intra.shift(-1).fillna(0))+ (cs.shift(-h)-cs.shift(-1)))
    ctrl=s.where(elig&tradable_next).mean(axis=1)   # equal-weight eligible stocks, same entry/exit
    return s.sub(ctrl,axis=0)
F={h:fwd(h) for h in (1,5,20)}
tradable_next=traded.shift(-1).fillna(False)&(O.shift(-1)>0)
def tax(d): return 20 if d.year>=2026 else (15 if d.year==2025 else 18 if d.year==2024 else 20 if d.year==2023 else 23 if d.year>=2021 else 25 if d>=pd.Timestamp('2019-05-30') else 30)
costbp=pd.Series([2*(10+1.5)+tax(d) for d in dates],index=dates)
big=MC.shift(1).rank(axis=1,ascending=False)<=200
rules={
 'up4_vol1.5':(ret>=0.04)&(volu>=1.5*vavg20),
 'down4_vol1.5':(ret<=-0.04)&(volu>=1.5*vavg20),
 'up1_vol1.5':(ret>=0.01)&(ret<0.04)&(volu>=1.5*vavg20),
 'down1_vol1.5':(ret<=-0.01)&(ret>-0.04)&(volu>=1.5*vavg20),
 'up8':(ret>=0.08),
 'down8':(ret<=-0.08),
}
split=pd.Timestamp('2020-01-01')
for name0,mask0 in list(rules.items())[:2]+list(rules.items())[4:5]:
  for szn,sz in (('top200',big),('rest',~big)):
    name=name0+'|'+szn
    ev=mask0 & elig & tradable_next & sz
    for h,f in [(5,F[5]),(20,F[20])]:
        x=f.where(ev).stack()
        # direction of a paper increase = long. net of round-trip cost
        daily=x.groupby(level=0).mean()
        net=daily-costbp.reindex(daily.index)/1e4
        for lab,sel in (('2013-2019',daily.index<split),('2020-2026',daily.index>=split)):
            g=daily[sel]; n=net[sel]
            t=g.mean()/g.std()*np.sqrt(len(g)) if len(g)>2 else np.nan
            res.append(dict(rule=name,h=h,period=lab,events=int(ev.loc[g.index].sum().sum()),days=len(g),gross_bp=round(g.mean()*1e4,1),t_gross=round(t,2),longNet_bp=round(n.mean()*1e4,1),sellNet_bp=round((-g.mean()*1e4)-costbp.mean(),1)))
df=pd.DataFrame(res); print(df.to_string())
df.to_csv('/tmp/research/events.csv',index=False)
