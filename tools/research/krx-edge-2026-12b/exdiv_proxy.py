# 엔진이 가진 자료(전일 기준가×전일 거래량)만으로 적격을 고르면 결과가 같은지. 20일 중앙값 대신 전일 거래대금 ≥ 4억.
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
amt1=np.nan_to_num((C*V).values.astype(float))
ok1=(common.values[None,:]) & ~bad.fillna(False).values & (amt1>=4e8) & traded.values
rng=np.random.default_rng(5)
def legr(ex,H=10,slip=11.5):
    seg=np.vstack([INv[ex]]+[Rv[k] for k in range(ex+1,ex+H+1)]); live=alive[ex:ex+H+1]
    return np.prod(1+np.where(live,seg,0),0)-1-(2*slip+tax(dates[ex]))/1e4
out=[]
for y in range(2012,2026):
    md=dates[(dates.year==y)&(dates.month==12)]; ex=dates.get_loc(md[-1])-1; s=ex-1
    r=legr(ex)*1e4
    for name,m in (('med20',okmask[s]),('prev1',ok1[s])):
        js=np.where(m&(rk[s]>200))[0]
        sims=np.array([r[rng.choice(js,30,replace=False)].mean() for _ in range(2000)])
        out.append({'y':y,'rule':name,'n':len(js),'all':r[js].mean(),'p5_30':np.percentile(sims,5),'p50_30':np.median(sims)})
d=pd.DataFrame(out); print(d.pivot(index='y',columns='rule',values=['n','all','p5_30']).round(0).to_string())
print(d.groupby('rule')[['all','p5_30']].mean().round(0).to_string()); print('p5<0 연도', d[d.p5_30<0].groupby('rule').size().to_dict())
