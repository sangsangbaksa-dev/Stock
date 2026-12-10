# 배당락 전 며칠 소형주를 사면 손해인가: 시총 200위 밖 적격 동일가중, (배당락-k)일 시가 → 배당락 전날 종가, 다른 달 같은 자리와 비교
import pandas as pd, numpy as np
exec(open('lib.py').read())
rk=pd.DataFrame(MCv,index=dates).rank(axis=1,ascending=False).values
def win(a,b,grp):  # a일 시가 ~ b일 종가
    s=a-1; m=okmask[s]&((rk[s]>200) if grp=='small' else (rk[s]<=200)); js=np.where(m)[0]
    seg=np.vstack([INv[a]]+[Rv[k] for k in range(a+1,b+1)])[:,js]; live=alive[a:b+1][:,js]
    return np.mean(np.prod(1+np.where(live,seg,0),0)-1)*1e4
rows=[]
for y in range(2012,2026):
    for mth in range(1,13):
        md=dates[(dates.year==y)&(dates.month==mth)]; ex=dates.get_loc(md[-1])-1
        if ex+1>=len(dates): continue
        for k in (5,10):
            for grp in ('small','big'):
                rows.append({'y':y,'m':mth,'k':k,'grp':grp,'r':win(ex-k,ex-1,grp)})
d=pd.DataFrame(rows)
for (k,grp),x in d.groupby(['k','grp']):
    diff=x[x.m==12].set_index('y').r-x[x.m!=12].groupby('y').r.mean()
    h1=diff[diff.index<=2018]; h2=diff[diff.index>2018]
    print(grp,f'배당락 전 {k}일',f'12월 평균 {x[x.m==12].r.mean():.0f}bp','다른 달 대비',round(diff.mean()),'t',round(diff.mean()/diff.std()*np.sqrt(len(diff)),2),'전반',round(h1.mean()),'후반',round(h2.mean()),'음수 연도',int((diff<0).sum()),'/14')
