# 시총 바스켓의 리스크 관리 변형: 리밸런싱 주기, 시장 추세 필터, 앱 낙폭 차단기(krx-circuit.js) 재현
import pandas as pd, numpy as np, json, sys
exec(open('lib.py').read())
mcw=MC.shift(1).where(np.repeat(common.reindex(MC.columns).values[None,:],len(MC),0))
mkt=((ret*mcw).sum(1)/mcw.where(ret.notna()).sum(1)).fillna(0)
mi=(1+mkt).cumprod()
ma200=mi.rolling(200).mean(); ma120=mi.rolling(120).mean()
mlast=mi.resample('ME').last(); sma10=mlast.rolling(10).mean()
START='2013-03-01'
mstart=pd.Series(dates,index=dates).groupby([dates.year,dates.month]).first().values
mstart=[pd.Timestamp(d) for d in mstart if d>=pd.Timestamp(START)]
def reb_days(freq):
    if freq=='M': return [dates.get_loc(d) for d in mstart]
    if freq=='Q': return [dates.get_loc(d) for d in mstart if d.month in (1,4,7,10) or d==mstart[0]]
    if freq=='H': return [dates.get_loc(d) for d in mstart if d.month in (1,7) or d==mstart[0]]
def run(N=50,freq='M',inv=0.8,trend=None,circuit=False,pause=0,slip=10,comm=1.5,cap=0.30):
    if not 0 <= inv <= 0.8 or not (0 < cap <= 1) or not (slip >= 0 and comm >= 0):
        raise ValueError("현물 투자 비중과 비용을 확인하세요.")
    rs=reb_days(freq); rset=set(rs); start=rs[0]
    monthly=set(reb_days('M'))
    h=np.zeros(C.shape[1]); cash=1.0; nav=[]; turn=0; peak=1.0; hist=[]
    for i in range(start,len(dates)):
        d=dates[i]
        trend_hit=False
        if trend is not None and i in monthly:
            s=dates[i-1]
            if trend=='ma200': bear=mi.loc[s]<ma200.loc[s]
            elif trend=='ma120': bear=mi.loc[s]<ma120.loc[s]
            else:
                pm=mlast.index[mlast.index<d][-1]; bear=mlast.loc[pm]<sma10.loc[pm]
            trend_hit=True
        if i in rset or trend_hit:
            h*=1+ONv[i]; tot=cash+h.sum(); s=i-1
            inv_now=inv
            if trend is not None:
                s=dates[i-1]
                if trend=='ma200': bear=mi.loc[s]<ma200.loc[s]
                elif trend=='ma120': bear=mi.loc[s]<ma120.loc[s]
                else:
                    pm=mlast.index[mlast.index<d][-1]; bear=mlast.loc[pm]<sma10.loc[pm]
                if bear: inv_now=inv*0.5
            if i in rset:
                ok=okmask[i-1].copy(); mc=np.where(ok,np.nan_to_num(MCv[i-1]),0)
                top=np.argsort(-mc)[:N]; top=top[mc[top]>0]
                w=np.zeros_like(h); w[top]=mc[top]; w=w/w.sum()
                for _ in range(5): w=np.minimum(w,cap); w=w/w.sum()
            else:
                w=h/h.sum() if h.sum()>0 else h  # 추세 신호만 바뀐 달: 구성은 그대로, 투자 비중만 조정
            tgt=w*inv_now*tot; dv=tgt-h
            dv[np.abs(dv)<0.002*tot]=0
            if circuit:
                dd=tot/peak-1; dayl=hist[-1] if hist else 0
                down3=len(hist)>=3 and all(x<0 for x in hist[-3:])
                if pause==0 and (dd<=-0.05 or dayl<=-0.03 or down3):
                    dv=np.minimum(dv,0)  # 확대 금지: 매도(축소)만
                if pause>0 and dd<=-0.05:
                    dv=np.where(h>0,dv,np.minimum(dv,0))  # 낙폭 구간: 새 종목만 보류, 기존 보유의 목표 복귀는 허용
                if pause>0 and any(x<=-0.03 for x in hist[-pause:]) or (pause>0 and len(hist)>=3+pause and any(all(x<0 for x in hist[k-3:k]) for k in range(len(hist)-pause+1,len(hist)+1))):
                    dv=np.minimum(dv,0)
            cost=np.abs(dv).sum()*(slip+comm)/1e4+np.clip(-dv,0,None).sum()*tax(d)/1e4
            h=h+dv; cash=tot-h.sum()-cost; turn+=np.abs(dv).sum()/tot
            if not np.isfinite(cash) or cash < 0 or not np.all(h >= 0):
                raise ValueError("현금 또는 보유 수량을 초과한 모의 배분입니다.")
            h*=1+INv[i]
        else:
            h*=1+Rv[i]
        v=cash+h.sum(); hist.append(v/(nav[-1] if nav else 1.0)-1); nav.append(v); peak=max(peak,v)
    return pd.Series(nav,index=dates[start:]),turn
out={}; rows=[]
def stat(s,t,k):
    r=s.pct_change().dropna(); yrs=len(r)/252; mo=s.resample('ME').last().pct_change().dropna()
    def cg(x): return x.iloc[-1]/x.iloc[0]
    a=s[:'2019-12-31']; b=s['2020-01-01':]
    return {'k':k,'CAGR':f'{s.iloc[-1]**(1/yrs)-1:.1%}','전반':f'{cg(a)**(252/len(a))-1:.1%}','후반':f'{cg(b)**(252/len(b))-1:.1%}',
      'Sharpe':round(r.mean()/r.std()*252**.5,2),'MDD':f'{(s/s.cummax()-1).min():.1%}','회전/년':round(t/yrs,2),
      '월7%+':f'{(mo>=.07).mean():.0%}','손실월':f'{(mo<0).mean():.0%}','최악월':f'{mo.min():.1%}'}
V={'circuit_newonly':{'circuit':True,'pause':5},'M':{},'Q':{'freq':'Q'},'H':{'freq':'H'},'trend200':{'trend':'ma200'},'trend120':{'trend':'ma120'},'sma10m':{'trend':'sma10'},'circuit':{'circuit':True}}
for N in (50,200):
    for k,kw in list(V.items())[:2]:
        s,t=run(N=N,**kw); key=f'{k}_top{N}'
        rows.append(stat(s,t,key)); out[key+'@rm']={'dates':[x.strftime('%Y-%m-%d') for x in s.index],'nav':s.round(6).tolist()}
        print(rows[-1],flush=True)
b=(1+0.8*mkt.loc[START:]).cumprod(); b=b/b.iloc[0]
out['bench_capw80']={'dates':[x.strftime('%Y-%m-%d') for x in b.index],'nav':b.round(6).tolist()}
rows.append(stat(b,0,'시장전체×80%'))
pd.set_option('display.width',250); print(pd.DataFrame(rows).to_string())
json.dump(out,open('/tmp/research/circuit_newonly_nav.json','w'))
