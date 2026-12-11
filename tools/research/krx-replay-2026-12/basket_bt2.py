import pandas as pd, numpy as np, json, sys
P,names=pd.read_pickle('/tmp/research/panel.pkl')
C,O,V,A,CH,MC=P['Close'],P['Open'],P['Volume'],P['Amount'],P['Changes'],P['Marcap']
dates=C.index
base=C-CH                          # KRX 기준가 (adjusted previous close)
ret=(C/base-1).where(base>0)       # adjusted close-to-close
lim=pd.Series(np.where(dates<pd.Timestamp('2015-06-15'),0.155,0.305),index=dates)
raw=C/C.shift(1)-1
badr=ret.abs().gt(lim,axis=0)
ret=ret.where(~badr, raw.where(raw.abs().le(lim,axis=0)))
print('cleaned',int(badr.sum().sum()),flush=True)
on=(O/base-1).where((base>0)&(O>0)); on=on.where(on.abs().le(lim,axis=0))
intra=(C/O-1).where(O>0); intra=intra.where(intra.abs().le(2*lim,axis=0))
common=pd.Series([c[-1]=='0' and c.isdigit() for c in C.columns],index=C.columns)
bad=P['Dept'].isin(['SPAC(소속부없음)','관리종목(소속부없음)','투자주의환기종목(소속부없음)','외국기업(소속부없음)'])
amt_med20=A.rolling(20,min_periods=20).median()
vol60=np.log1p(ret).rolling(60,min_periods=55).std()
vol20=np.log1p(ret).rolling(20,min_periods=19).std()
cum=np.log1p(ret.fillna(0)).cumsum()
r20=np.exp(cum-cum.shift(20))-1
mom=np.exp(cum.shift(21)-cum.shift(252))-1
adj=np.exp(cum)
med756=adj.rolling(756,min_periods=700).median()
C_adj=adj
traded=(V>0)
def sell_tax(d):
    y=d.year
    if d<pd.Timestamp('2019-05-30'): return 30
    if y<2021: return 25
    if y<2023: return 23
    if y<2024: return 20
    if y<2025: return 18
    if y<2026: return 15
    return 20
months=pd.Series(dates,index=dates).groupby([dates.year,dates.month]).first().values
reb=[d for d in months if d>=pd.Timestamp('2013-03-01')]
def universe(i):
    s=dates[i-1]
    ok=common & ~bad.loc[s].fillna(False) & (amt_med20.loc[s]>=4e8) & traded.loc[s] & vol60.loc[s].notna()
    return ok[ok].index
def pick(var,i):
    s=dates[i-1]; u=universe(i)
    t=amt_med20.loc[s,u]
    if var=='V0_turnover': return t.nlargest(10).index
    if var=='V1_marcap': return MC.loc[s,u].nlargest(10).index
    top=t.nlargest(200).index
    if var=='V2_lowvol200': return vol60.loc[s,top].nsmallest(10).index
    if var=='V3_mom200': return mom.loc[s,top].dropna().nlargest(10).index
    if var=='V4_turnover_no_chase':
        q=r20.loc[s,u].quantile(0.8); cand=t[r20.loc[s,t.index]<=q]
        return cand.nlargest(10).index
    if var=='B1_marcap100_anti_overheat':
        big=MC.loc[s,u].nlargest(100).index
        sc=(C_adj.loc[s,big]/med756.loc[s,big]).dropna(); return sc.nsmallest(10).index
    if var=='B2_marcap100_reversal1m':
        big=MC.loc[s,u].nlargest(100).index; return r20.loc[s,big].dropna().nsmallest(10).index
    if var=='V5_marcap_lowvol':
        big=MC.loc[s,u].nlargest(50).index; return vol60.loc[s,big].nsmallest(10).index
