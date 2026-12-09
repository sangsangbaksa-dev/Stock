import json, numpy as np, pandas as pd
d=json.load(open('basket_nav.json'))
s=pd.Series(d['V1_marcap@10']['nav'],index=pd.to_datetime(d['V1_marcap@10']['dates']))
r=s.pct_change().fillna(0)
out={}
for tgt in (None,0.12,0.15):
    if tgt is None: rr=r
    else:
        vol=r.rolling(20).std().shift(1)*np.sqrt(252)
        w=(tgt/vol).clip(upper=1.0).fillna(1.0)
        w=w.groupby([w.index.year,w.index.month]).transform('first')   # monthly
        cost=w.diff().abs().fillna(0)*0.0030
        rr=w*r-cost
    nav=(1+rr).cumprod(); yrs=len(rr)/252
    print(tgt, f'CAGR {nav.iloc[-1]**(1/yrs)-1:.2%} Sharpe {rr.mean()/rr.std()*252**.5:.2f} MDD {(nav/nav.cummax()-1).min():.2%}')
    out[f'V1_vt{tgt}@10']={'dates':d['V1_marcap@10']['dates'],'nav':nav.round(6).tolist()}
