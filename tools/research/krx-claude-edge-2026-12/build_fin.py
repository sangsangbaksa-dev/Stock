import pandas as pd, glob, numpy as np
ACC={'dart_OperatingIncomeLoss':'oi','ifrs-full_ProfitLoss':'ni','ifrs-full_Revenue':'rev'}
rows=[]
for f in sorted(glob.glob('/tmp/data/qmr/data/financials/full_history/*.csv.gz'))+sorted(glob.glob('/tmp/data/qmr/data/financials/recent_batches/*.csv.gz')):
    d=pd.read_csv(f,dtype=str,encoding='utf-8-sig')
    d=d[d.account_id.isin(ACC)&d.sj_div.isin(['IS','CIS'])]
    if '_stock_code' in d: d=d.rename(columns={'_stock_code':'stock_code','_filing_date':'filing_date','_period':'period','_fs_div_requested':'fs'})
    if 'fs' not in d: d['fs']=np.where(f.find('CFS')>=0,'CFS','UNK')
    keep=['rcept_no','stock_code','bsns_year','period','reprt_code','fs','account_id','thstrm_amount','thstrm_add_amount','filing_date']
    for k in keep:
        if k not in d: d[k]=np.nan
    rows.append(d[keep])
x=pd.concat(rows,ignore_index=True)
x['v']=pd.to_numeric(x.thstrm_amount.str.replace(',',''),errors='coerce')
x['acc']=x.account_id.map(ACC)
print(x.fs.value_counts(dropna=False)); print(x.period.value_counts()); print(x.reprt_code.value_counts())
x.to_pickle('/tmp/research/fin_raw.pkl'); print(len(x), x.stock_code.nunique())
