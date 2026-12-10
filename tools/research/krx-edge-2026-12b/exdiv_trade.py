# 연말 배당락 뒤 소형주 반등을 실제 거래로: 시총 200위 밖 적격 종목 동일가중, 비용·매도세 포함
# 진입: (a) 배당락 전날 종가  (b) 배당락일 시가.  청산: 배당락 뒤 H거래일 종가.
# 대조: 다른 11개월의 같은 자리(그 달 마지막 거래일 전날)에서 같은 거래를 한 결과
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
def trade(ex,H,entry,grp):
    s=ex-1 if entry=='close' else ex-1
    m=okmask[s].copy()
    if grp=='small': m&=rk[s]>200
    elif grp=='big': m&=rk[s]<=200
    js=np.where(m)[0]
    if entry=='close': legs=[Rv[ex]]   # 전날 종가에 사서 배당락일 종가까지
    else: legs=[INv[ex]]
    for k in range(ex+1,min(ex+H+1,len(dates))): legs.append(Rv[k])
    seg=np.vstack(legs)[:,js]; live=alive[ex:ex+len(legs)][:,js]
    r=np.prod(1+np.where(live,seg,0),0)-1
    cost=(11.5*2+tax(dates[ex]))/1e4
    return np.mean(r)-cost
rows=[]
for y in range(2012,2026):
    for mth in range(1,13):
        md=dates[(dates.year==y)&(dates.month==mth)]
        if len(md)<3: continue
        ex=dates.get_loc(md[-1])-1
        if ex+11>=len(dates): continue
        for H in (5,10,20):
            for entry in ('close','open'):
                for grp in ('small','big'):
                    rows.append({'y':y,'m':mth,'H':H,'entry':entry,'grp':grp,'net':trade(ex,H,entry,grp)*1e4})
d=pd.DataFrame(rows); d['dec']=d.m==12; d['half']=np.where(d.y<=2018,'2012-18','2019-25')
pd.set_option('display.width',200)
g=d.groupby(['grp','entry','H','dec','half']).net.agg(['mean','std','count']).round(0)
print(g.to_string())
dec=d[d.dec&(d.grp=='small')&(d.entry=='open')&(d.H==10)].set_index('y').net.round(0)
print('12월 소형주 시가 진입 10일 순수익(bp):',dec.to_dict())
# 12월과 다른 달의 차이 t (연도별 차이)
for H in (5,10,20):
    x=d[(d.grp=='small')&(d.entry=='open')&(d.H==H)]
    diff=x[x.dec].set_index('y').net - x[~x.dec].groupby('y').net.mean()
    print(H,'12월-다른달 평균 차이',round(diff.mean()),'t',round(diff.mean()/diff.std()*np.sqrt(len(diff)),2),'양수 연도',int((diff>0).sum()),'/',len(diff))
d.to_pickle('/tmp/research/exdiv_trade.pkl')
