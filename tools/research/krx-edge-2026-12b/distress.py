# 재무 위험 사건연구: 사업보고서 접수 다음 거래일 시가 진입, 같은 날 적격 종목 동일가중 대비 초과수익
import pandas as pd, numpy as np
exec(open('lib.py').read())
w=pd.read_pickle('/tmp/research/fin_bs.pkl')
w=w[w.stock_code.isin(cidx)].copy()
w=w.sort_values(['stock_code','bsns_year'])
g=w.groupby('stock_code')
for k in ('oi','ni'):
    neg=(w[k]<0).astype(float).where(w[k].notna())
    p1=g[k].shift(1); p2=g[k].shift(2); y1=g.bsns_year.shift(1); y2=g.bsns_year.shift(2)
    ok=(y1==w.bsns_year-1)&(y2==w.bsns_year-2)&p1.notna()&p2.notna()&w[k].notna()
    w[k+'3']=np.where(ok,(w[k]<0)&(p1<0)&(p2<0),np.nan)
w['ratio']=w['equity']/w['cap']
def tag(r):
    if pd.notna(r.equity) and r.equity<=0: return '완전잠식'
    if pd.notna(r.ratio) and r.ratio<0.5: return '잠식50%+'
    if pd.notna(r.ratio) and r.ratio<1: return '부분잠식'
    if r.oi3==1: return '영업손실3년'
    if r.ni3==1: return '순손실3년'
    if pd.notna(r.ratio) and pd.notna(r.oi3): return '정상'
    return None
w['tag']=w.apply(tag,axis=1)
w=w.dropna(subset=['tag','filing'])
w['late']=(w.filing.dt.month>=4)&~((w.filing.dt.month==4)&(w.filing.dt.day<=1))
ei=dates.searchsorted(w.filing+pd.Timedelta(days=1))
w['ei']=ei; w['j']=w.stock_code.map(cidx)
w=w[w.ei<len(dates)]
ev=w[['ei','j','tag']]
res=study(ev,Hs=(20,60,120,250))
res=res.merge(w[['ei','j','late','oi','ratio']],on=['ei','j'],how='left')
rk=pd.DataFrame(MCv).rank(axis=1,ascending=False).values
res['big']=[rk[e-1,j]<=200 for e,j in zip(res.ei,res.j)]
res.to_pickle('/tmp/research/distress_res.pkl')
pd.set_option('display.width',250)
print(summarize(res,Hs=(20,60,120,250)).to_string())
print('--- 시총 상위200 여부')
print(summarize(res,Hs=(60,120,250),by=('tag','big')).to_string())
print('--- 늦은 제출(4/2 이후)')
print(summarize(res,Hs=(60,120,250),by=('late',)).to_string())
