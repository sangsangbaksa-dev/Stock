# 공통: 정리된 일봉 배열, 적격 종목, 사건연구 함수 (krx-replay-2026-12/basket_bt.py 정리 부분을 그대로 씀)
import pandas as pd, numpy as np
exec(open('/tmp/research/basket_bt.py').read().split("def sell_tax")[0])
okmask=(common.values[None,:]) & ~bad.fillna(False).values & (amt_med20.values>=4e8) & traded.values
Rv=np.nan_to_num(ret.values); ONv=np.nan_to_num(on.values); INv=np.nan_to_num(intra.values)
alive=C.notna().values
MCv=MC.values
# 같은 날 적격 종목 동일가중 일간 수익 (벤치)
ewb=np.where(okmask[:-1],Rv[1:],np.nan); ew=np.r_[0,np.nanmean(ewb,1)]
codes=C.columns; cidx={c:i for i,c in enumerate(codes)}
def tax(d): return 20 if d.year>=2026 else (15 if d.year==2025 else 18 if d.year==2024 else 20 if d.year==2023 else 23 if d.year>=2021 else 25 if d>=pd.Timestamp('2019-05-30') else 30)

def fwd(ei,j,H):
    """ei 날 시가 진입, H거래일 보유한 누적 수익(상장폐지면 마지막 값 유지)과 같은 기간 EW 벤치"""
    end=min(ei+H,len(dates))
    seg=np.r_[INv[ei,j],Rv[ei+1:end,j]]
    live=alive[ei:end,j]
    seg=np.where(live,seg,0.0)
    r=np.prod(1+seg)-1
    b=np.prod(1+ew[ei+1:end])*(1+np.nanmean(np.where(okmask[ei-1],INv[ei],np.nan)))-1
    gone=not alive[min(end-1,len(dates)-1),j] and end==ei+H
    return r,b,gone

def study(ev,Hs=(20,60,120),split='2021-01-01'):
    """ev: DataFrame[ei(진입일 인덱스), j(종목 인덱스), tag]. 날짜별 평균으로 묶어 t 계산"""
    rows=[]
    for ei,j,tag in zip(ev.ei,ev.j,ev.tag):
        if ei<=0 or ei>=len(dates)-1: continue
        if not okmask[ei-1,j]: continue  # 전날 적격(관리종목·거래정지 제외)인 종목만
        rec={'ei':ei,'j':j,'tag':tag,'date':dates[ei],'mc':MCv[ei-1,j]}
        for H in Hs:
            if ei+H>len(dates): rec[f'x{H}']=np.nan; continue
            r,b,g=fwd(ei,j,H); rec[f'x{H}']=(r-b)*1e4; rec[f'gone{H}']=g
        rows.append(rec)
    return pd.DataFrame(rows)

def summarize(df,Hs=(20,60,120),split='2021-01-01',by=('tag',)):
    out=[]
    df=df.copy(); df['half']=np.where(df.date<pd.Timestamp(split),'전반','후반')
    for k,g in df.groupby(list(by)+['half']):
        row={'key':k,'n':len(g)}
        for H in Hs:
            x=g[['date',f'x{H}']].dropna()
            if len(x)<5: continue
            dm=x.groupby(x.date.dt.to_period('M'))[f'x{H}'].mean()
            row[f'x{H}']=round(x[f'x{H}'].mean()); row[f't{H}']=round(dm.mean()/dm.std()*np.sqrt(len(dm)),1) if len(dm)>2 else np.nan
            if f'gone{H}' in g: row[f'gone{H}']=round(g[f'gone{H}'].mean()*100,1)
        out.append(row)
    return pd.DataFrame(out)
