# 지수로도 잡히나: KOSDAQ, KOSDAQ150, KOSPI200 지수로 같은 창(배당락일 시가→10거래일 뒤 종가), 비용 미포함
import pandas as pd, numpy as np
P,_=pd.read_pickle('/tmp/research/panel.pkl'); dates=P['Close'].index
out={}
for nm in ('KOSDAQ','KOSDAQ150','KOSPI200','KOSPI'):
    x=pd.read_csv(f'/tmp/data/qmr/data/indices/{nm}.csv'); x.columns=[c.lower() for c in x.columns]
    x['date']=pd.to_datetime(x['date']); x=x.set_index('date').sort_index()
    rows=[]
    for y in range(2012,2026):
        for mth in range(1,13):
            md=dates[(dates.year==y)&(dates.month==mth)]; ex=dates.get_loc(md[-1])-1
            if ex+10>=len(dates): continue
            d0,d1=dates[ex],dates[ex+10]
            if d0 not in x.index or d1 not in x.index: continue
            r=x.loc[d1,'close']/x.loc[d0,'open']-1
            rows.append({'y':y,'m':mth,'r':r*1e4})
    d=pd.DataFrame(rows)
    dec=d[d.m==12].set_index('y').r; oth=d[d.m!=12].groupby('y').r.mean(); diff=dec-oth
    print(nm,'12월 평균',round(dec.mean()),'전반',round(dec[dec.index<=2018].mean()),'후반',round(dec[dec.index>2018].mean()),'다른달',round(oth.mean()),'차이 t',round(diff.mean()/diff.std()*np.sqrt(len(diff)),2),'양수',int((dec>0).sum()),'/',len(dec))
    print('  ',dec.round(0).to_dict())
