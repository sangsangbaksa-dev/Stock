# OpenDART 사업보고서(연간)에서 자본총계·자본금·영업이익·순이익과 접수일 추출 → fin_bs.pkl
import pandas as pd, glob, numpy as np
files=sorted(glob.glob('/tmp/data/qmr/data/financials/full_history/*.csv.gz'))+sorted(glob.glob('/tmp/data/qmr/data/financials/recent_batches/*.csv.gz'))
rows=[]
for f in files:
    d=pd.read_csv(f,dtype=str,encoding='utf-8-sig')
    d=d.rename(columns={'_stock_code':'stock_code','_filing_date':'filing_date','_fs_div_requested':'fs'})
    if 'fs' not in d: d['fs']='CFS' if 'CFS' in f else ('OFS' if 'OFS' in f else 'UNK')
    d=d[d.reprt_code=='11011']
    aid=d.account_id.fillna(''); nm=d.account_nm.fillna('').str.replace(' ','')
    acc=pd.Series(None,index=d.index,dtype=object)
    acc[(aid.isin(['ifrs_Equity','ifrs-full_Equity']))|((nm=='자본총계')&d.sj_div.eq('BS'))]='eq'
    acc[aid.isin(['ifrs_EquityAttributableToOwnersOfParent','ifrs-full_EquityAttributableToOwnersOfParent'])]='eqp'
    acc[(aid.isin(['ifrs_IssuedCapital','ifrs-full_IssuedCapital','dart_ContributedEquity']))|((nm=='자본금')&d.sj_div.eq('BS'))]='cap'
    acc[aid.eq('dart_OperatingIncomeLoss')&d.sj_div.isin(['IS','CIS'])]='oi'
    acc[aid.isin(['ifrs_ProfitLoss','ifrs-full_ProfitLoss'])&d.sj_div.isin(['IS','CIS'])]='ni'
    d=d.assign(acc=acc).dropna(subset=['acc'])
    d['v']=pd.to_numeric(d.thstrm_amount.str.replace(',',''),errors='coerce')
    d['fs']=d['fs'].fillna('UNK')
    rows.append(d[['stock_code','bsns_year','fs','acc','v','rcept_no']])
x=pd.concat(rows,ignore_index=True).dropna(subset=['v','stock_code'])
x['filing']=pd.to_datetime(x.rcept_no.str[:8],errors='coerce')
x=x.sort_values('filing').drop_duplicates(['stock_code','bsns_year','fs','acc'],keep='first')  # 최초 접수(정정 전) 값
w=x.pivot_table(index=['stock_code','bsns_year','fs'],columns='acc',values='v',aggfunc='first')
fd=x.groupby(['stock_code','bsns_year','fs']).filing.min()
w['filing']=fd
w=w.reset_index()
# 연결 우선, 없으면 별도
w['pri']=w.fs.map({'CFS':0,'OFS':1}).fillna(2)
w=w.sort_values('pri').drop_duplicates(['stock_code','bsns_year'],keep='first')
w['equity']=w['eqp'].fillna(w['eq']) if 'eqp' in w else w['eq']
w['bsns_year']=w.bsns_year.astype(int)
w=w.sort_values(['stock_code','bsns_year'])
print(w.groupby('bsns_year').agg(n=('stock_code','size'),eq=('equity','count'),cap=('cap','count'),oi=('oi','count')))
w.to_pickle('/tmp/research/fin_bs.pkl')
