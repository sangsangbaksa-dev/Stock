# 최근 20거래일 워크포워드: 엔진 참고 바스켓(시총순 10종목 × 8%, 현금 20%) vs KOSPI.
# 신호는 전날 종가까지의 자료만 쓰고 체결은 다음 날 시가. 비용: 수수료 1.5bp·슬리피지 10bp(양방향), 매도세 20bp.
import pandas as pd, numpy as np, json, sys
SRC='/tmp/data/qmr/data/krx_equities/yearly/'
OUT='/tmp/research/month/'
import os; os.makedirs(OUT,exist_ok=True)
d=pd.concat([pd.read_parquet(SRC+f'marcap-{y}.parquet') for y in (2025,2026)])
d=d[d.Market.isin(['KOSPI','KOSDAQ','KOSDAQ GLOBAL'])]
P={k:d.pivot_table(index='Date',columns='Code',values=k,aggfunc='last') for k in ['Open','Close','Volume','Amount','Changes','Marcap','Stocks']}
dept=d.pivot_table(index='Date',columns='Code',values='Dept',aggfunc='last')
names=d.groupby('Code').Name.last()
C,O,V,A,CH,MC,ST=(P[k] for k in ['Close','Open','Volume','Amount','Changes','Marcap','Stocks'])
dates=C.index
base=C-CH
lim=0.305
ret=(C/base-1).where(base>0); raw=C/C.shift(1)-1
ret=ret.where(ret.abs()<=lim, raw.where(raw.abs()<=lim))
on=(O/base-1).where((base>0)&(O>0)); on=on.where(on.abs()<=lim)
intra=(C/O-1).where(O>0); intra=intra.where(intra.abs()<=2*lim)
common=pd.Series([c[-1]=='0' and c.isdigit() for c in C.columns],index=C.columns)
bad=dept.isin(['SPAC(소속부없음)','관리종목(소속부없음)','투자주의환기종목(소속부없음)','외국기업(소속부없음)'])
amt_med20=A.rolling(20,min_periods=20).median()
cnt20=C.notna().rolling(20,min_periods=1).sum()
vavg20=V.rolling(20,min_periods=20).mean().shift(1)
# 급변 가드(docs/krx-event-guard.md): 최근 5개 완료 일봉 중 ±4%·거래량 20일 평균 1.5배, 또는 ±8%
shock=((ret.abs()>=.04)&(V>=1.5*vavg20))|(ret.abs()>=.08)
shock5=shock.astype(float).rolling(5,min_periods=1).max().fillna(0)>0
# 희석 가드: 120거래일 안 상장주식수 1%+ 증가
dil=(ST/ST.shift(120)-1)>=.01
traded=(V>0)
N=int(sys.argv[1]) if len(sys.argv)>1 else 20
start=len(dates)-N
SLIP,COMM,TAX=10,1.5,20
def eligible(s,guards):
    ok=common & ~bad.loc[s].fillna(False) & (amt_med20.loc[s]>=4e8) & (cnt20.loc[s]>=20) & traded.loc[s]
    if guards: ok&=~shock5.loc[s].fillna(False)&~dil.loc[s].fillna(False)
    return ok[ok].index
def pick(i,guards,held):
    s=dates[i-1]; u=eligible(s,guards)
    top=list(MC.loc[s,u].nlargest(10).index)
    if guards:
        # 이미 보유한 종목은 가드에 걸려도 확대만 막고 강제 매도하지 않는다(축소만 검토)
        keep=[c for c in held if c not in top and c in MC.loc[s].nlargest(10).index]
        top=(top+keep)[:10] if keep else top
    return top
