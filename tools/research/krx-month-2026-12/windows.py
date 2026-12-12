# 같은 규칙을 2025~2026 겹치지 않는 20거래일 창 전부에 돌려 이번 달 결과가 우연인지 본다.
import runpy,sys,json
import pandas as pd, numpy as np
sys.argv=['month_bt.py','20']
g=runpy.run_path('month_bt.py')   # 최근 창 결과·자료 준비
dates=g['dates'];kc=g['kc']
out=[]
for st in range(len(dates)-20,130,-20):
    g['run'].__globals__['start']=st
    a,_,_,ea,_=g['run']('hold',True); b,_,_,eb,_=g['run']('hold',False)
    k=kc.iloc[st+19]/kc.iloc[st-1]-1
    out.append({'from':str(dates[st].date()),'guard':a.iloc[-1]-ea-1,'noguard':b.iloc[-1]-eb-1,'kospi80':.8*k})
df=pd.DataFrame(out).sort_values('from')
df['ex_guard']=df.guard-df.kospi80;df['ex_noguard']=df.noguard-df.kospi80
print(df.round(4).to_string(index=False))
m=df[['guard','noguard','kospi80','ex_guard','ex_noguard']]
print('mean',m.mean().round(4).to_dict());print('win(ex>0)',(m[['ex_guard','ex_noguard']]>0).sum().to_dict(),'n',len(df))
t=lambda x:x.mean()/x.std(ddof=1)*len(x)**.5
print('t ex_guard',round(t(df.ex_guard),2),'t ex_noguard',round(t(df.ex_noguard),2),'t guard-noguard',round(t(df.guard-df.noguard),2))
print('months >=7%',int((df.guard>=.07).sum()),'months <0',int((df.guard<0).sum()))
json.dump(out,open('/tmp/research/month/windows.json','w'))
