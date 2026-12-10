# 10종목으로 줄였을 때도 남는지: 시총 200위 밖 적격(20일 거래대금 중앙값 4억 이상) 중 선택 규칙별
# 배당락일 시가 진입 → 10거래일 뒤 종가 청산, 비용(편도 11.5bp)·매도세 포함. 다른 달 같은 자리와 비교.
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
Av=amt_med20.values
cumv=np.log1p(np.nan_to_num(ret.values)).cumsum(0)
rng=np.random.default_rng(7)
def legs(ex,H,js,delay=0,slip=11.5):
    e=ex+delay
    seg=np.vstack([INv[e]]+[Rv[k] for k in range(e+1,e+H+1)])[:,js]
    live=alive[e:e+H+1][:,js]
    r=np.prod(1+np.where(live,seg,0),0)-1
    return np.mean(r)-(2*slip+tax(dates[e]))/1e4
def pick(ex,rule):
    s=ex-1; m=okmask[s]&(rk[s]>200)
    js=np.where(m)[0]
    if rule=='all': return js
    if rule=='largest10': return js[np.argsort(-MCv[s,js])[:10]]
    if rule=='liquid10': return js[np.argsort(-Av[s,js])[:10]]
    if rule=='loser10':
        y0=np.where(dates.year==dates[s].year)[0][0]
        ytd=cumv[s,js]-cumv[y0-1,js]
        liq=Av[s,js]>=1e9
        jj=js[liq]; return jj[np.argsort(ytd[liq])[:10]]
    if rule=='rank201_400_10':
        jj=js[(rk[s,js]<=400)]; return jj[np.argsort(-Av[s,jj])[:10]]
rows=[]
for y in range(2012,2026):
    for mth in range(1,13):
        md=dates[(dates.year==y)&(dates.month==mth)]
        ex=dates.get_loc(md[-1])-1
        if ex+12>=len(dates): continue
        for rule in ('all','largest10','liquid10','loser10','rank201_400_10'):
            js=pick(ex,rule)
            rows.append({'y':y,'m':mth,'rule':rule,'net':legs(ex,10,js)*1e4,'net_d1':legs(ex,10,js,delay=1)*1e4,'net_slip40':legs(ex,10,js,slip=41.5)*1e4})
        if mth==12:
            js=pick(ex,'all'); sims=[legs(ex,10,rng.choice(js,10,replace=False))*1e4 for _ in range(300)]
            rows.append({'y':y,'m':12,'rule':'random10_p5','net':np.percentile(sims,5),'net_d1':np.nan,'net_slip40':np.nan})
            rows.append({'y':y,'m':12,'rule':'random10_med','net':np.median(sims),'net_d1':np.nan,'net_slip40':np.nan})
d=pd.DataFrame(rows); d['half']=np.where(d.y<=2018,'2012-18','2019-25')
dec=d[d.m==12]
pd.set_option('display.width',220)
print(dec.groupby(['rule','half'])[['net','net_d1','net_slip40']].mean().round(0).to_string())
print('연도별 net (12월)'); print(dec.pivot(index='rule',columns='y',values='net').round(0).to_string())
oth=d[d.m!=12].groupby('rule')[['net']].mean().round(0); print('다른 달 평균',oth.to_dict())
for rule in ('all','largest10','liquid10','loser10','rank201_400_10'):
    x=d[d.rule==rule]; diff=x[x.m==12].set_index('y').net-x[x.m!=12].groupby('y').net.mean()
    print(rule,'12월-다른달',round(diff.mean()),'t',round(diff.mean()/diff.std()*np.sqrt(len(diff)),2),'순수익+ 연도',int((x[x.m==12].net>0).sum()),'/14')
d.to_pickle('/tmp/research/exdiv_pick.pkl')
