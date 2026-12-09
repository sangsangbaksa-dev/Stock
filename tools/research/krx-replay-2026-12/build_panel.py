import pandas as pd, numpy as np, sys
frames=[]
for y in range(2012,2027):
    d=pd.read_parquet(f'/tmp/data/qmr/data/krx_equities/yearly/marcap-{y}.parquet',
        columns=['Date','Code','Name','Market','Dept','Open','High','Low','Close','Volume','Amount','Changes','Marcap','Stocks'])
    frames.append(d)
d=pd.concat(frames,ignore_index=True)
d['Code']=d['Code'].astype(str); d['Market']=d['Market'].astype(str); d['Dept']=d['Dept'].astype(str)
d=d.drop_duplicates(['Date','Code'])
print(d.groupby(d.Date.dt.year).Date.nunique())
fields=['Open','High','Low','Close','Volume','Amount','Changes','Marcap','Stocks']
P={f:d.pivot(index='Date',columns='Code',values=f).astype(float) for f in fields}
P['Dept']=d.pivot(index='Date',columns='Code',values='Dept')
P['Market']=d.pivot(index='Date',columns='Code',values='Market')
names=d.drop_duplicates('Code',keep='last').set_index('Code')['Name'].astype(str)
pd.to_pickle((P,names),'/tmp/research/panel.pkl')
print(P['Close'].shape)