def run(var,slip=10,comm=1.5,w=0.08):
    if not 0 <= w <= 0.08 or not (slip >= 0 and comm >= 0):
        raise ValueError("현물 바스켓의 종목 비중과 비용을 확인하세요.")
    hold={}  # code-> value
    cash=1.0; nav=[]; turnover=0; picks=[]
    ri=set(dates.get_loc(d) for d in reb)
    start=dates.get_loc(reb[0])
    for i in range(start,len(dates)):
        d=dates[i]
        if i in ri:
            # overnight for old holdings
            for c in list(hold):
                r=on.iat[i,C.columns.get_loc(c)]
                if np.isnan(r):  # no price today: if delisted (no more data) convert to cash at last value
                    if C[c].iloc[i:].notna().sum()==0: cash+=hold.pop(c)
                    continue
                hold[c]*=1+r
            navo=cash+sum(hold.values())
            new=list(pick(var,i)); picks.append([d.strftime('%Y-%m-%d')]+new)
            target={c:w*navo for c in new if traded.iat[i,C.columns.get_loc(c)] and O.iat[i,C.columns.get_loc(c)]>0}
            tax=sell_tax(d)
            # Process disposals first; a halted holding cannot finance replacement buys.
            symbols = sorted(set(hold) | set(target), key=lambda c: (target.get(c, 0) > hold.get(c, 0), c))
            for c in symbols:
                cur=hold.get(c,0.0); tgt=target.get(c,0.0)
                if c in hold and not traded.iat[i,C.columns.get_loc(c)]: continue  # halted: can't trade
                dv=tgt-cur
                if abs(dv)<0.005*navo and tgt>0 and cur>0: continue  # no-trade band 0.5%
                if dv > 0:
                    available = max(0.0, cash - 0.20 * navo)
                    dv = min(dv, available / (1 + (slip + comm) / 1e4))
                    if dv == 0:
                        continue
                    tgt = cur + dv
                cost=abs(dv)*(slip+comm)/1e4 + (max(-dv,0)*tax/1e4)
                cash-=dv+cost; turnover+=abs(dv)/navo
                if tgt>0: hold[c]=tgt
                else: hold.pop(c,None)
            for c in hold:
                r=intra.iat[i,C.columns.get_loc(c)]
                if not np.isnan(r): hold[c]*=1+r
        else:
            for c in list(hold):
                r=ret.iat[i,C.columns.get_loc(c)]
                if np.isnan(r):
                    if C[c].iloc[i:].notna().sum()==0: cash+=hold.pop(c)
                    continue
                hold[c]*=1+r
        nav.append(cash+sum(hold.values()))
    s=pd.Series(nav,index=dates[start:])
    return s,turnover,picks
if __name__=='__main__':
    out={}
    vars_=['V0_turnover','V1_marcap','V2_lowvol200','V3_mom200','V4_turnover_no_chase','V5_marcap_lowvol','B1_marcap100_anti_overheat','B2_marcap100_reversal1m']
    for slip in (10,20):
        for v in vars_:
            s,t,pk=run(v,slip=slip)
            out[f'{v}@{slip}']={'dates':[x.strftime('%Y-%m-%d') for x in s.index],'nav':s.round(6).tolist(),'turnover':t}
            r=s.pct_change().dropna()
            if slip==10: print(' yearly',' '.join(f"{y}:{v:+.0%}" for y,v in zip(s.resample("YE").last().index.year[1:],s.resample("YE").last().pct_change().dropna())))
            yrs=len(r)/252
            print(f'{v:24s} slip{slip} CAGR {s.iloc[-1]**(1/yrs)-1:7.2%} Sharpe {r.mean()/r.std()*252**.5:5.2f} MDD {(s/s.cummax()-1).min():7.2%} turn/yr {t/yrs:5.2f}',flush=True)
            if slip==10: pd.to_pickle(pk,f'/tmp/research/picks_{v}.pkl')
    # benchmark: cap-weighted all common
    mcw=MC.shift(1).where(common.reindex(MC.columns).values[None,:].repeat(len(MC),0))
    bret=(ret*mcw).sum(1)/mcw.where(ret.notna()).sum(1)
    b=(1+0.8*bret.loc[dates[dates.get_loc(reb[0])]:]).cumprod()
    out['bench_capw80']={'dates':[x.strftime('%Y-%m-%d') for x in b.index],'nav':b.round(6).tolist(),'turnover':0}
    r=b.pct_change().dropna(); yrs=len(r)/252
    print(f'bench cap-weighted x0.8   CAGR {b.iloc[-1]**(1/yrs)-1:7.2%} Sharpe {r.mean()/r.std()*252**.5:5.2f} MDD {(b/b.cummax()-1).min():7.2%}')
    json.dump(out,open('/tmp/research/basket_nav2.json','w'))
