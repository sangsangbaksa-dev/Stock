import pandas as pd, numpy as np, json, sys
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
e=pd.read_pickle('/tmp/research/earn_study.pkl')
R=ret.values; I=intra.values; n=len(dates)
mcw=MC.shift(1).where(np.repeat(common.reindex(MC.columns).values[None,:],len(MC),0))
mkt=((ret*mcw).sum(1)/mcw.where(ret.notna()).sum(1)).fillna(0)
elig=(common.values[None,:]) & ~bad.fillna(False).values & (amt_med20.values>=4e8) & traded.values
ewm=pd.Series(np.nanmean(np.where(np.vstack([elig[:1],elig[:-1]]),R,np.nan),axis=1),index=dates).fillna(0)
def tax(d): return 20 if d.year>=2026 else (15 if d.year==2025 else 18 if d.year==2024 else 20 if d.year==2023 else 23 if d.year>=2021 else 25 if d>=pd.Timestamp('2019-05-30') else 30)
taxs=np.array([tax(d) for d in dates])
def port(ev,H=60,slip=10,comm=1.5):
    gross=np.zeros(n); cnt=np.zeros(n); cost=np.zeros(n)
    sums=np.zeros(n)
    for ei,ci in zip(ev.ei.values,ev.ci.values):
        end=min(ei+H,n)
        r=R[ei:end,ci].copy(); r[0]=I[ei,ci]
        r=np.nan_to_num(r)
        sums[ei:end]+=r; cnt[ei:end]+=1
    daily=np.where(cnt>0,sums/np.maximum(cnt,1),0.0)
    # turnover cost: each position in an equal-weight book of size cnt; entry weight 1/cnt at ei, exit at end
    for ei in ev.ei.values:
        end=min(ei+H,n)
        cost[ei]+= (slip+comm)/1e4/max(cnt[ei],1)
        if end<n: cost[end-1]+= (slip+comm+taxs[end-1])/1e4/max(cnt[end-1],1)
    inv=(cnt>0).astype(float)
    return pd.Series(daily-cost,index=dates), pd.Series(inv,index=dates)
start=dates.searchsorted(pd.Timestamp('2017-03-01'))
out={}
def report(name,s,inv,w=0.8):
    r=(s*w*inv).iloc[start:]   # 80% invested when active, else cash (0)
    nav=(1+r).cumprod(); yrs=len(r)/252
    b=(1+0.8*mkt.iloc[start:]).cumprod()
    exm=r-0.8*mkt.iloc[start:]*inv.iloc[start:]
    mo=nav.resample('ME').last().pct_change().dropna()
    print(f'{name:28s} CAGR {nav.iloc[-1]**(1/yrs)-1:7.2%} Sharpe {r.mean()/r.std()*252**.5:5.2f} MDD {(nav/nav.cummax()-1).min():7.2%} invested {inv.iloc[start:].mean():.0%} '
          f'ex-mkt/yr {exm.mean()*252:+.2%} t {exm.mean()/exm.std()*np.sqrt(len(exm)):4.1f} months>=7% {(mo>=0.07).mean():.0%} months<0 {(mo<0).mean():.0%}',flush=True)
    out[name]={'dates':[x.strftime('%Y-%m-%d') for x in nav.index],'nav':nav.round(6).tolist()}
b=(1+0.8*mkt.iloc[start:]).cumprod(); r=0.8*mkt.iloc[start:]; mo=b.resample('ME').last().pct_change().dropna()
print(f'{"bench capw x0.8":28s} CAGR {b.iloc[-1]**(252/len(b))-1:7.2%} Sharpe {r.mean()/r.std()*252**.5:5.2f} MDD {(b/b.cummax()-1).min():7.2%} months>=7% {(mo>=0.07).mean():.0%} months<0 {(mo<0).mean():.0%}')
out['bench_capw80']={'dates':[x.strftime('%Y-%m-%d') for x in b.index],'nav':b.round(6).tolist()}
variants={
 'Q5_all':e[e.q==5],
 'Q5_top500':e[(e.q==5)&(e.mcrank<=500)],
 'Q5_top200':e[(e.q==5)&(e.mcrank<=200)],
 'Q45_top500':e[(e.q>=4)&(e.mcrank<=500)],
 'Q1_all':e[e.q==1],
 'all_events':e,
}
for H in (20,60):
    for k,ev in variants.items():
        s,inv=port(ev,H); report(f'{k}_H{H}',s,inv)
json.dump(out,open('/tmp/research/earn_nav.json','w'))