def run(mode,guards=True,w=.08):
    hold={};cash=1.0;nav=[];turn=0;cost_sum=0;log=[]
    for i in range(start,min(len(dates),start+N)):
        dd=dates[i]
        rebalance = (i==start) or (mode=='daily')
        if rebalance:
            for c in list(hold):
                r=on.at[dd,c]
                if not np.isnan(r): hold[c]*=1+r
            navo=cash+sum(hold.values())
            new=pick(i,guards,list(hold))
            tgt={c:w*navo for c in new if traded.at[dd,c] and O.at[dd,c]>0}
            if i==start: log.append([str(dd.date())]+[f'{c} {names[c]}' for c in new])
            for c in sorted(set(hold)|set(tgt),key=lambda c:(tgt.get(c,0)>hold.get(c,0),c)):
                cur=hold.get(c,0.0);t=tgt.get(c,0.0)
                if c in hold and not traded.at[dd,c]: continue
                dv=t-cur
                if abs(dv)<.005*navo and t>0 and cur>0: continue
                if dv>0:
                    dv=min(dv,max(0.0,cash-.2*navo)/(1+(SLIP+COMM)/1e4))
                    if dv<=0: continue
                    t=cur+dv
                cost=abs(dv)*(SLIP+COMM)/1e4+max(-dv,0)*TAX/1e4
                cash-=dv+cost;turn+=abs(dv)/navo;cost_sum+=cost
                if t>0: hold[c]=t
                else: hold.pop(c,None)
            for c in hold:
                r=intra.at[dd,c]
                if not np.isnan(r): hold[c]*=1+r
        else:
            for c in hold:
                r=ret.at[dd,c]
                if not np.isnan(r): hold[c]*=1+r
        nav.append(cash+sum(hold.values()))
    # 끝에 전부 판다고 가정한 청산 비용(매도세+슬리피지+수수료)
    exitc=sum(hold.values())*(SLIP+COMM+TAX)/1e4
    s=pd.Series(nav,index=dates[start:start+len(nav)])
    return s,turn,cost_sum,exitc,log
def stats(s,label,exitc=0):
    end=s.iloc[-1]-exitc
    r=s.pct_change().fillna(s.iloc[0]-1)
    mdd=(s/s.cummax()-1).min()
    return {'label':label,'return':round(end-1,5),'mdd':round(float(min(mdd,0)),5),'vol_daily':round(float(r.std()),5)}
kospi=pd.read_csv('/tmp/data/qmr/data/indices/KOSPI.csv',parse_dates=[0],index_col=0)
kc=kospi.iloc[:,0].reindex(dates)
k0=kospi.iloc[:,0].reindex(dates).iloc[start-1]
kseries=kc.iloc[start:]/k0
# 시총가중 전체(보통주·적격) × 0.8 = 같은 노출의 시장
capw=[];v=1.0
for i in range(start,len(dates)):
    s=dates[i-1];u=common & ~bad.loc[s].fillna(False) & traded.loc[s]
    w=MC.loc[s,u[u].index];w=w/w.sum();r=ret.loc[dates[i],w.index].fillna(0)
    v*=1+.8*float((w*r).sum());capw.append(v)
capw=pd.Series(capw,index=dates[start:])
res={'window':[str(dates[start].date()),str(dates[-1].date())],'sessions':N,'costs_bps':{'slippage':SLIP,'commission':COMM,'sell_tax':TAX}}
rows=[]
for mode in ['hold','daily']:
    for g in [True,False]:
        s,turn,cs,ex,log=run(mode,g)
        st=stats(s,f'{mode}{"+guard" if g else ""}',ex);st.update(turnover=round(turn,3),costs=round(cs+ex,5),gross=round(s.iloc[-1]-1+cs,5))
        rows.append(st)
        if mode=='hold' and g: res['basket_start']=log[0]; res['nav_hold_guard']={'dates':[str(x.date()) for x in s.index],'nav':s.round(6).tolist()}
rows.append(stats(kseries,'KOSPI 100%'))
rows.append(stats(1+.8*(kseries-1),'KOSPI 80% (같은 노출, 근사)'))
rows.append(stats(capw,'시총가중 전체 80%'))
res['rows']=rows
# 일별 상대 성과(바스켓 보유 vs KOSPI 80%) 부호 일치 횟수
json.dump(res,open(OUT+'month_result.json','w'),ensure_ascii=False,indent=1)
for r in rows: print(r)
print(res['basket_start'])
# 예측 검증용: 적격 상위 300(거래대금) 일봉 종가 150개
s=dates[start-1]; u=eligible(s,False); top=amt_med20.loc[s,u].nlargest(300).index
sub=C.loc[dates[-360:],top]
json.dump({'dates':[str(x.date()) for x in sub.index],'evalFrom':str(dates[start].date()),
  'series':{c:[None if np.isnan(x) else float(x) for x in sub[c]] for c in top}},open(OUT+'closes.json','w'))
