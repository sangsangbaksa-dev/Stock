import pandas as pd, numpy as np
x=pd.read_pickle('/tmp/research/fin_raw.pkl')
x['grp']=np.where(x.fs=='OFS','O','C')
x['filed']=pd.to_datetime(x.rcept_no.astype(str).str[:8],format='%Y%m%d',errors='coerce')
x['y']=x.bsns_year.astype(int)
k=['stock_code','grp','acc','y','period']
x=x.dropna(subset=['v']).sort_values('filed').drop_duplicates(k,keep='first')  # original filing, not corrections
w=x.pivot_table(index=['stock_code','grp','acc','y'],columns='period',values='v',aggfunc='first')
f=x.pivot_table(index=['stock_code','grp','acc','y'],columns='period',values='filed',aggfunc='first')
w['Q4']=w['FY']-w[['Q1','H1','Q3']].sum(axis=1,min_count=3)
f['Q4']=f['FY']
q=w[['Q1','H1','Q3','Q4']].rename(columns={'H1':'Q2'}).stack().rename('v').reset_index()
fd=f[['Q1','H1','Q3','Q4']].rename(columns={'H1':'Q2'}).stack().rename('filed').reset_index()
q=q.merge(fd,on=['stock_code','grp','acc','y','period'])
q=q.sort_values(['stock_code','grp','acc','period','y'])
q['prev']=q.groupby(['stock_code','grp','acc','period']).v.shift(1)
q['prevy']=q.groupby(['stock_code','grp','acc','period']).y.shift(1)
q=q[q.prevy==q.y-1]
q['d']=q.v-q.prev
e=q.pivot_table(index=['stock_code','grp','y','period','filed'],columns='acc',values=['d','v','prev'],aggfunc='first')
e.columns=[a+'_'+b for a,b in e.columns]; e=e.reset_index()
# prefer consolidated group
e['pri']=(e.grp=='C').astype(int)
e=e.sort_values('pri',ascending=False).drop_duplicates(['stock_code','y','period'])
print(e.groupby(['y','period']).size().unstack())
e.to_pickle('/tmp/research/earn_events.pkl')
