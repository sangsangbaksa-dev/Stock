# 연말 배당락 전후: 시총 상위 200 시총가중 vs 나머지 적격 종목 동일가중의 날짜별 수익 (가격만, 배당 미포함)
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
rows=[]
for y in range(2012,2026):
    yd=dates[(dates.year==y)&(dates.month==12)]
    last=dates.get_loc(yd[-1]); ex=last-1   # 12/31 기준일 → 마지막 거래일 전날이 배당락
    for off in range(-10,11):
        i=ex+off
        if i>=len(dates): continue
        s=i-1; big=(rk[s]<=200)&okmask[s]; w=np.where(big,np.nan_to_num(MCv[s]),0)
        rb=(Rv[i]*w).sum()/w.sum(); rs=np.nanmean(np.where(okmask[s]&~big,Rv[i],np.nan))
        rows.append({'y':y,'off':off,'big':rb*1e4,'small':rs*1e4,'ew':ew[i]*1e4})
d=pd.DataFrame(rows)
# 같은 해의 평소 일평균(배당락 ±10일 제외)
base=[]
for y in range(2012,2026):
    m=(dates.year==y); idx=np.where(m)[0]
    base.append({'y':y,'mkt_mean':np.nanmean(ew[idx])*1e4})
print(d.groupby('off')[['big','small']].mean().round(1).T.to_string())
w=lambda a,b: d[(d.off>=a)&(d.off<=b)].groupby('y')[['big','small']].sum()
for a,b,lab in ((-10,-1,'배당락 전 10일'),(0,0,'배당락일'),(1,10,'배당락 뒤 10일')):
    x=w(a,b); x['half']=np.where(x.index<2019,'2012-18','2019-25')
    print(lab); print(x.groupby('half').agg(['mean','std','count']).round(0).to_string())
print(w(1,10).round(0).T.to_string())
