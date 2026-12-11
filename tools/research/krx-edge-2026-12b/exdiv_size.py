# 연말 배당락 창을 실제 계좌로 옮길 때 몇 종목이면 충분한지: 시총 200위 밖 적격 중 무작위 N종목
# 배당락일 시가 진입 → 10거래일 뒤 종가, 비용(편도 11.5bp)·매도세 포함. 엔진 급변 차단(최근 5일 ±8% 또는 ±4%+거래량 1.5배)을 뺀 경우도 비교.
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
Vv=np.nan_to_num(V.values.astype(float)); v20=pd.DataFrame(Vv).rolling(20).mean().shift(1).values
big=(np.abs(Rv)>=0.08)|((np.abs(Rv)>=0.04)&(Vv>=1.5*np.nan_to_num(v20,nan=np.inf)))
rng=np.random.default_rng(11)
def legr(ex,H=10,slip=11.5):
    seg=np.vstack([INv[ex]]+[Rv[k] for k in range(ex+1,ex+H+1)]); live=alive[ex:ex+H+1]
    return np.prod(1+np.where(live,seg,0),0)-1-(2*slip+tax(dates[ex]))/1e4
rows=[]
for y in range(2012,2026):
    md=dates[(dates.year==y)&(dates.month==12)]; ex=dates.get_loc(md[-1])-1; s=ex-1
    r=legr(ex)*1e4
    for flt in ('none','guard'):
        m=okmask[s]&(rk[s]>200)
        if flt=='guard': m&=~big[s-4:s+1].any(0)
        js=np.where(m)[0]; rec={'y':y,'flt':flt,'n':len(js),'all':r[js].mean()}
        for N in (10,20,30,50,100):
            sims=np.array([r[rng.choice(js,N,replace=False)].mean() for _ in range(2000)])
            rec[f'p5_{N}']=np.percentile(sims,5); rec[f'p50_{N}']=np.median(sims)
        rows.append(rec)
d=pd.DataFrame(rows); pd.set_option('display.width',250)
print(d.round(0).to_string(index=False))
for flt,g in d.groupby('flt'):
    print(flt,'평균 전체',round(g['all'].mean()),{N:(round(g[f'p5_{N}'].mean()),int((g[f'p5_{N}']<0).sum())) for N in (10,20,30,50,100)})
