import pandas as pd, numpy as np, json
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
S=P['Stocks']; prevC=C.shift(1); noadj=((base/prevC-1).abs()<0.003); chg=S/S.shift(1)
dil=((chg>=1.01)&noadj&(chg<5)).fillna(False)
canc=((chg<=0.995)&noadj&(chg>0.5)).fillna(False)
dil120=dil.astype(np.int8).rolling(120,min_periods=1).max().astype(bool)
canc60=canc.astype(np.int8).rolling(60,min_periods=1).max().astype(bool)
e=pd.read_pickle('/tmp/research/earn_study.pkl')
q1=pd.DataFrame(False,index=dates,columns=C.columns)
for ei,code,q in zip(e.ei,e.stock_code,e.q):
    if q==1: q1.iloc[ei:ei+60,q1.columns.get_loc(code)]=True
def tax(d): return 20 if d.year>=2026 else (15 if d.year==2025 else 18 if d.year==2024 else 20 if d.year==2023 else 23 if d.year>=2021 else 25 if d>=pd.Timestamp('2019-05-30') else 30)
okmask=(common.values[None,:]) & ~bad.fillna(False).values & (amt_med20.values>=4e8) & traded.values
Rv=np.nan_to_num(ret.values); ONv=np.nan_to_num(on.values); INv=np.nan_to_num(intra.values); MCv=MC.values
months=pd.Series(dates,index=dates).groupby([dates.year,dates.month]).first().values
reb_idx=[dates.get_loc(d) for d in months if d>=pd.Timestamp('2017-03-01')]
def run(var,N=200,slip=10,comm=1.5,inv=0.8,cap=0.30):
    if not 0 <= inv <= 0.8 or not (0 < cap <= 1) or not (slip >= 0 and comm >= 0):
        raise ValueError("현물 투자 비중과 비용을 확인하세요.")
    start=reb_idx[0]; h=np.zeros(C.shape[1]); cash=1.0; nav=[]; turn=0
    rs=set(reb_idx)
    for i in range(start,len(dates)):
        if i in rs:
            h*=1+ONv[i]; tot=cash+h.sum(); s=i-1
            ok=okmask[s].copy()
            mc=np.where(ok,np.nan_to_num(MCv[s]),0)
            top=np.argsort(-mc)[:N]; top=top[mc[top]>0]
            w=np.zeros_like(h); w[top]=mc[top]
            if var in('nodil','nodil_noq1','nodil_tilt'): w[dil120.values[s]]=0
            if var in('nodil_noq1',): w[q1.values[s]]=0
            if var in('nodil_tilt','tilt'): w[canc60.values[s]&(w>0)]*=2
            w=w/w.sum()
            for _ in range(5): w=np.minimum(w,cap); w=w/w.sum()
            tgt=w*inv*tot; dv=tgt-h
            dv[np.abs(dv)<0.002*tot]=0
            cost=np.abs(dv).sum()*(slip+comm)/1e4+np.clip(-dv,0,None).sum()*tax(dates[i])/1e4
            h=h+dv; cash=tot-h.sum()-cost; turn+=np.abs(dv).sum()/tot
            if not np.isfinite(cash) or cash < 0 or not np.all(h >= 0):
                raise ValueError("현금 또는 보유 수량을 초과한 모의 배분입니다.")
            h*=1+INv[i]
        else:
            h*=1+Rv[i]
        nav.append(cash+h.sum())
    return pd.Series(nav,index=dates[start:]),turn
out={}
for var in ('base','nodil','nodil_noq1','tilt','nodil_tilt'):
    for N in (50,200):
        s,t=run(var,N); r=s.pct_change().dropna(); yrs=len(r)/252
        mo=s.resample('ME').last().pct_change().dropna()
        k=f'{var}_top{N}'
        print(f'{k:22s} CAGR {s.iloc[-1]**(1/yrs)-1:7.2%} Sharpe {r.mean()/r.std()*252**.5:5.2f} MDD {(s/s.cummax()-1).min():7.2%} turn/yr {t/yrs:4.2f} mo>=7% {(mo>=.07).mean():.0%} mo<0 {(mo<0).mean():.0%} worstMo {mo.min():.1%}',flush=True)
        out[k+'@10']={'dates':[x.strftime('%Y-%m-%d') for x in s.index],'nav':s.round(6).tolist()}
mcw=MC.shift(1).where(np.repeat(common.reindex(MC.columns).values[None,:],len(MC),0))
mkt=((ret*mcw).sum(1)/mcw.where(ret.notna()).sum(1)).fillna(0)
b=(1+0.8*mkt.loc[out['base_top200@10']['dates'][0]:]).cumprod()
out['bench_capw80']={'dates':[x.strftime('%Y-%m-%d') for x in b.index],'nav':b.round(6).tolist()}
json.dump(out,open('/tmp/research/filtered_nav.json','w'))
